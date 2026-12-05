import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  allowedExtension, extensionIds, parseSyncProtocols, hashToken, googleAuthUrl, extensionRedirect, userDashName,
} from '../../cloud/src/auth-utils.mjs';
import { handleDefault, handleMcp } from '../../cloud/src/auth.mjs';
import { consentPage } from '../../cloud/src/consent.html.mjs';

const EXT = 'abcdefghijklmnopabcdefghijklmnop';
const OTHER_EXT = 'ponmlkjihgfedcbaponmlkjihgfedcba';
const ORIGIN = 'https://golden.example';

// ------------------------------------------------------------ auth-utils

test('auth-utils: only listed extension IDs are allowed', () => {
  assert.equal(allowedExtension(EXT, [EXT]), true);
  assert.equal(allowedExtension(OTHER_EXT, [EXT]), false);
  assert.equal(allowedExtension(EXT, []), false);
  assert.equal(allowedExtension('', ['']), false);
  assert.equal(allowedExtension(undefined, [EXT]), false);
  assert.equal(allowedExtension('evil.example/x', ['evil.example/x']), false, 'not an extension ID');
});

test('auth-utils: EXTENSION_IDS is comma-separated and trimmed', () => {
  assert.deepEqual(extensionIds(` ${EXT} , ${OTHER_EXT},, `), [EXT, OTHER_EXT]);
  assert.deepEqual(extensionIds(undefined), []);
});

test('auth-utils: sync protocols need golden-hour and a token', () => {
  assert.deepEqual(parseSyncProtocols('golden-hour, token.abc'), { ok: true, token: 'abc' });
  assert.deepEqual(parseSyncProtocols('token.abc,golden-hour'), { ok: true, token: 'abc' });
  assert.equal(parseSyncProtocols('token.abc').ok, false);
  assert.equal(parseSyncProtocols('golden-hour').ok, false);
  assert.equal(parseSyncProtocols('golden-hour, token.').ok, false);
  assert.equal(parseSyncProtocols(null).ok, false);
});

