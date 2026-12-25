// People, signed-in browsers and agent keys. Tokens and keys are random, shown once and stored as hashes.
import { LIMITS } from './config.mjs';
import { bucketsOf } from './limits.mjs';
import { LEVELS } from './permissions.mjs';
import { challengeOf, HttpError, randomToken, safeEqual, sha256, text, toJson } from './util.mjs';

const KEY_PREFIX = 'gh_agent_';
export const isAgentKey = (token) => token.startsWith(KEY_PREFIX);
export const isId = (v) => /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(v || '');
const days = (n) => `interval '${Number(n)} days'`;

// The person's rows, made the first time they sign in. {user, created}
export async function ensureUser(db, { id, email, name }, newState) {
  return db.tx(async (q) => {
    const { rows: [user] } = await q.query(
      `insert into users (id, email, name) values ($1, $2, $3)
       on conflict (id) do update set email = excluded.email, name = case when users.name = '' then excluded.name else users.name end
       returning *, (xmax = 0) as created`,
      [id, text(email, 320), text(name, 100)],
    );
    const { created, ...rest } = user;
    if (created) {
      await q.query('insert into dashboards (user_id, state) values ($1, $2::jsonb)', [id, toJson(newState())]);
      await q.query('insert into snapshots (user_id) values ($1)', [id]);
      await q.query('insert into email_prefs (user_id, token) values ($1, $2)', [id, randomToken(24)]);
    }
    return { user: rest, created };
  });
}

// ---------------------------------------------------------------- the extension's sign-in
export async function createSignInCode(db, userId, extensionId, challenge) {
  const code = randomToken();
  await db.query(`insert into sign_in_codes (code_hash, user_id, extension_id, challenge, expires_at) values ($1, $2, $3, $4, now() + interval '3 minutes')`, [sha256(code), userId, extensionId, challenge]);
  return code;
}

// Trades a code for a session. A code works once, for the extension it was made for, with the verifier only it knows.
export async function exchangeCode(db, { code, verifier, extensionId, label }) {
  const { rows: [row] } = await db.query('delete from sign_in_codes where code_hash = $1 returning *, expires_at > now() as fresh', [sha256(code)]);
  if (!row?.fresh || row.extension_id !== extensionId || !safeEqual(challengeOf(verifier), row.challenge)) {
    throw new HttpError(400, 'This sign-in has expired or was already used. Start again.', 'invalid_code');
  }
  return createSession(db, row.user_id, label);
}

export async function createSession(db, userId, label) {
  const token = `gh_session_${randomToken()}`;
  const { rows: [s] } = await db.query(
    `insert into sessions (user_id, token_hash, label, expires_at) values ($1, $2, $3, now() + ${days(LIMITS.sessionDays)}) returning id, expires_at`,
    [userId, sha256(token), text(label, 60)],
  );
  await db.query('delete from sessions where user_id = $1 and id not in (select id from sessions where user_id = $1 order by last_used desc limit $2)', [userId, LIMITS.sessions]);
  return { token, id: s.id, expiresAt: s.expires_at, userId };
}

// Sliding: used at least once a day, it moves its end forward.
export async function touchSession(db, id) {
  await db.query(`update sessions set last_used = now(), expires_at = now() + ${days(LIMITS.sessionDays)} where id = $1`, [id]);
}
export async function sessionFor(db, token) {
  if (!token.startsWith('gh_session_')) return null;
  const { rows: [s] } = await db.query(
    `select s.id as session_id, s.last_used < now() - interval '1 day' as stale, u.* from sessions s join users u on u.id = s.user_id where s.token_hash = $1 and s.expires_at > now()`,
    [sha256(token)],
  );
  if (s?.stale) await touchSession(db, s.session_id);
  return s || null;
}
export const endSession = async (db, userId, id) => (await db.query('delete from sessions where user_id = $1 and id = $2 returning id', [userId, id])).rows.length > 0;

// ---------------------------------------------------------------- agents
const publicAgent = (a) => ({ id: a.id, name: a.name, kind: a.kind, level: a.level, createdAt: a.created_at, lastUsed: a.last_used });

