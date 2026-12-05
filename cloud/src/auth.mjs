// The Worker's own routes: consent and Google sign-in for MCP clients, the extension's sign-in and
// sessions, /sync, /account, and the /mcp API handler. The OAuth provider (index.mjs) serves its
// endpoints first and hands everything else here, with its helpers as env.OAUTH_PROVIDER.
//
// Takes everything through env and the global fetch, with no cloudflare:* or package imports, so
// Node tests can drive it with a fake env.
//
// OAUTH_KV keys of ours (the provider's own keys use other prefixes):
//   gh-auth:<state>              {kind:'mcp', req, clientName, cookieHash?} or {kind:'ext', ext}, 10 minutes, single use
//   gh-sess:<sha256 of token>    {sub, email, name, createdAt}, an extension session
//   gh-user-sess:<sub>:<sha256>  "1", so every session of a user can be found
import {
  allowedExtension, bearerToken, extensionFromOrigin, extensionIds, extensionRedirect, googleAuthUrl,
  hashToken, parseSyncProtocols, randomToken, SESSION_HEADER, userDashName,
} from './auth-utils.mjs';
import { consentPage } from './consent.html.mjs';

const STATE_TTL = 600;
const AUTH = 'gh-auth:';
const SESS = 'gh-sess:';
const USER_SESS = 'gh-user-sess:';
const GOOGLE_TOKEN = 'https://oauth2.googleapis.com/token';
const GOOGLE_USERINFO = 'https://openidconnect.googleapis.com/v1/userinfo';
const CORS_PATHS = new Set(['/auth/session', '/auth/signout', '/account']);

const EXPIRED = 'This sign-in link has expired or was already used. Start again from the app.';
const TOO_MANY = 'Too many sign-in attempts from here. Wait a minute and try again.';
// The sign-in routes anyone can call. Each writes to KV, so they are limited per IP.
const LIMITED = new Set(['GET /authorize', 'POST /authorize', 'GET /auth/extension', 'GET /callback']);

// Binds an MCP client's Google step to the browser that clicked Allow: Allow sets a random nonce in
// this cookie and keeps its hash with the state; /callback needs the same nonce. A Google link
// forwarded to someone else arrives without it.
const AUTH_COOKIE = '__Host-gh-auth';
const SET_AUTH_COOKIE = (nonce) => `${AUTH_COOKIE}=${nonce}; Secure; HttpOnly; SameSite=Lax; Path=/; Max-Age=${STATE_TTL}`;
const CLEAR_AUTH_COOKIE = `${AUTH_COOKIE}=; Secure; HttpOnly; SameSite=Lax; Path=/; Max-Age=0`;

// ------------------------------------------------------------ small helpers

// The /__dev routes and a missing Origin on /sync and /account are allowed only under wrangler dev.
const isDev = (env) => String(env.PUBLIC_ORIGIN || '').startsWith('http://localhost');
const publicOrigin = (env) => new URL(env.PUBLIC_ORIGIN).origin;

