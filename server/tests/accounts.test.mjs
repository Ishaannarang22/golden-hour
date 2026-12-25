import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { bucketsOf } from '../src/limits.mjs';
import { challengeOf } from '../src/util.mjs';
import { EXT, EXT_ORIGIN, ORIGIN, op, start, task } from './harness.mjs';

let s, sam, eve;
before(async () => {
  s = await start();
  // Neon Auth's own tables live in the same database.
  await s.db.exec(`create schema neon_auth;
    create table neon_auth."user" (id text primary key, email text, name text);
    create table neon_auth."session" (id text primary key, "userId" text, token text);
    create table neon_auth."account" (id text primary key, "userId" text);
    create table neon_auth."verification" (id text primary key, identifier text, value text);
    create table neon_auth."oauthConsent" (id text primary key, "userId" text, "clientId" text);
    create table neon_auth."oauthRefreshToken" (id text primary key, "userId" text, "clientId" text);
    create table neon_auth."oauthAccessToken" (id text primary key, "userId" text, "clientId" text);`);
  sam = await s.signIn('sam@example.com');
  eve = await s.signIn('eve@example.com');
});
after(() => s.close());

const VERIFIER = 'a-secret-only-this-browser-knows-0123456789';
const asked = (over = {}) => new URLSearchParams({ ext: EXT, challenge: challengeOf(VERIFIER), state: 'state-123', ...over }).toString();
const codeFor = async (who, query = asked()) => new URL((await s.call('POST', '/connect/extension', { origin: ORIGIN, cookie: who.web, body: { query } })).body.url).searchParams.get('code');
const exchange = (body, origin = EXT_ORIGIN) => s.call('POST', '/v1/auth/exchange', { origin, body: { verifier: VERIFIER, ...body } });

test('extension sign-in: the page, a one-time code, then a session that is never in an address', async () => {
  const page = await s.call('GET', `/connect?${asked()}`);
  assert.equal(page.status, 200);
  assert.match(page.text, /Email me a code/);
  assert.match((await s.call('GET', `/connect?${asked()}`, { cookie: sam.web })).text, /sam@example\.com/);
  const res = await s.call('POST', '/connect/extension', { origin: ORIGIN, cookie: sam.web, body: { query: asked() } });
  const url = new URL(res.body.url);
  assert.equal(url.origin, `https://${EXT}.chromiumapp.org`);
  assert.equal(url.searchParams.get('state'), 'state-123');
  assert.ok(!res.text.includes('gh_session_'));
  const code = url.searchParams.get('code');
  const ok = await exchange({ code });
  assert.equal(ok.status, 200);
  assert.match(ok.body.token, /^gh_session_/);
  assert.equal(ok.body.account.user.email, 'sam@example.com');
  assert.equal((await exchange({ code })).status, 400, 'a code works once');
  const { rows } = await s.db.query('select * from sessions');
  assert.ok(!JSON.stringify(rows).includes(ok.body.token), 'only a hash is stored');
});

test('extension sign-in: refuses another extension, a wrong secret, an old code and other sites', async () => {
  const other = 'p'.repeat(32);
  assert.equal((await s.call('GET', `/connect?${asked({ ext: other })}`)).status, 400);
  assert.equal((await s.call('POST', '/connect/extension', { origin: ORIGIN, cookie: sam.web, body: { query: asked({ ext: other }) } })).status, 400);
  assert.equal((await s.call('POST', '/connect/extension', { origin: ORIGIN, cookie: sam.web, body: { query: asked({ challenge: 'short' }) } })).status, 400);
  assert.equal((await s.call('POST', '/connect/extension', { origin: 'https://evil.test', cookie: sam.web, body: { query: asked() } })).status, 403);
  assert.equal((await s.call('POST', '/connect/extension', { cookie: sam.web, body: { query: asked() } })).status, 403);
  const wrong = await codeFor(sam);
  assert.equal((await exchange({ code: wrong, verifier: 'guess' })).status, 400);
  assert.equal((await exchange({ code: wrong })).status, 400, 'a wrong guess uses the code up');
  assert.equal((await exchange({ code: await codeFor(sam) }, ORIGIN)).status, 403);
  assert.equal((await exchange({ code: await codeFor(sam) }, `chrome-extension://${other}`)).status, 403);
  const old = await codeFor(sam);
  await s.db.query(`update sign_in_codes set expires_at = now() - interval '1 second'`);
  assert.equal((await exchange({ code: old })).status, 400);
});