test('auth-utils: hashToken is SHA-256 hex', async () => {
  assert.equal(await hashToken('abc'), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
});

test('auth-utils: the Google URL asks for exactly openid, email and profile', () => {
  const url = googleAuthUrl({ clientId: 'cid', redirectUri: `${ORIGIN}/callback`, state: 's1' });
  assert.ok(url.startsWith('https://accounts.google.com/o/oauth2/v2/auth?'));
  assert.ok(url.includes('scope=openid+email+profile'));
  assert.ok(url.includes('prompt=select_account'));
  const q = new URL(url).searchParams;
  assert.deepEqual(q.get('scope').split(' '), ['openid', 'email', 'profile']);
  assert.equal(q.get('client_id'), 'cid');
  assert.equal(q.get('redirect_uri'), `${ORIGIN}/callback`);
  assert.equal(q.get('response_type'), 'code');
  assert.equal(q.get('state'), 's1');
});

test('auth-utils: the extension redirect carries the token in the fragment', () => {
  const url = new URL(extensionRedirect(EXT, { token: 't0k', email: 'a@b.c', sub: '1', name: 'A B' }));
  assert.equal(url.origin, `https://${EXT}.chromiumapp.org`);
  assert.equal(url.pathname, '/cloud');
  assert.equal(url.search, '');
  const frag = new URLSearchParams(url.hash.slice(1));
  assert.equal(frag.get('token'), 't0k');
  assert.equal(frag.get('name'), 'A B');
});

test('auth-utils: userDashName needs a sub', () => {
  assert.equal(userDashName({ sub: '42' }), 'google:42');
  assert.throws(() => userDashName({}));
  assert.throws(() => userDashName(undefined));
});

test('consent page escapes the client name', () => {
  const html = consentPage({ clientName: '<script>alert(1)</script>', state: 'a"b', redirectHost: 'x<y' });
  assert.ok(!html.includes('<script>alert'));
  assert.ok(html.includes('&lt;script&gt;'));
  assert.ok(html.includes('value="a&quot;b"'));
  assert.ok(html.includes('wants to read and change your Golden Hour tasks, goal, top three, notes, widgets, cards and schedules, and to read your calendar snapshot.'));
  assert.ok(html.includes('<a href="/privacy">'), 'links to the privacy policy');
  assert.ok(!/gradient|glow/i.test(html));
});

// ------------------------------------------------------------ handleDefault with a fake env

function fakeKV(calls = []) {
  const map = new Map();
  return {
    map,
    async get(key, type) {
      const v = map.has(key) ? map.get(key) : null;
      return type === 'json' && v != null ? JSON.parse(v) : v;
    },
    async put(key, value) { map.set(key, String(value)); },
    async delete(key) { calls.push(['kvdelete', key]); map.delete(key); },
    async list({ prefix = '', cursor } = {}) {
      const names = [...map.keys()].filter((k) => k.startsWith(prefix)).sort();
      const start = cursor ? Number(cursor) : 0;
      const page = names.slice(start, start + 2); // tiny pages, to exercise the cursor
      const done = start + 2 >= names.length;
      return { keys: page.map((name) => ({ name })), list_complete: done, cursor: done ? undefined : String(start + 2) };
    },
  };
}

function fakeEnv({ dev = false } = {}) {
  const calls = [];
  const grants = new Map([['u1', ['g1', 'g2', 'g3']], ['u2', ['g9']]]);
  const authReq = { responseType: 'code', clientId: 'client-1', redirectUri: 'https://claude.ai/api/mcp/auth_callback', scope: ['dashboard'], state: 'client-state', issuer: ORIGIN, resource: `${ORIGIN}/mcp` };
  const env = {
    PUBLIC_ORIGIN: dev ? 'http://localhost:8787' : ORIGIN,
    EXTENSION_IDS: ` ${EXT} , other`,
    GOOGLE_CLIENT_ID: 'gid',
    GOOGLE_CLIENT_SECRET: 'gsecret',
    OAUTH_KV: fakeKV(calls),
    calls,
    OAUTH_PROVIDER: {
      async parseAuthRequest() { calls.push(['parseAuthRequest']); return { ...authReq }; },
      async lookupClient(id) { calls.push(['lookupClient', id]); return { clientId: id, clientName: 'Claude <3', redirectUris: [authReq.redirectUri] }; },
      async completeAuthorization(opts) { calls.push(['completeAuthorization', opts]); return { redirectTo: `${authReq.redirectUri}?code=c1&state=client-state` }; },
      async listUserGrants(userId, { cursor } = {}) {
        calls.push(['listUserGrants', userId, cursor]);
        const all = grants.get(userId) || [];
        const start = cursor ? Number(cursor) : 0;
        const items = all.slice(start, start + 2).map((id) => ({ id, userId }));
        return { items, cursor: start + 2 < all.length ? String(start + 2) : undefined };
      },
      async revokeGrant(id, userId) { calls.push(['revokeGrant', id, userId]); },
    },
    USER_DASH: {
      getByName(name) {
        return {
          setAccount: async (acct) => { calls.push(['setAccount', name, acct]); },
          deleteEverything: async () => { calls.push(['deleteEverything', name]); },
          closeSession: async (hash, code) => { calls.push(['closeSession', name, hash, code]); },
          mcp: async (body, opts) => { calls.push(['mcp', name, body, opts]); return body.method?.startsWith?.('notifications/') ? { json: null, status: 202, sessionId: 's9' } : { json: { jsonrpc: '2.0', id: body.id, result: {} }, status: 200, sessionId: opts.sessionId || 's1' }; },
          fetch: async (req) => { calls.push(['dofetch', name, req.headers.get('Sec-WebSocket-Protocol'), req.headers.get('X-Golden-Hour-Session')]); return new Response('forwarded', { status: 200 }); },
        };
      },
    },
  };
  return env;
}

const realFetch = globalThis.fetch;
let googleCalls;
let googleUser;
beforeEach(() => {
  googleCalls = [];
  googleUser = { sub: '1001', email: 'ann@example.com', email_verified: true, name: 'Ann' };
  globalThis.fetch = async (url, init = {}) => {
    googleCalls.push([String(url), init]);
    if (String(url) === 'https://oauth2.googleapis.com/token') return Response.json({ access_token: 'g-access', token_type: 'Bearer' });
    if (String(url) === 'https://openidconnect.googleapis.com/v1/userinfo') return Response.json(googleUser);
    return new Response('unexpected', { status: 500 });
  };
});
afterEach(() => { globalThis.fetch = realFetch; });

const call = (env, path, init) => handleDefault(new Request(ORIGIN + path, init), env, {});
const form = (fields) => ({ method: 'POST', body: new URLSearchParams(fields), headers: { 'Content-Type': 'application/x-www-form-urlencoded' } });
const authKeys = (env) => [...env.OAUTH_KV.map.keys()].filter((k) => k.startsWith('gh-auth:'));

async function startExtSignIn(env) {
  const r = await call(env, `/auth/extension?ext=${EXT}`);
  assert.equal(r.status, 302);
  const google = new URL(r.headers.get('Location'));
  assert.equal(google.origin, 'https://accounts.google.com');
  assert.equal(google.searchParams.get('redirect_uri'), `${env.PUBLIC_ORIGIN}/callback`);
  return google.searchParams.get('state');
}

async function signInExt(env) {
  const state = await startExtSignIn(env);
  const r = await call(env, `/callback?state=${state}&code=gcode`);
  assert.equal(r.status, 302);
  const loc = new URL(r.headers.get('Location'));
  return new URLSearchParams(loc.hash.slice(1)).get('token');
}

test('/auth/extension with an unknown ID gives 400', async () => {
  const env = fakeEnv();
  assert.equal((await call(env, `/auth/extension?ext=${OTHER_EXT}`)).status, 400);
  assert.equal((await call(env, '/auth/extension')).status, 400);
  assert.deepEqual(authKeys(env), []);
});

test('/callback state is single-use', async () => {
  const env = fakeEnv();
  const state = await startExtSignIn(env);
  assert.equal((await call(env, `/callback?state=${state}&code=gcode`)).status, 302);
  assert.equal((await call(env, `/callback?state=${state}&code=gcode`)).status, 400);
  assert.equal((await call(env, '/callback?state=never-issued&code=gcode')).status, 400);
});

test('ext callback exchanges the code, sets the account and redirects with the token in the fragment', async () => {
  const env = fakeEnv();
  const state = await startExtSignIn(env);
  const r = await call(env, `/callback?state=${state}&code=gcode`);
  const loc = new URL(r.headers.get('Location'));
  assert.equal(loc.origin, `https://${EXT}.chromiumapp.org`);
  assert.equal(loc.pathname, '/cloud');
  assert.equal(loc.search, '', 'no token in the query');
  const frag = new URLSearchParams(loc.hash.slice(1));
  const token = frag.get('token');
  assert.match(token, /^[A-Za-z0-9_-]{43}$/);
  assert.equal(frag.get('email'), 'ann@example.com');
  assert.equal(frag.get('sub'), '1001');
  assert.equal(frag.get('name'), 'Ann');

  const [tokenUrl, tokenInit] = googleCalls[0];
  assert.equal(tokenUrl, 'https://oauth2.googleapis.com/token');
  assert.equal(tokenInit.method, 'POST');
  const sent = new URLSearchParams(String(tokenInit.body));
  assert.equal(sent.get('grant_type'), 'authorization_code');
  assert.equal(sent.get('code'), 'gcode');
  assert.equal(sent.get('redirect_uri'), `${ORIGIN}/callback`);
  assert.equal(sent.get('client_secret'), 'gsecret');
  assert.equal(new Headers(googleCalls[1][1].headers).get('Authorization'), 'Bearer g-access');

  assert.deepEqual(env.calls.find((c) => c[0] === 'setAccount'), ['setAccount', 'google:1001', { sub: '1001', email: 'ann@example.com', name: 'Ann' }]);
  const hash = await hashToken(token);
  assert.equal(JSON.parse(env.OAUTH_KV.map.get(`gh-sess:${hash}`)).sub, '1001');
  assert.equal(env.OAUTH_KV.map.get(`gh-user-sess:1001:${hash}`), '1');
  assert.deepEqual(authKeys(env), [], 'state consumed');
});

test('callback refuses an unverified Google email', async () => {
  const env = fakeEnv();
  googleUser.email_verified = false;
  const state = await startExtSignIn(env);
  const r = await call(env, `/callback?state=${state}&code=gcode`);
  assert.equal(r.status, 403);
  assert.ok(!env.calls.some((c) => c[0] === 'setAccount'));
  assert.ok(![...env.OAUTH_KV.map.keys()].some((k) => k.startsWith('gh-sess:')));
});

test('consent page, Allow, then the mcp callback completes authorization with the bare sub', async () => {
  const env = fakeEnv();
  const page = await call(env, '/authorize?response_type=code&client_id=client-1');
  assert.equal(page.status, 200);
  assert.equal(page.headers.get('X-Frame-Options'), 'DENY');
  const html = await page.text();
  assert.ok(html.includes('Claude &lt;3 wants to read and change your Golden Hour tasks, goal, top three, notes, widgets, cards and schedules, and to read your calendar snapshot.'));
  assert.ok(html.includes('claude.ai'), 'shows where access goes');
  const state = html.match(/name="state" value="([^"]+)"/)[1];
  const stored = JSON.parse(env.OAUTH_KV.map.get(`gh-auth:${state}`));
  assert.equal(stored.kind, 'mcp');
  assert.equal(stored.clientName, 'Claude <3');

  // The callback refuses a state nobody approved yet.
  const early = await call(env, `/callback?state=${state}&code=gcode`);
  assert.equal(early.status, 400);
});