function json(body, status = 200, headers = {}) {
  return new Response(body == null ? null : JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers },
  });
}
function text(message, status) {
  return new Response(message, { status, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' } });
}
function redirect(location) {
  return new Response(null, { status: 302, headers: { Location: location, 'Cache-Control': 'no-store' } });
}
const notFound = () => json({ error: 'Not found' }, 404);

function cookie(request, name) {
  for (const part of (request.headers.get('Cookie') || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return null;
}
function withHeader(response, name, value) {
  const out = new Response(response.body, response);
  out.headers.append(name, value);
  return out;
}

async function kvJson(env, key) {
  const raw = await env.OAUTH_KV.get(key);
  if (raw == null) return null;
  try { return JSON.parse(raw); } catch { return null; }
}
const kvPutState = (env, state, value) => env.OAUTH_KV.put(AUTH + state, JSON.stringify(value), { expirationTtl: STATE_TTL });

// Takes a gh-auth state: it works once.
async function takeState(env, state) {
  if (!state) return null;
  const rec = await kvJson(env, AUTH + state);
  if (rec) await env.OAUTH_KV.delete(AUTH + state);
  return rec;
}

// Origin must be an allowed extension. Under wrangler dev a missing Origin is accepted too,
// because Node's WebSocket cannot send one.
function originAllowed(request, env) {
  const origin = request.headers.get('Origin');
  if (origin == null) return isDev(env);
  return extensionFromOrigin(origin, extensionIds(env.EXTENSION_IDS)) != null;
}

// Cloudflare's rate limiting binding (AUTH_LIMITER in wrangler.jsonc), keyed by the caller's IP.
// Without the binding (Node tests) nothing is limited. If the binding fails, sign-in still works:
// the failure is logged once per isolate and the request goes through.
let limiterFailed = false;
async function rateLimited(request, env) {
  if (!env.AUTH_LIMITER) return false;
  try {
    const { success } = await env.AUTH_LIMITER.limit({ key: request.headers.get('CF-Connecting-IP') || 'unknown' });
    return !success;
  } catch (e) {
    if (!limiterFailed) console.error('Sign-in rate limit failed, so it was skipped:', e?.message);
    limiterFailed = true;
    return false;
  }
}

// The error redirect back to an MCP client (RFC 6749 4.1.2.1, with RFC 9207's iss).
function clientErrorRedirect(req, error) {
  const url = new URL(req.redirectUri);
  url.searchParams.set('error', error);
  if (req.state) url.searchParams.set('state', req.state);
  if (req.issuer) url.searchParams.set('iss', req.issuer);
  return url.toString();
}

// Errors from the provider's helpers: redirect only when the library says it is safe.
function providerError(e) {
  if (e?.name === 'AuthorizationError' && e.redirectTo) return redirect(e.redirectTo);
  if (e?.name === 'AuthorizationError') return text(e.description || 'This sign-in request is not valid.', 400);
  if (e?.name === 'CimdFetchError') return text('This app could not be verified.', 400);
  throw e;
}

function googleRedirect(env, state) {
  if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET) return text('Google sign-in is not set up on this server.', 503);
  return redirect(googleAuthUrl({ clientId: env.GOOGLE_CLIENT_ID, redirectUri: `${publicOrigin(env)}/callback`, state }));
}

// ------------------------------------------------------------ sessions

async function mintSession(env, { sub, email, name }) {
  const token = randomToken();
  const hash = await hashToken(token);
  await env.OAUTH_KV.put(SESS + hash, JSON.stringify({ sub, email, name, createdAt: Date.now() }));
  await env.OAUTH_KV.put(`${USER_SESS}${sub}:${hash}`, '1');
  return token;
}

async function readSession(env, token) {
  if (!token) return null;
  const hash = await hashToken(token);
  const record = await kvJson(env, SESS + hash);
  return record?.sub ? { hash, record } : null;
}

async function listKeys(env, prefix) {
  const names = [];
  let cursor;
  do {
    const page = await env.OAUTH_KV.list({ prefix, ...(cursor ? { cursor } : {}) });
    for (const k of page.keys) names.push(k.name);
    cursor = page.list_complete ? undefined : page.cursor;
  } while (cursor);
  return names;
}

// ------------------------------------------------------------ routes

export async function handleDefault(request, env, ctx) {
  const url = new URL(request.url);
  const path = url.pathname;
  const method = request.method;

  if (path.startsWith('/__dev/')) return isDev(env) ? devRoute(request, env, path) : notFound();
  if (CORS_PATHS.has(path)) return corsRoute(request, env, path);
  if (LIMITED.has(`${method} ${path}`) && (await rateLimited(request, env))) return text(TOO_MANY, 429);
  if (path === '/authorize' && method === 'GET') return authorizePage(request, env);
  if (path === '/authorize' && method === 'POST') return authorizeDecision(request, env);
  if (path === '/auth/extension' && method === 'GET') return extensionSignIn(url, env);
  if (path === '/callback' && method === 'GET') return callback(request, url, env);
  if (path === '/sync' && method === 'GET') return sync(request, env);
  return notFound();
}

// GET /authorize: check the MCP client's request, then ask the user.
async function authorizePage(request, env) {
  let req;
  let client;
  try {
    req = await env.OAUTH_PROVIDER.parseAuthRequest(request);
    client = await env.OAUTH_PROVIDER.lookupClient(req.clientId);
  } catch (e) {
    return providerError(e);
  }
  if (!client) return text('This app is not registered with Golden Hour.', 400);
  const clientName = client.clientName || 'An unnamed app';
  const state = randomToken();
  await kvPutState(env, state, { kind: 'mcp', req, clientName });
  let redirectHost = '';
  try { redirectHost = new URL(req.redirectUri).host; } catch { /* shown without it */ }
  return new Response(consentPage({ clientName, state, redirectHost }), {
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'",
      'X-Frame-Options': 'DENY',
      // same-origin keeps the Origin header on the form post, which authorizeDecision checks.
      'Referrer-Policy': 'same-origin',
    },
  });
}

// POST /authorize: Allow goes on to Google; Cancel goes back to the client with access_denied.
async function authorizeDecision(request, env) {
  const origin = request.headers.get('Origin');
  if (origin != null && origin !== publicOrigin(env)) return text('Forbidden', 403);
  let form;
  try { form = await request.formData(); } catch { return text(EXPIRED, 400); }
  const state = String(form.get('state') || '');
  const rec = state ? await kvJson(env, AUTH + state) : null;
  if (rec?.kind !== 'mcp') return text(EXPIRED, 400);
  if (form.get('decision') !== 'allow') {
    await env.OAUTH_KV.delete(AUTH + state);
    return redirect(clientErrorRedirect(rec.req, 'access_denied'));
  }
  // The callback finishes only states allowed here, in this browser. Allow pressed twice
  // replaces the nonce, and the cookie with it.
  const nonce = randomToken();
  await kvPutState(env, state, { ...rec, cookieHash: await hashToken(nonce) });
  return withHeader(googleRedirect(env, state), 'Set-Cookie', SET_AUTH_COOKIE(nonce));
}

// GET /auth/extension?ext=<id>: the extension's chrome.identity.launchWebAuthFlow starts here.
async function extensionSignIn(url, env) {
  const ext = url.searchParams.get('ext');
  if (!allowedExtension(ext, extensionIds(env.EXTENSION_IDS))) return text('This extension cannot sign in to Golden Hour.', 400);
  const state = randomToken();
  await kvPutState(env, state, { kind: 'ext', ext });
  return googleRedirect(env, state);
}

// Code for Google's userinfo: {sub, email, name, emailVerified}. Throws when Google fails.
async function googleAccount(env, code) {
  const tokenRes = await fetch(GOOGLE_TOKEN, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code,
      client_id: env.GOOGLE_CLIENT_ID,
      client_secret: env.GOOGLE_CLIENT_SECRET,
      redirect_uri: `${publicOrigin(env)}/callback`,
      grant_type: 'authorization_code',
    }),
  });
  if (!tokenRes.ok) throw new Error(`Google token exchange answered ${tokenRes.status}`);
  const { access_token: accessToken } = await tokenRes.json();
  if (!accessToken) throw new Error('Google sent no access token');
  const infoRes = await fetch(GOOGLE_USERINFO, { headers: { Authorization: `Bearer ${accessToken}` } });
  if (!infoRes.ok) throw new Error(`Google userinfo answered ${infoRes.status}`);
  const info = await infoRes.json();
  // The provider refuses a userId with ":" in it, and sub keys our sessions too.
  if (typeof info.sub !== 'string' || !info.sub || info.sub.includes(':')) throw new Error('Google sent no account ID');
  return {
    sub: info.sub,
    email: typeof info.email === 'string' ? info.email : '',
    name: typeof info.name === 'string' ? info.name : '',
    emailVerified: info.email_verified === true || info.email_verified === 'true',
  };
}