test('web sign-in: wrong codes, Google and signing out', async () => {
  assert.equal((await s.call('POST', '/connect/code', { origin: ORIGIN, body: { email: 'nope' } })).status, 400);
  await s.call('POST', '/connect/code', { origin: ORIGIN, body: { email: 'new@example.com' } });
  const bad = await s.call('POST', '/connect/verify', { origin: ORIGIN, body: { email: 'new@example.com', code: '000000' } });
  assert.equal(bad.status, 400);
  assert.equal(bad.cookies.length, 0);

  const go = await s.call('POST', '/connect/google', { origin: ORIGIN, body: { query: asked() } });
  assert.match(go.body.url, /accounts\.google/);
  for (const c of go.cookies) assert.match(c, /; Secure; HttpOnly; SameSite=Lax/);
  const jar = go.cookies.map((c) => c.split(';')[0]).join('; ');
  const back = await s.call('GET', '/connect/return?neon_auth_session_verifier=google-ok', { cookie: jar });
  assert.equal(back.status, 303);
  assert.equal(back.headers.get('location'), `/connect?${asked()}`, 'on with what they were doing');
  assert.ok(back.cookies.some((c) => c.startsWith('__Secure-neon-auth.session_token=')));
  const failed = await s.call('GET', '/connect/return?neon_auth_session_verifier=forged', { cookie: jar });
  assert.match(failed.headers.get('location'), /problem=google$/);

  const web = await s.webSignIn('out@example.com');
  assert.equal((await s.call('GET', '/account', { cookie: web })).status, 200);
  assert.equal((await s.call('POST', '/connect/sign-out', { origin: ORIGIN, cookie: web })).status, 200);
  assert.equal((await s.call('GET', '/account', { cookie: web })).status, 303);
});

test('sign-in is limited per address and per email', async () => {
  const ask = (email, ip) => s.call('POST', '/connect/code', { origin: ORIGIN, ip, body: { email } });
  let last;
  for (let i = 0; i < 6; i++) last = await ask('flood@example.com', `192.0.2.${i}`);
  assert.equal(last.status, 429);
  for (let i = 0; i < 21; i++) last = await ask(`f${i}@example.com`, '192.0.2.99');
  assert.equal(last.status, 429);
  const { rows } = await s.db.query('select bucket from rate_limits');
  assert.ok(rows.every((r) => /^[0-9a-f]{64}$/.test(r.bucket)), 'no address or email is kept');
});

test('sessions: expire, slide forward with use, and can be ended', async () => {
  const { body } = await exchange({ code: await codeFor(sam) });
  const get = () => s.call('GET', '/v1/account', { token: body.token });
  const me = (await get()).body;
  const here = me.sessions.find((x) => x.current);
  assert.ok(here);
  await s.db.query(`update sessions set last_used = now() - interval '2 days', expires_at = now() + interval '3 days' where id = $1`, [here.id]);
  await get();
  const { rows: [row] } = await s.db.query('select expires_at from sessions where id = $1', [here.id]);
  assert.ok(new Date(row.expires_at) - Date.now() > 59 * 86_400_000);
  assert.equal((await s.call('DELETE', `/v1/sessions/${here.id}`, { token: sam.token })).status, 200);
  assert.equal((await get()).status, 401);
  const next = (await exchange({ code: await codeFor(sam) })).body.token;
  await s.db.query(`update sessions set expires_at = now() - interval '1 second' where token_hash in (select token_hash from sessions order by created_at desc limit 1)`);
  assert.equal((await s.call('GET', '/v1/sync', { token: next })).status, 401);
  assert.equal((await s.call('POST', '/v1/auth/signout', { token: sam.token })).status, 200);
  assert.equal((await s.call('GET', '/v1/sync', { token: sam.token })).status, 401);
  sam = await s.signIn('sam@example.com');
});