// Consent page, then Allow. Returns the state, the Allow response and the cookie nonce it set.
async function allowMcp(env) {
  const html = await (await call(env, '/authorize?response_type=code&client_id=client-1')).text();
  const state = html.match(/name="state" value="([^"]+)"/)[1];
  const allow = await call(env, '/authorize', form({ state, decision: 'allow' }));
  const nonce = /^__Host-gh-auth=([^;]+);/.exec(allow.headers.get('Set-Cookie') || '')?.[1];
  return { state, allow, nonce };
}
const withCookie = (cookie) => ({ headers: { Cookie: cookie } });

test('Allow sets the binding cookie with Secure, HttpOnly, SameSite=Lax, Path=/ and Max-Age=600', async () => {
  const env = fakeEnv();
  const { state, allow, nonce } = await allowMcp(env);
  assert.equal(allow.status, 302);
  const google = new URL(allow.headers.get('Location'));
  assert.equal(google.origin, 'https://accounts.google.com');
  assert.equal(google.searchParams.get('state'), state);
  assert.match(nonce, /^[A-Za-z0-9_-]{43}$/);
  const attrs = allow.headers.get('Set-Cookie').split(';').slice(1).map((a) => a.trim());
  assert.deepEqual(attrs.sort(), ['HttpOnly', 'Max-Age=600', 'Path=/', 'SameSite=Lax', 'Secure']);
  const stored = JSON.parse(env.OAUTH_KV.map.get(`gh-auth:${state}`));
  assert.equal(stored.cookieHash, await hashToken(nonce), 'only the hash is stored');
  assert.ok(!JSON.stringify(stored).includes(nonce));
});