// GET /callback: Google sends the user back here.
async function callback(request, url, env) {
  const rec = await takeState(env, url.searchParams.get('state'));
  if (rec?.kind === 'mcp') return withHeader(await mcpCallback(request, url, env, rec), 'Set-Cookie', CLEAR_AUTH_COOKIE);
  if (rec?.kind === 'ext') return extCallback(url, env, rec);
  return text(EXPIRED, 400);
}

async function mcpCallback(request, url, env, rec) {
  // Hashes are compared, so the comparison leaks nothing about the nonce.
  const nonce = cookie(request, AUTH_COOKIE);
  if (!rec.cookieHash || !nonce || (await hashToken(nonce)) !== rec.cookieHash) return text(EXPIRED, 400);
  const out = await googleSignIn(url, env);
  if (out.declined) return redirect(clientErrorRedirect(rec.req, 'access_denied'));
  if (out.response) return out.response;
  const { account } = out;
  let done;
  try {
    done = await env.OAUTH_PROVIDER.completeAuthorization({
      request: rec.req,
      userId: account.sub,
      metadata: { label: rec.clientName },
      scope: ['dashboard'],   // the only scope there is, whatever the client asked for
      props: { sub: account.sub, email: account.email, clientName: rec.clientName },
    });
  } catch (e) {
    return providerError(e);
  }
  return redirect(done.redirectTo);
}

