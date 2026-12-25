// Runs the whole server in this process: a real Postgres (PGlite), and stand-ins for Neon Auth, Resend and PostHog.
import { PGlite } from '@electric-sql/pglite';
import { fakeNeon, AUTH_URL } from '../scripts/fake-neon.mjs';
import { createApp } from '../src/app.mjs';
import { readConfig } from '../src/config.mjs';
import { pgDb, pgliteDb } from '../src/db.mjs';
import { migrate } from '../src/migrate.mjs';
import { challengeOf } from '../src/util.mjs';

export const ORIGIN = 'https://golden.example.test';
export const EXT = 'abcdefghijklmnopabcdefghijklmnop';
export const EXT_ORIGIN = `chrome-extension://${EXT}`;
export const CRON = 'cron-secret-for-tests';

// With TEST_DATABASE_URL (a Postgres that tests may make databases in) the same tests run on it, with many connections.
let made = 0;
async function realDatabase(url) {
  const name = `golden_hour_test_${process.pid}_${++made}`;
  const admin = pgDb(url);
  await admin.exec(`create database ${name}`);
  const own = new URL(url);
  own.pathname = `/${name}`;
  const db = pgDb(own.toString());
  return { ...db, async close() { await db.close(); await admin.exec(`drop database ${name} with (force)`); await admin.close(); } };
}

export async function start({ env = {}, keys = true, readCalendar, stops } = {}) {
  const db = process.env.TEST_DATABASE_URL ? await realDatabase(process.env.TEST_DATABASE_URL) : pgliteDb(new PGlite());
  await migrate(db);
  const config = readConfig({
    PUBLIC_ORIGIN: ORIGIN, NEON_AUTH_BASE_URL: AUTH_URL, EXTENSION_IDS: EXT, CRON_SECRET: CRON,
    ...(keys ? { RESEND_API_KEY: 're_test', EMAIL_FROM: 'Golden Hour <hello@example.test>', POSTHOG_KEY: 'phc_test', POSTHOG_HOST: 'https://posthog.example.test' } : {}), ...env,
  });
  const neon = await fakeNeon({ mcpUrl: config.mcpUrl, origin: ORIGIN });
  const waiting = [];
  const app = createApp({ db, config, fetch: neon.fetch, later: (p) => waiting.push(p), readCalendar, stops });
  let address = 1;

  async function call(method, path, { token, origin, cookie, body, headers = {}, ip, raw } = {}) {
    const res = await app(new Request(ORIGIN + path, {
      method,
      headers: {
        'x-forwarded-for': ip || '203.0.113.1',
        ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(origin ? { Origin: origin } : {}), ...(cookie ? { Cookie: cookie } : {}),
        ...(body !== undefined || raw !== undefined ? { 'Content-Type': 'application/json' } : {}), ...headers,
      },
      ...(raw !== undefined ? { body: raw } : body !== undefined ? { body: JSON.stringify(body) } : {}),
    }));
    const text = await res.text();
    let data = null;
    try { data = JSON.parse(text); } catch { /* a page */ }
    return { status: res.status, headers: res.headers, text, body: data, cookies: res.headers.getSetCookie() };
  }

  // Signs someone in the way the extension does, through the web page and the one-time code.
  async function signIn(email) {
    const ip = `198.51.100.${address++}`;
    const web = await webSignIn(email, ip);
    const verifier = `verifier-${email}-0123456789012345678901234567890`;
    const query = new URLSearchParams({ ext: EXT, challenge: challengeOf(verifier), state: 'state-123' }).toString();
    const { body: { url } } = await call('POST', '/connect/extension', { origin: ORIGIN, cookie: web, body: { query } });
    const code = new URL(url).searchParams.get('code');
    const { body } = await call('POST', '/v1/auth/exchange', { origin: EXT_ORIGIN, ip, body: { code, verifier, label: 'Chrome on Mac' } });
    return { token: body.token, id: neon.users.get(email).id, email, web, account: body.account };
  }
  async function webSignIn(email, ip = `198.51.100.${address++}`) {
    await call('POST', '/connect/code', { origin: ORIGIN, ip, body: { email } });
    const res = await call('POST', '/connect/verify', { origin: ORIGIN, ip, body: { email, code: neon.codes.get(email) } });
    return res.cookies.map((c) => c.split(';')[0]).join('; ');
  }
  const agent = async (who, level = 'full', name = `Agent ${level}`) => (await call('POST', '/v1/agents', { token: who.token, body: { name, level } })).body;
  const tool = (key, name, args = {}) => call('POST', `/v1/tools/${name}`, { token: key, body: args });
  const mcp = (token, method, params, id = 1) => call('POST', '/mcp', { token, body: { jsonrpc: '2.0', id, method, params }, headers: { Accept: 'application/json, text/event-stream' } });
  const sync = (who, query = {}) => call('GET', `/v1/sync?${new URLSearchParams(query)}`, { token: who.token });
  const sendOps = (who, ops, more = {}) => call('POST', '/v1/ops', { token: who.token, body: { ops, ...more } });
  const settle = async () => { await Promise.all(waiting.splice(0)); };

  return { app, db, config, neon, call, signIn, webSignIn, agent, tool, mcp, sync, sendOps, settle, close: () => db.close() };
}

let n = 0;
export const op = (type, fields = {}, opId = `op-${++n}`) => ({ opId, at: Date.now(), op: { type, ...fields } });
export const task = (title, id = `t-${++n}`) => ({ id, title, done: false, list: 'today', createdAt: Date.now(), doneAt: null });