test('mcp callback without the cookie gives 400', async () => {
  const env = fakeEnv();
  const { state } = await allowMcp(env);
  const r = await call(env, `/callback?state=${state}&code=gcode`);
  assert.equal(r.status, 400);
  assert.match(r.headers.get('Set-Cookie'), /^__Host-gh-auth=;.*Max-Age=0/);
  assert.ok(!env.calls.some((c) => c[0] === 'completeAuthorization' || c[0] === 'setAccount'));
  assert.equal(googleCalls.length, 0, 'Google is not even asked');
});

test('mcp callback with the wrong cookie gives 400', async () => {
  const env = fakeEnv();
  const { state, nonce } = await allowMcp(env);
  const other = await allowMcp(env); // another authorization: a real nonce, but not this state's
  assert.notEqual(other.nonce, nonce);
  const r = await call(env, `/callback?state=${state}&code=gcode`, withCookie(`__Host-gh-auth=${other.nonce}`));
  assert.equal(r.status, 400);
  assert.equal((await call(env, `/callback?state=${state}&code=gcode`, withCookie(`__Host-gh-auth=${nonce}`))).status, 400, 'the state was used up');
  assert.ok(!env.calls.some((c) => c[0] === 'completeAuthorization'));
});

test('mcp callback with the right cookie calls completeAuthorization with userId === sub', async () => {
  const env = fakeEnv();
  // A client that asks for other scopes still gets only 'dashboard'.
  const parse = env.OAUTH_PROVIDER.parseAuthRequest;
  env.OAUTH_PROVIDER.parseAuthRequest = async (...a) => ({ ...(await parse(...a)), scope: ['dashboard', 'admin'] });
  const { state, nonce } = await allowMcp(env);
  const r = await call(env, `/callback?state=${state}&code=gcode`, withCookie(`theme=dark; __Host-gh-auth=${nonce}; x=1`));
  assert.equal(r.status, 302);
  assert.equal(r.headers.get('Location'), 'https://claude.ai/api/mcp/auth_callback?code=c1&state=client-state');
  assert.match(r.headers.get('Set-Cookie'), /^__Host-gh-auth=;.*Max-Age=0/, 'the cookie is cleared');
  const [, opts] = env.calls.find((c) => c[0] === 'completeAuthorization');
  assert.equal(opts.userId, '1001');
  assert.deepEqual(opts.props, { sub: '1001', email: 'ann@example.com', clientName: 'Claude <3' });
  assert.deepEqual(opts.scope, ['dashboard']);
  assert.deepEqual(opts.metadata, { label: 'Claude <3' });
  assert.equal(opts.request.clientId, 'client-1');
  assert.equal((await call(env, `/callback?state=${state}&code=gcode`, withCookie(`__Host-gh-auth=${nonce}`))).status, 400, 'single use');
});