async function extCallback(url, env, rec) {
  if (!allowedExtension(rec.ext, extensionIds(env.EXTENSION_IDS))) return text(EXPIRED, 400);
  const out = await googleSignIn(url, env);
  if (out.declined) return redirect(extensionRedirect(rec.ext, { error: 'access_denied' }));
  if (out.response) return out.response;
  const { account } = out;
  const token = await mintSession(env, account);
  return redirect(extensionRedirect(rec.ext, { token, email: account.email, sub: account.sub, name: account.name }));
}

// The Google half of /callback: {account} after setAccount, {declined} when the user declined or
// Google sent an error, or {response} to answer with.
async function googleSignIn(url, env) {
  const code = url.searchParams.get('code');
  if (url.searchParams.get('error') || !code) return { declined: true };
  let google;
  try {
    google = await googleAccount(env, code);
  } catch (e) {
    console.error('Google sign-in failed:', e.message);
    return { response: text('Google sign-in did not finish. Try again.', 502) };
  }
  if (!google.emailVerified) return { response: text('Golden Hour needs a Google account with a verified email address.', 403) };
  const account = { sub: google.sub, email: google.email, name: google.name };
  await env.USER_DASH.getByName(userDashName(account)).setAccount(account);
  return { account };
}

// GET /sync: the extension's WebSocket, handed to the user's Durable Object.
async function sync(request, env) {
  if (!originAllowed(request, env)) return text('Forbidden', 403);
  const { ok, token } = parseSyncProtocols(request.headers.get('Sec-WebSocket-Protocol'));
  const session = ok ? await readSession(env, token) : null;
  if (!session) return text('Sign in again', 401);
  if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') return text('Expected a WebSocket upgrade', 426);
  // The DO keeps the session's hash with the socket, so signing out can close it.
  const headers = new Headers(request.headers);
  headers.set(SESSION_HEADER, session.hash);
  return env.USER_DASH.getByName(userDashName(session.record)).fetch(new Request(request, { headers }));
}

// ------------------------------------------------------------ extension endpoints, behind CORS

function corsHeaders(request, env) {
  const origin = request.headers.get('Origin');
  if (!extensionFromOrigin(origin, extensionIds(env.EXTENSION_IDS))) return {};
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Headers': 'Authorization, Content-Type',
    'Access-Control-Allow-Methods': 'GET, POST, DELETE',
    'Access-Control-Max-Age': '600',
  };
}

async function corsRoute(request, env, path) {
  const cors = corsHeaders(request, env);
  if (request.method === 'OPTIONS') {
    const allowed = 'Access-Control-Allow-Origin' in cors;
    return new Response(null, { status: allowed ? 204 : 403, headers: { ...cors, Vary: 'Origin' } });
  }
  const res = await extensionRoute(request, env, path);
  const out = new Response(res.body, res);
  for (const [k, v] of Object.entries(cors)) out.headers.set(k, v);
  out.headers.append('Vary', 'Origin');
  return out;
}