test('two people can never read or change each other\'s things, on every route', async () => {
  await s.sendOps(sam, [op('task.add', { task: task('PRIVATE-SAM', 'shared-id') }), op('note.add', { note: { id: 'n', text: 'PRIVATE-SAM' } })], { calendar: { events: [{ title: 'PRIVATE-SAM', start: Date.now() + 1000, end: Date.now() + 9e6 }] }, presence: { sound: 'PRIVATE-SAM' }, layout: { x: 'PRIVATE-SAM' }, tab: 'same-tab' });
  const agent = await s.agent(sam, 'full', 'PRIVATE-SAM');
  await s.tool(agent.key, 'start_focus', { intent: 'PRIVATE-SAM' });
  await s.tool(agent.key, 'put_card', { card: { id: 'card', text: 'PRIVATE-SAM' } });
  const before = await s.sync(sam);
  const samAccount = (await s.call('GET', '/v1/account', { token: sam.token })).body;
  const mine = await s.agent(eve, 'full', 'Eve agent');

  const session = samAccount.sessions[0].id;
  const tries = [
    ['GET', '/v1/sync?rev=0&seq=0&tab=same-tab'], ['POST', '/v1/ops', { rev: 0, seq: 0, tab: 'same-tab', ops: [op('task.update', { id: 'shared-id', patch: { title: 'EVE' } }), op('task.delete', { id: 'shared-id' }), op('card.dismiss', { cardId: 'card' }), op('note.delete', { id: 'n' })] }],
    ['POST', '/v1/import', { mode: 'replace', data: { tasks: [], notes: [] } }], ['GET', '/v1/account'], ['PATCH', '/v1/account', { name: 'EVE', user_id: sam.id, id: sam.id }],
    ['GET', '/v1/account/export'], ['PATCH', `/v1/agents/${agent.id}`, { level: 'read' }], ['DELETE', `/v1/agents/${agent.id}`], ['DELETE', `/v1/sessions/${session}`],
  ];
  for (const [method, path, body] of tries) {
    for (const auth of [{ token: eve.token }, { cookie: eve.web, origin: ORIGIN }]) {
      const res = await s.call(method, path, { ...auth, body });
      assert.ok(!/PRIVATE-SAM|sam@example/.test(res.text), `${method} ${path} shows someone else's data`);
      if (/agents\/|sessions\//.test(path)) assert.equal(res.status, 404, path);
    }
  }
  for (const t of ['get_dashboard', 'list_tasks', 'list_notes', 'list_cards', 'get_calendar', 'get_layout', 'check_in', 'get_events', 'list_schedules']) {
    assert.ok(!(await s.tool(mine.key, t, { list: 'all', all: true })).text.includes('PRIVATE-SAM'), t);
  }
  await s.tool(mine.key, 'delete_task', { task: 'shared-id' });
  await s.tool(mine.key, 'remove_card', { id: 'card' });
  assert.deepEqual((await s.sync(sam)).body.state, before.body.state, 'nothing of Sam\'s changed');
  assert.equal((await s.call('GET', '/v1/account', { token: sam.token })).body.agents.length, samAccount.agents.length);
  // The wrong kind of secret never works.
  for (const [method, path] of tries) {
    assert.equal((await s.call(method, path, { token: agent.key, body: method === 'GET' ? undefined : {} })).status, 401, `${path} with an agent key`);
    assert.equal((await s.call(method, path, { body: method === 'GET' ? undefined : {}, origin: ORIGIN })).status, 401, `${path} signed out`);
  }
});

test('account changes from another site are refused, even with the cookie', async () => {
  for (const origin of ['https://evil.test', undefined, 'null']) {
    const res = await s.call('DELETE', '/v1/account', { cookie: sam.web, origin, body: { confirm: 'delete' } });
    assert.equal(res.status, 403, String(origin));
  }
  assert.equal((await s.call('PATCH', '/v1/account', { token: sam.token, body: { analytics: 'no' } })).status, 400);
  const p = await s.call('PATCH', '/v1/account', { token: sam.token, body: { name: 'Sam', analytics: false, emails: { weekly: true } } });
  assert.deepEqual([p.body.user.name, p.body.analytics, p.body.emails], ['Sam', false, { morning: false, weekly: true }]);
});

test('export: has everything of theirs and no secrets', async () => {
  const res = await s.call('GET', '/v1/account/export', { token: sam.token });
  assert.equal(res.status, 200);
  assert.ok(res.body.dashboard.tasks.length && res.body.calendar.length && res.body.layout);
  assert.equal(res.body.account.user.email, 'sam@example.com');
  assert.doesNotMatch(res.text, /hash|gh_session|gh_agent/);
});

test('deleting an account leaves no row about that person anywhere, and nobody else is touched', async () => {
  await s.db.query(`insert into neon_auth."user" values ($1, 'sam@example.com', 'Sam'), ($2, 'eve@example.com', 'Eve')`, [sam.id, eve.id]);
  for (const t of ['session', 'account']) await s.db.query(`insert into neon_auth."${t}" (id, "userId") values ('a', $1), ('b', $2)`, [sam.id, eve.id]);
  for (const t of ['oauthConsent', 'oauthRefreshToken', 'oauthAccessToken']) await s.db.query(`insert into neon_auth."${t}" (id, "userId", "clientId") values ('a', $1, 'c'), ('b', $2, 'c')`, [sam.id, eve.id]);
  await s.db.query(`insert into neon_auth."verification" values ('a', 'sign-in-otp-sam@example.com', 'x'), ('b', 'sign-in-otp-notsam@example.com', 'x')`);
  await codeFor(sam);
  const { key } = await s.agent(sam, 'full', 'Last one');
  assert.equal((await s.call('DELETE', '/v1/account', { token: sam.token, body: {} })).status, 400);
  assert.equal((await s.call('DELETE', '/v1/account', { token: sam.token, body: { confirm: 'delete' } })).status, 200);

  const { rows: counts } = await s.db.query('select 1 from rate_limits where bucket = any($1)', [bucketsOf(sam)]);
  assert.equal(counts.length, 0);
  const { rows: tables } = await s.db.query(`select table_schema as s, table_name as t from information_schema.tables where table_schema in ('public', 'neon_auth')`);
  assert.ok(tables.length > 15);
  let eves = 0;
  for (const { s: schema, t } of tables) {
    const { rows } = await s.db.query(`select to_jsonb(x)::text as row from "${schema}"."${t}" x`);
    const left = rows.filter((r) => r.row.includes(sam.id) || /[^t]sam@example\.com/.test(r.row) || r.row.includes('PRIVATE-SAM'));
    assert.deepEqual(left, [], `${schema}.${t}`);
    eves += rows.filter((r) => r.row.includes(eve.id)).length;
  }
  assert.ok(eves >= 10);
  assert.equal((await s.db.query('select 1 from neon_auth."verification"')).rows.length, 1);
  assert.equal((await s.sync(sam)).status, 401);
  assert.equal((await s.tool(key, 'get_dashboard')).status, 401);
  assert.equal((await s.sync(eve)).status, 200);
});

test('disconnecting an agent that signed in also clears its consent at Neon', async () => {
  const query = s.neon.oauthQuery();
  await s.call('POST', '/connect/consent', { origin: ORIGIN, cookie: eve.web, body: { query, accept: true, level: 'show' } });
  const agent = (await s.call('GET', '/v1/account', { token: eve.token })).body.agents.find((a) => a.kind === 'oauth');
  await s.db.query(`insert into neon_auth."oauthConsent" values ('mine', $1, 'https://chatgpt.com/oauth/golden-hour.json'), ('other', $1, 'another')`, [eve.id]);
  await s.call('DELETE', `/v1/agents/${agent.id}`, { token: eve.token });
  const { rows } = await s.db.query(`select id from neon_auth."oauthConsent" where id in ('mine', 'other')`);
  assert.deepEqual(rows, [{ id: 'other' }]);
});