test('mcp callback declined at Google, with the cookie, goes back to the client', async () => {
  const env = fakeEnv();
  const { state, nonce } = await allowMcp(env);
  const r = await call(env, `/callback?state=${state}&error=access_denied`, withCookie(`__Host-gh-auth=${nonce}`));
  assert.equal(r.status, 302);
  assert.equal(new URL(r.headers.get('Location')).searchParams.get('error'), 'access_denied');
});

test('the ext callback needs no cookie and sets none', async () => {
  const env = fakeEnv();
  const state = await startExtSignIn(env);
  const r = await call(env, `/callback?state=${state}&code=gcode`);
  assert.equal(r.status, 302);
  assert.equal(r.headers.get('Set-Cookie'), null);
});

test('consent Cancel redirects to the client with access_denied and the original state', async () => {
  const env = fakeEnv();
  const html = await (await call(env, '/authorize?response_type=code&client_id=client-1')).text();
  const state = html.match(/name="state" value="([^"]+)"/)[1];
  const r = await call(env, '/authorize', form({ state, decision: 'cancel' }));
  assert.equal(r.status, 302);
  const loc = new URL(r.headers.get('Location'));
  assert.equal(loc.origin + loc.pathname, 'https://claude.ai/api/mcp/auth_callback');
  assert.equal(loc.searchParams.get('error'), 'access_denied');
  assert.equal(loc.searchParams.get('state'), 'client-state');
  assert.equal(loc.searchParams.get('iss'), ORIGIN);
  assert.deepEqual(authKeys(env), []);
  assert.ok(!env.calls.some((c) => c[0] === 'completeAuthorization'));
});

test('POST /authorize refuses an unknown state, an ext state and a cross-site post', async () => {
  const env = fakeEnv();
  assert.equal((await call(env, '/authorize', form({ state: 'nope', decision: 'allow' }))).status, 400);
  const extState = await startExtSignIn(env);
  assert.equal((await call(env, '/authorize', form({ state: extState, decision: 'allow' }))).status, 400);
  const html = await (await call(env, '/authorize?response_type=code&client_id=client-1')).text();
  const state = html.match(/name="state" value="([^"]+)"/)[1];
  const init = form({ state, decision: 'allow' });
  init.headers.Origin = 'https://evil.example';
  assert.equal((await call(env, '/authorize', init)).status, 403);
});

test('CORS: an allowed extension origin is echoed, others get none, preflight works', async () => {
  const env = fakeEnv();
  const pre = await call(env, '/account', { method: 'OPTIONS', headers: { Origin: `chrome-extension://${EXT}`, 'Access-Control-Request-Method': 'DELETE' } });
  assert.equal(pre.status, 204);
  assert.equal(pre.headers.get('Access-Control-Allow-Origin'), `chrome-extension://${EXT}`);
  assert.match(pre.headers.get('Access-Control-Allow-Methods'), /DELETE/);
  assert.match(pre.headers.get('Access-Control-Allow-Headers'), /Authorization/);

  const bad = await call(env, '/account', { method: 'OPTIONS', headers: { Origin: 'https://example.com', 'Access-Control-Request-Method': 'DELETE' } });
  assert.equal(bad.headers.get('Access-Control-Allow-Origin'), null);

  const other = await call(env, '/auth/session', { headers: { Origin: `chrome-extension://${OTHER_EXT}` } });
  assert.equal(other.headers.get('Access-Control-Allow-Origin'), null);

  const sess = await call(env, '/auth/session', { headers: { Origin: `chrome-extension://${EXT}` } });
  assert.equal(sess.status, 401);
  assert.equal(sess.headers.get('Access-Control-Allow-Origin'), `chrome-extension://${EXT}`, 'errors are readable too');
});