async function extensionRoute(request, env, path) {
  const method = request.method;
  const wanted = { '/auth/session': 'GET', '/auth/signout': 'POST', '/account': 'DELETE' }[path];
  if (method !== wanted) return json({ error: 'Method not allowed' }, 405, { Allow: `${wanted}, OPTIONS` });
  if (path === '/account' && !originAllowed(request, env)) return json({ error: 'Forbidden' }, 403);

  const session = await readSession(env, bearerToken(request.headers.get('Authorization')));
  if (!session) return json({ error: 'Not signed in' }, 401);
  const { hash, record } = session;

  if (path === '/auth/session') return json({ email: record.email, sub: record.sub });
  if (path === '/auth/signout') {
    await endSession(env, record.sub, hash);
    return new Response(null, { status: 204 });
  }
  await deleteAccount(env, record.sub, hash);
  return new Response(null, { status: 204 });
}

// Deletes one extension session and closes its open tabs' sync: 4001 for a sign-out, 4002 when the
// account is being deleted, so those tabs forget the account too.
async function endSession(env, sub, hash, code = 4001) {
  await env.OAUTH_KV.delete(SESS + hash);
  await env.OAUTH_KV.delete(`${USER_SESS}${sub}:${hash}`);
  await env.USER_DASH.getByName(userDashName({ sub })).closeSession(hash, code);
}

// Signs out every extension, disconnects every MCP client, then wipes the user's dashboard.
// The wipe comes last, so a tab or an assistant still connected meanwhile can't write data back.
// The caller's own session is ended by its hash first: KV's list may not show it yet.
async function deleteAccount(env, sub, ownHash) {
  await endSession(env, sub, ownHash, 4002);
  const prefix = `${USER_SESS}${sub}:`;
  for (const key of await listKeys(env, prefix)) {
    const hash = key.slice(prefix.length);
    if (hash !== ownHash) await endSession(env, sub, hash, 4002);
  }

  const grantIds = [];
  let cursor;
  do {
    const page = await env.OAUTH_PROVIDER.listUserGrants(sub, cursor ? { cursor } : {});
    for (const g of page.items) grantIds.push(g.id);
    cursor = page.cursor;
  } while (cursor);
  for (const id of grantIds) await env.OAUTH_PROVIDER.revokeGrant(id, sub);

  await env.USER_DASH.getByName(userDashName({ sub })).deleteEverything();
}

// ------------------------------------------------------------ dev only (wrangler dev on localhost)

async function devRoute(request, env, path) {
  if (request.method !== 'POST') return notFound();
  if (path === '/__dev/session') {
    let body;
    try { body = await request.json(); } catch { return json({ error: 'Send JSON {sub, email?, name?}' }, 400); }
    const sub = body?.sub;
    if (typeof sub !== 'string' || !/^[\w-]+$/.test(sub)) return json({ error: 'sub must be letters, digits, - or _' }, 400);
    const account = { sub, email: String(body.email || ''), name: String(body.name || '') };
    await env.USER_DASH.getByName(userDashName(account)).setAccount(account);
    return json({ token: await mintSession(env, account) });
  }
  const m = /^\/__dev\/([\w-]+)\/mcp$/.exec(path);
  if (m) return handleMcp(request, env, { props: { sub: m[1], clientName: 'smoke' } });
  return notFound();
}

// ------------------------------------------------------------ /mcp (behind the provider's token check)

export async function handleMcp(request, env, ctx) {
  if (request.method !== 'POST') return json({ error: 'Method not allowed' }, 405, { Allow: 'POST' });
  let body;
  try {
    body = JSON.parse(await request.text());
  } catch {
    return json({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }, 400);
  }
  const out = await env.USER_DASH.getByName(userDashName(ctx.props)).mcp(body, {
    sessionId: request.headers.get('mcp-session-id') || '',
    clientName: ctx.props.clientName || '',
  });
  return json(out.json, out.json == null ? 202 : out.status, { 'Mcp-Session-Id': out.sessionId });
}