export function checkLevel(level) {
  if (!Object.hasOwn(LEVELS, level)) throw new HttpError(400, `level must be one of ${Object.keys(LEVELS).join(', ')}`);
  return level;
}
function agentName(name) {
  const n = text(name, 40).replace(/\s+/g, ' ').trim();
  if (!n) throw new HttpError(400, 'Give the agent a name');
  return n;
}
const taken = (e) => { throw e.code === '23505' ? new HttpError(409, 'You already have an agent with that name') : e; };
async function room(q, userId) {
  const { rows: [{ n }] } = await q.query('select count(*)::int as n from agent_keys where user_id = $1 and revoked_at is null', [userId]);
  if (n >= LIMITS.agents) throw new HttpError(409, `You can have up to ${LIMITS.agents} agents. Remove one first.`);
}

export async function createAgentKey(db, userId, { name, level = 'show' }) {
  const key = KEY_PREFIX + randomToken(24);
  const values = [userId, agentName(name), checkLevel(level), sha256(key)];
  await room(db, userId);
  const { rows: [a] } = await db.query(`insert into agent_keys (user_id, kind, name, level, key_hash) values ($1, 'key', $2, $3, $4) returning *`, values).catch(taken);
  return { ...publicAgent(a), key };
}

// An agent the person allowed on the consent page. Connecting the same one again brings it back with the new level.
export async function connectOAuthAgent(db, userId, { clientId, name, level }) {
  const wanted = agentName(name || 'Agent');
  checkLevel(level);
  return db.tx(async (q) => {
    await q.query('select 1 from users where id = $1 for update', [userId]);
    const { rows: names } = await q.query('select lower(name) as name from agent_keys where user_id = $1 and revoked_at is null and client_id is distinct from $2', [userId, clientId]);
    const used = new Set(names.map((r) => r.name));
    let free = wanted;
    for (let n = 2; used.has(free.toLowerCase()); n++) free = `${wanted.slice(0, 36)} ${n}`;
    const { rows: [known] } = await q.query('select 1 from agent_keys where user_id = $1 and client_id = $2 and revoked_at is null', [userId, clientId]);
    if (!known) await room(q, userId);
    const { rows: [a] } = await q.query(
      `insert into agent_keys (user_id, kind, name, level, client_id) values ($1, 'oauth', $2, $3, $4)
       on conflict (user_id, client_id) where kind = 'oauth' do update set name = excluded.name, level = excluded.level, revoked_at = null returning *`,
      [userId, free, level, clientId],
    );
    return publicAgent(a);
  });
}

const AGENT = `select a.id as agent_id, a.name as agent_name, a.level, a.kind, a.last_used is null as first_use, u.* from agent_keys a join users u on u.id = a.user_id where a.revoked_at is null`;
export const agentForKey = async (db, key) => (await db.query(`${AGENT} and a.key_hash = $1`, [sha256(key)])).rows[0] || null;
export const agentForClient = async (db, userId, clientId) => (await db.query(`${AGENT} and a.kind = 'oauth' and a.user_id = $1 and a.client_id = $2`, [userId, clientId])).rows[0] || null;
export const agentUsed = (db, id) => db.query(`update agent_keys set last_used = now() where id = $1 and (last_used is null or last_used < now() - interval '1 minute')`, [id]);

export async function updateAgent(db, userId, id, { name, level }) {
  const { rows: [a] } = await db.query(
    `update agent_keys set name = coalesce($3, name), level = coalesce($4, level) where user_id = $1 and id = $2 and revoked_at is null returning *`,
    [userId, id, name == null ? null : agentName(name), level == null ? null : checkLevel(level)],
  ).catch(taken);
  return a ? publicAgent(a) : null;
}

// Stops an agent at once. For one that signed in with OAuth, Neon's own record of the consent goes too, so
// connecting again asks the person again.
export async function revokeAgent(db, userId, id) {
  return db.tx(async (q) => {
    const { rows: [a] } = await q.query('update agent_keys set revoked_at = now() where user_id = $1 and id = $2 and revoked_at is null returning client_id', [userId, id]);
    if (!a) return false;
    if (a.client_id) for (const table of await authTables(q, ['userId', 'clientId'], OAUTH_TABLES)) await q.query(`delete from neon_auth."${table}" where "userId"::text = $1 and "clientId" = $2`, [userId, a.client_id]);
    return true;
  });
}