test('/auth/session returns the signed-in account', async () => {
  const env = fakeEnv();
  const token = await signInExt(env);
  const r = await call(env, '/auth/session', { headers: { Authorization: `Bearer ${token}` } });
  assert.equal(r.status, 200);
  assert.deepEqual(await r.json(), { email: 'ann@example.com', sub: '1001' });
  assert.equal((await call(env, '/auth/session', { headers: { Authorization: 'Bearer wrong' } })).status, 401);
});

const wsHeaders = (token, extra = {}) => ({
  Origin: `chrome-extension://${EXT}`, Upgrade: 'websocket', 'Sec-WebSocket-Protocol': `golden-hour, token.${token}`, ...extra,
});

test('/sync: wrong origin 403, bad or missing token 401, no upgrade 426, else forwarded', async () => {
  const env = fakeEnv();
  const token = await signInExt(env);
  assert.equal((await call(env, '/sync', { headers: wsHeaders(token, { Origin: 'https://example.com' }) })).status, 403);
  assert.equal((await call(env, '/sync', { headers: wsHeaders(token, { Origin: `chrome-extension://${OTHER_EXT}` }) })).status, 403);
  const noOrigin = wsHeaders(token);
  delete noOrigin.Origin;
  assert.equal((await call(env, '/sync', { headers: noOrigin })).status, 403, 'production refuses a missing Origin');
  assert.equal((await call(env, '/sync', { headers: wsHeaders('bad-token') })).status, 401);
  assert.equal((await call(env, '/sync', { headers: wsHeaders(token, { 'Sec-WebSocket-Protocol': 'golden-hour' }) })).status, 401);
  assert.equal((await call(env, '/sync', { headers: wsHeaders(token, { 'Sec-WebSocket-Protocol': `token.${token}` }) })).status, 401, 'golden-hour must be offered');
  const plain = wsHeaders(token);
  delete plain.Upgrade;
  assert.equal((await call(env, '/sync', { headers: plain })).status, 426);
  assert.ok(!env.calls.some((c) => c[0] === 'dofetch'));

  // A session header sent by the client is replaced with the hash of the token that opened the socket.
  const ok = await call(env, '/sync', { headers: wsHeaders(token, { 'X-Golden-Hour-Session': 'forged' }) });
  assert.equal(await ok.text(), 'forwarded');
  const forwarded = env.calls.find((c) => c[0] === 'dofetch');
  assert.equal(forwarded[1], 'google:1001');
  assert.equal(forwarded[3], await hashToken(token));
});

test('/sync in dev accepts a missing Origin but not a wrong one', async () => {
  const env = fakeEnv({ dev: true });
  const token = await signInExt(env);
  const noOrigin = wsHeaders(token);
  delete noOrigin.Origin;
  assert.equal(await (await call(env, '/sync', { headers: noOrigin })).text(), 'forwarded');
  assert.equal((await call(env, '/sync', { headers: wsHeaders(token, { Origin: 'https://example.com' }) })).status, 403);
});

test('signout deletes only this session', async () => {
  const env = fakeEnv();
  const a = await signInExt(env);
  const b = await signInExt(env);
  const r = await call(env, '/auth/signout', { method: 'POST', headers: { Authorization: `Bearer ${a}` } });
  assert.equal(r.status, 204);
  assert.equal((await call(env, '/auth/session', { headers: { Authorization: `Bearer ${a}` } })).status, 401);
  assert.equal((await call(env, '/auth/session', { headers: { Authorization: `Bearer ${b}` } })).status, 200);
  const keys = [...env.OAUTH_KV.map.keys()];
  assert.equal(keys.filter((k) => k.startsWith('gh-sess:')).length, 1);
  assert.equal(keys.filter((k) => k.startsWith('gh-user-sess:1001:')).length, 1);
  assert.deepEqual(env.calls.filter((c) => c[0] === 'closeSession'), [['closeSession', 'google:1001', await hashToken(a), 4001]], 'only its own tabs are closed, as signed out');
});

