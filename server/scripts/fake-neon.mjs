// A stand-in for Neon Auth and the other outside services, for tests and local development. It answers the same calls
// with the same shapes, keeps everything in memory, and never touches the network. Never deployed.
import crypto from 'node:crypto';
import { SignJWT, exportJWK, generateKeyPair } from 'jose';

export const AUTH_URL = 'https://ep-test.neonauth.example.test/neondb/auth';

export async function fakeNeon({ mcpUrl, origin, log = () => {} }) {
  const { privateKey, publicKey } = await generateKeyPair('EdDSA', { extractable: true });
  const jwk = { ...await exportJWK(publicKey), kid: 'test', alg: 'EdDSA', use: 'sig' };
  const users = new Map();        // email -> user
  const codes = new Map();        // email -> code
  const sessions = new Map();     // cookie value -> user
  const clients = new Map([['https://chatgpt.com/oauth/golden-hour.json', { client_id: 'https://chatgpt.com/oauth/golden-hour.json', client_name: 'ChatGPT', client_uri: 'https://chatgpt.com' }]]);
  const sent = { emails: [], analytics: [], consents: [], requests: [] };
  const signature = (q) => crypto.createHash('sha256').update(`secret${q}`).digest('hex');

  const userFor = (email, name = '') => {
    if (!users.has(email)) users.set(email, { id: crypto.randomUUID(), email, name, emailVerified: true });
    return users.get(email);
  };
  const cookieFor = (user) => { const v = crypto.randomBytes(12).toString('hex'); sessions.set(v, user); return v; };
  const setCookie = (v) => `__Secure-neon-auth.session_token=${v}; Max-Age=604800; Path=/; HttpOnly; Secure; SameSite=None; Partitioned`;
  const reply = (body, status = 200, cookies = []) => { const r = Response.json(body, { status }); for (const c of cookies) r.headers.append('Set-Cookie', c); return r; };
  const signedIn = (headers) => sessions.get(/__Secure-neon-auth\.session_token=([^;]+)/.exec(headers.get('cookie') || '')?.[1]);
  // The query Neon opens our login page with.
  const oauthQuery = (extra = {}) => {
    const q = new URLSearchParams({ client_id: 'https://chatgpt.com/oauth/golden-hour.json', response_type: 'code', redirect_uri: 'https://chatgpt.com/connector/oauth/abc', scope: 'openid offline_access', resource: mcpUrl, state: 'xyz', ...extra });
    q.set('sig', signature(q.toString()));
    return q.toString();
  };
  const genuine = (query) => { const q = new URLSearchParams(query); const sig = q.get('sig'); q.delete('sig'); return sig === signature(q.toString()); };

  async function neon(path, headers, body, url) {
    if (path === '.well-known/jwks.json') return reply({ keys: [jwk] });
    if (path === '.well-known/oauth-authorization-server') return reply({ issuer: AUTH_URL, authorization_endpoint: `${AUTH_URL}/oauth2/authorize`, token_endpoint: `${AUTH_URL}/oauth2/token`, jwks_uri: `${AUTH_URL}/.well-known/jwks.json` });
    if (body && headers.get('origin') !== origin) return reply({ code: 'INVALID_ORIGIN' }, 403);
    const user = signedIn(headers);
    switch (path) {
      case 'email-otp/send-verification-otp': codes.set(body.email, String(crypto.randomInt(1e5, 1e6))); log(`Sign-in code for ${body.email}: ${codes.get(body.email)}`); return reply({ success: true });
      case 'sign-in/email-otp': {
        if (!codes.has(body.email) || codes.get(body.email) !== body.otp) return reply({ code: 'INVALID_OTP', message: 'Invalid OTP' }, 400);
        codes.delete(body.email);
        const u = userFor(body.email);
        return reply({ token: 'unused', user: u }, 200, [setCookie(cookieFor(u))]);
      }
      case 'sign-in/social': return reply({ url: `https://accounts.google.example.test/?back=${encodeURIComponent(body.callbackURL)}`, redirect: true }, 200, ['__Secure-neon-auth.session_challenge=chal; Max-Age=600; Path=/; HttpOnly; Secure; SameSite=None']);
      case 'get-session': {
        if (url.searchParams.get('neon_auth_session_verifier') === 'google-ok' && /session_challenge=chal/.test(headers.get('cookie') || '')) {
          const u = userFor('google@example.com', 'Sam Google');
          return reply({ session: {}, user: u }, 200, [setCookie(cookieFor(u))]);
        }
        return reply(user ? { session: {}, user } : null);
      }
      case 'sign-out': for (const [k, u] of sessions) if (u === user) sessions.delete(k); return reply({ success: true }, 200, ['__Secure-neon-auth.session_token=; Max-Age=0; Path=/']);
      case 'oauth2/public-client': { const c = clients.get(url.searchParams.get('client_id')); return user && c ? reply(c) : reply({ error: 'not_found' }, user ? 404 : 401); }
      case 'oauth2/continue': return !user ? reply({}, 401) : genuine(body.oauth_query) ? reply({ redirect: true, url: `${origin}/connect${/prompt=login/.test(body.oauth_query) ? '' : '/consent'}?${body.oauth_query}` }) : reply({ error: 'invalid_signature' }, 400);
      case 'oauth2/consent': {
        if (!user) return reply({}, 401);
        if (!genuine(body.oauth_query)) return reply({ error: 'invalid_signature' }, 400);
        const q = new URLSearchParams(body.oauth_query);
        sent.consents.push({ user: user.id, accept: body.accept });
        return reply({ redirect: true, url: `${q.get('redirect_uri')}?${body.accept ? 'code=c0de' : 'error=access_denied'}&state=${q.get('state')}` });
      }
      default: return reply({}, 404);
    }
  }

  async function fetch(input, init = {}) {
    const url = new URL(input);
    const headers = new Headers(init.headers);
    const body = init.body ? JSON.parse(init.body) : undefined;
    sent.requests.push(url.href);
    if (url.href.startsWith(`${AUTH_URL}/`)) return neon(url.href.slice(AUTH_URL.length + 1).split('?')[0], headers, body, url);
    if (url.host === 'api.resend.com') { sent.emails.push({ ...body, key: headers.get('idempotency-key') }); return reply({ id: 'e1' }); }
    if (url.pathname === '/batch/') { sent.analytics.push(...body.batch); return reply({ status: 1 }); }
    throw new Error(`No network in tests: ${url.host}`);
  }

  // An access token as Neon Auth makes them.
  const accessToken = (userId, { claims = {}, issuer = AUTH_URL, audience = mcpUrl, expires = '1h', key = privateKey, alg = 'EdDSA' } = {}) => new SignJWT({ client_id: 'https://chatgpt.com/oauth/golden-hour.json', scope: 'openid offline_access', ...claims })
    .setProtectedHeader({ alg, kid: 'test' }).setIssuer(issuer).setAudience(audience).setSubject(userId).setIssuedAt().setExpirationTime(expires).sign(key);

  return { fetch, sent, users, codes, sessions, clients, userFor, cookieFor, oauthQuery, accessToken };
}