// ---------------------------------------------------------------- the account
export async function accountView(db, userId, sessionId) {
  const [{ rows: [u] }, { rows: sessions }, { rows: agents }, { rows: [emails] }] = await Promise.all([
    db.query('select email, name, time_zone, analytics, created_at from users where id = $1', [userId]),
    db.query('select id, label, created_at, last_used from sessions where user_id = $1 and expires_at > now() order by last_used desc', [userId]),
    db.query('select * from agent_keys where user_id = $1 and revoked_at is null order by created_at', [userId]),
    db.query('select morning, weekly from email_prefs where user_id = $1', [userId]),
  ]);
  return {
    user: { email: u.email, name: u.name, timeZone: u.time_zone, createdAt: u.created_at },
    analytics: u.analytics,
    emails: { morning: emails.morning, weekly: emails.weekly },
    agents: agents.map(publicAgent),
    sessions: sessions.map((s) => ({ id: s.id, label: s.label, createdAt: s.created_at, lastUsed: s.last_used, current: s.id === sessionId })),
  };
}

export async function updateAccount(db, userId, { name, analytics, emails }) {
  const bool = (v, what) => { if (v !== undefined && typeof v !== 'boolean') throw new HttpError(400, `${what} must be true or false`); return v ?? null; };
  const values = [userId, name == null ? null : text(name, 100), bool(analytics, 'analytics')];
  const mail = [userId, bool(emails?.morning, 'emails.morning'), bool(emails?.weekly, 'emails.weekly')];
  await db.query('update users set name = coalesce($2, name), analytics = coalesce($3, analytics) where id = $1', values);
  await db.query('update email_prefs set morning = coalesce($2, morning), weekly = coalesce($3, weekly) where user_id = $1', mail);
}

// Everything kept about a person, except hashes of secrets.
export async function exportAccount(db, userId) {
  const one = async (sql) => (await db.query(sql, [userId])).rows;
  const [[dash], [snap], tabs, commands] = [
    await one('select state, updated_at from dashboards where user_id = $1'),
    await one('select calendar, calendar_at, layout, layout_at from snapshots where user_id = $1'),
    await one('select time_zone, presence, seen_at from tabs where user_id = $1'),
    await one('select cmd, expires_at from commands where user_id = $1'),
  ];
  return { exportedAt: new Date().toISOString(), account: await accountView(db, userId), dashboard: dash.state, dashboardUpdatedAt: dash.updated_at, calendar: snap?.calendar ?? null, calendarAt: snap?.calendar_at ?? null, layout: snap?.layout ?? null, layoutAt: snap?.layout_at ?? null, tabs, commands };
}

// Neon Auth keeps its tables in this database, in the schema neon_auth. The names come from the database's own
// catalog and the fixed list here, never from a request.
const OAUTH_TABLES = ['oauthAccessToken', 'oauthRefreshToken', 'oauthConsent'];
async function authTables(q, columns, wanted) {
  const { rows } = await q.query(`select table_name from information_schema.columns where table_schema = 'neon_auth' and column_name = any($1) group by table_name having count(*) = $2`, [columns, columns.length]);
  const there = new Set(rows.map((r) => r.table_name));
  return wanted.filter((t) => there.has(t));
}

// Deletes the person here and in Neon Auth, in one transaction: all of it goes, or nothing does and they are told.
export async function deleteAccount(db, userId) {
  await db.tx(async (q) => {
    const { rows: [u] } = await q.query('delete from users where id = $1 returning email', [userId]);
    if (!u) return;
    await q.query('delete from rate_limits where bucket = any($1)', [bucketsOf({ id: userId, email: u.email })]);
    for (const table of await authTables(q, ['userId'], [...OAUTH_TABLES, 'session', 'account'])) await q.query(`delete from neon_auth."${table}" where "userId"::text = $1`, [userId]);
    if ((await authTables(q, ['identifier'], ['verification'])).length) await q.query('delete from neon_auth."verification" where lower(identifier) = any($1)', [['', 'sign-in-otp-', 'email-verification-otp-', 'forget-password-otp-'].map((p) => p + u.email.toLowerCase())]);
    if ((await authTables(q, ['id', 'email'], ['user'])).length) await q.query('delete from neon_auth."user" where id::text = $1', [userId]);
  });
}