test('DELETE /account ends the sessions, revokes every grant, then wipes the DO, for this user only', async () => {
  const env = fakeEnv();
  // Two sessions for Ann (sub 1001, grants listed under u1 in the fake), one for Bob.
  const tokens = [await signInExt(env), await signInExt(env), await signInExt(env)];
  googleUser = { sub: 'u2', email: 'bob@example.com', email_verified: true, name: 'Bob' };
  const bob = await signInExt(env);
  googleUser = { sub: 'u1', email: 'cat@example.com', email_verified: true, name: 'Cat' };
  const cat = [await signInExt(env), await signInExt(env), await signInExt(env)];

  const headers = { Authorization: `Bearer ${cat[0]}`, Origin: `chrome-extension://${EXT}` };
  assert.equal((await call(env, '/account', { method: 'DELETE', headers: { ...headers, Origin: 'https://example.com' } })).status, 403);
  const noOrigin = { Authorization: headers.Authorization };
  assert.equal((await call(env, '/account', { method: 'DELETE', headers: noOrigin })).status, 403, 'production needs an Origin');
  assert.equal((await call(env, '/account', { method: 'DELETE', headers: { ...headers, Authorization: 'Bearer nope' } })).status, 401);
  assert.ok(!env.calls.some((c) => c[0] === 'deleteEverything'));

  const r = await call(env, '/account', { method: 'DELETE', headers });
  assert.equal(r.status, 204);
  assert.equal(r.headers.get('Access-Control-Allow-Origin'), `chrome-extension://${EXT}`);
  assert.deepEqual(env.calls.filter((c) => c[0] === 'deleteEverything'), [['deleteEverything', 'google:u1']]);
  assert.deepEqual(env.calls.filter((c) => c[0] === 'revokeGrant').map((c) => [c[1], c[2]]), [['g1', 'u1'], ['g2', 'u1'], ['g3', 'u1']]);

  // Order: the caller's own session first (by its hash, not from a list), then the others with their
  // tabs closed, then the grants, and the wipe last.
  const hashes = await Promise.all(cat.map((t) => hashToken(t)));
  const order = env.calls.filter((c) => ['kvdelete', 'closeSession', 'revokeGrant', 'deleteEverything'].includes(c[0]) && !String(c[1]).startsWith('gh-auth:'));
  assert.deepEqual(order.slice(0, 3), [['kvdelete', `gh-sess:${hashes[0]}`], ['kvdelete', `gh-user-sess:u1:${hashes[0]}`], ['closeSession', 'google:u1', hashes[0], 4002]]);
  assert.deepEqual(new Set(order.filter((c) => c[0] === 'closeSession').map((c) => c[2])), new Set(hashes));
  assert.ok(order.filter((c) => c[0] === 'closeSession').every((c) => c[3] === 4002), 'tabs are told the account was deleted');
  const firstRevoke = order.findIndex((c) => c[0] === 'revokeGrant');
  assert.ok(order.slice(0, firstRevoke).filter((c) => c[0] === 'closeSession').length === 3, 'every session ends before the grants go');
  assert.equal(order.at(-1)[0], 'deleteEverything', 'the wipe is last');

  const keys = [...env.OAUTH_KV.map.keys()];
  assert.equal(keys.filter((k) => k.startsWith('gh-user-sess:u1:')).length, 0);
  for (const t of cat) assert.equal(env.OAUTH_KV.map.has(`gh-sess:${await hashToken(t)}`), false);
  for (const t of [...tokens, bob]) {
    const res = await call(env, '/auth/session', { headers: { Authorization: `Bearer ${t}` } });
    assert.equal(res.status, 200, 'other users keep their sessions');
  }
});

test('dev routes exist only on localhost', async () => {
  const prod = fakeEnv();
  const body = { method: 'POST', body: JSON.stringify({ sub: 'dev-1' }), headers: { 'Content-Type': 'application/json' } };
  assert.equal((await call(prod, '/__dev/session', body)).status, 404);
  assert.equal((await call(prod, '/__dev/dev-1/mcp', { method: 'POST', body: '{}' })).status, 404);

  const dev = fakeEnv({ dev: true });
  const r = await call(dev, '/__dev/session', body);
  assert.equal(r.status, 200);
  const { token } = await r.json();
  assert.deepEqual(dev.calls.find((c) => c[0] === 'setAccount'), ['setAccount', 'google:dev-1', { sub: 'dev-1', email: '', name: '' }]);
  const sess = await call(dev, '/auth/session', { headers: { Authorization: `Bearer ${token}` } });
  assert.deepEqual(await sess.json(), { email: '', sub: 'dev-1' });
  assert.equal((await call(dev, '/__dev/other/thing', { method: 'POST' })).status, 404);
});

test('unknown routes are 404', async () => {
  assert.equal((await call(fakeEnv(), '/nope')).status, 404);
});

// ------------------------------------------------------------ the /mcp API handler

test('/mcp: GET is 405, bad JSON is -32700, a call reaches the user\'s DO', async () => {
  const env = fakeEnv();
  const ctx = { props: { sub: '1001', email: 'ann@example.com', clientName: 'Claude' } };
  const get = await handleMcp(new Request(`${ORIGIN}/mcp`), env, ctx);
  assert.equal(get.status, 405);

  const bad = await handleMcp(new Request(`${ORIGIN}/mcp`, { method: 'POST', body: '{nope' }), env, ctx);
  assert.equal(bad.status, 400);
  assert.equal((await bad.json()).error.code, -32700);

  const ok = await handleMcp(new Request(`${ORIGIN}/mcp`, { method: 'POST', body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' }), headers: { 'Mcp-Session-Id': 'sess-7' } }), env, ctx);
  assert.equal(ok.status, 200);
  assert.equal(ok.headers.get('Mcp-Session-Id'), 'sess-7');
  const [, name, , opts] = env.calls.find((c) => c[0] === 'mcp');
  assert.equal(name, 'google:1001');
  assert.deepEqual(opts, { sessionId: 'sess-7', clientName: 'Claude' });

  const note = await handleMcp(new Request(`${ORIGIN}/mcp`, { method: 'POST', body: JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) }), env, ctx);
  assert.equal(note.status, 202);
  assert.equal(await note.text(), '');
});

test('sign-in routes are limited per IP, other routes are not', async () => {
  const env = fakeEnv();
  const seen = new Map();
  env.AUTH_LIMITER = { async limit({ key }) { seen.set(key, (seen.get(key) || 0) + 1); return { success: seen.get(key) <= 20 }; } };
  const from = (ip, init = {}) => ({ ...init, headers: { ...(init.headers || {}), 'CF-Connecting-IP': ip } });
  for (let i = 0; i < 20; i++) assert.equal((await call(env, `/auth/extension?ext=${EXT}`, from('1.1.1.1'))).status, 302);
  const writes = authKeys(env).length;
  for (const [path, init] of [[`/auth/extension?ext=${EXT}`], ['/authorize?response_type=code&client_id=client-1'], ['/authorize', form({ state: 'x', decision: 'allow' })], ['/callback?state=x&code=y']]) {
    const r = await call(env, path, from('1.1.1.1', init));
    assert.equal(r.status, 429, path);
    assert.match(await r.text(), /Too many sign-in attempts/);
  }
  assert.equal(authKeys(env).length, writes, 'a refused request writes nothing');
  assert.equal((await call(env, `/auth/extension?ext=${EXT}`, from('2.2.2.2'))).status, 302, 'another IP is not limited');
  assert.equal((await call(env, '/nope', from('1.1.1.1'))).status, 404, 'other routes are not limited');
  assert.ok(![...seen.keys()].includes(undefined));
});

test('a failing rate limiter lets sign-in through and logs once', async () => {
  const env = fakeEnv();
  env.AUTH_LIMITER = { async limit() { throw new Error('limiter down'); } };
  const logged = [];
  const realError = console.error;
  console.error = (...a) => logged.push(a.join(' '));
  try {
    for (let i = 0; i < 3; i++) assert.equal((await call(env, `/auth/extension?ext=${EXT}`)).status, 302);
  } finally {
    console.error = realError;
  }
  assert.ok(logged.filter((l) => l.includes('limiter down')).length <= 1, `logged ${logged.length} times`);
});
