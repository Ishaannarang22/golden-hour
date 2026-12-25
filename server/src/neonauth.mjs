// Neon Auth (managed Better Auth), called from this server only. The browser never talks to it directly, so no
// third-party cookies are needed: its session cookies are kept on our own origin and sent on by us. Only the few
// calls below exist, so this is not a proxy.
// Neon Auth is also the OAuth server for agents; verifyAccessToken checks the tokens it gives them.
import { createRemoteJWKSet, customFetch, errors, jwtVerify } from 'jose';
import { HttpError, log } from './util.mjs';

const PREFIX = '__Secure-neon-auth.';
const VERIFIER = 'neon_auth_session_verifier';   // added to our return address after Google

const ours = (request) => (request.headers.get('cookie') || '').split(';').map((c) => c.trim()).filter((c) => c.startsWith(PREFIX));
export const hasWebCookie = (request) => ours(request).some((c) => c.startsWith(`${PREFIX}session_token=`));

// Neon's cookies, kept on this origin: same names and lifetimes, never readable by scripts or sent from other sites' forms.
function keep(setCookies) {
  return setCookies.flatMap((line) => {
    const [pair, ...attrs] = line.split(';').map((s) => s.trim());
    if (!/^__Secure-neon-auth\.[\w.]+=[^\s;,]*$/.test(pair)) return [];
    const life = attrs.filter((a) => /^(max-age=-?\d+|expires=[\w ,:-]+)$/i.test(a));
    return [[pair, 'Path=/', 'Secure', 'HttpOnly', 'SameSite=Lax', ...life].join('; ')];
  });
}

export function createNeonAuth({ authUrl, origin, mcpUrl, fetch }) {
  const ready = () => { if (!authUrl) throw new HttpError(503, 'Sign-in is not set up on this server yet.', 'unavailable'); };
  const jwks = authUrl && createRemoteJWKSet(new URL(`${authUrl}/.well-known/jwks.json`), { [customFetch]: fetch, timeoutDuration: 5000 });

  async function call(path, { request, body, query } = {}) {
    ready();
    const url = new URL(`${authUrl}/${path}`);
    for (const [k, v] of Object.entries(query || {})) url.searchParams.set(k, v);
    let res;
    try {
      res = await fetch(url, {
        method: body ? 'POST' : 'GET',
        headers: {
          Origin: origin,
          Accept: 'application/json',
          ...(body ? { 'Content-Type': 'application/json' } : {}),
          ...(ours(request).length ? { Cookie: ours(request).join('; ') } : {}),
          'User-Agent': (request.headers.get('user-agent') || 'Golden Hour').slice(0, 300),
        },
        body: body && JSON.stringify(body),
        redirect: 'manual',
        signal: AbortSignal.timeout(8000),
      });
    } catch (e) {
      log('neon-auth', e);
      throw new HttpError(503, 'Sign-in is not answering right now. Try again in a moment.', 'unavailable');
    }
    const data = await res.json().catch(() => null);
    if (res.status >= 500) log('neon-auth', `${path} answered ${res.status}`);
    return { ok: res.ok, status: res.status, code: String(data?.code || data?.error || ''), data, cookies: keep(res.headers.getSetCookie()) };
  }

  // {id, email, name} for a verified address, or null.
  const person = (user) => (user?.id && user.email && user.emailVerified ? { id: String(user.id), email: String(user.email), name: String(user.name || '') } : null);
  const next = (out, message) => {
    if (out.ok && typeof out.data?.url === 'string') return { url: out.data.url, cookies: out.cookies };
    if (out.status === 401) throw new HttpError(401, 'Sign in again to continue.');
    throw new HttpError(400, message);
  };
  const EXPIRED = 'This request has expired. Go back to your agent and connect again.';

  return {
    async session(request, { verifier } = {}) {
      if (!ours(request).length) return { user: null, cookies: [] };
      const out = await call('get-session', { request, query: verifier ? { [VERIFIER]: verifier } : {} });
      if (out.status >= 500) throw new HttpError(503, 'Sign-in is not answering right now. Try again in a moment.', 'unavailable');
      return { user: out.ok ? person(out.data?.user) : null, cookies: out.cookies };
    },
    verifierIn: (url) => url.searchParams.get(VERIFIER) || '',
    async sendCode(request, email) {
      const out = await call('email-otp/send-verification-otp', { request, body: { email, type: 'sign-in' } });
      if (out.status === 429) throw new HttpError(429, 'Too many codes were asked for. Wait a few minutes and try again.');
      if (!out.ok) throw new HttpError(400, 'That code could not be sent. Check the address and try again.');
    },
    async signInWithCode(request, email, otp) {
      const out = await call('sign-in/email-otp', { request, body: { email, otp } });
      if (!out.ok) {
        throw /TOO_MANY/i.test(out.code) || out.status === 429 ? new HttpError(429, 'Too many tries. Ask for a new code.')
          : new HttpError(400, /EXPIRED/i.test(out.code) ? 'That code has expired. Ask for a new one.' : 'That code is not right. Check the newest email from us.');
      }
      const user = person({ emailVerified: true, ...out.data?.user });
      if (!user) throw new HttpError(403, 'Golden Hour needs a verified email address.');
      return { user, cookies: out.cookies };
    },
    async googleUrl(request, callbackURL) {
      const out = await call('sign-in/social', { request, body: { provider: 'google', callbackURL, errorCallbackURL: callbackURL, disableRedirect: true } });
      const { url, cookies } = next(out, 'Google sign-in is not available right now. Use an email code instead.');
      return { url, cookies };
    },
    signOut: (request) => call('sign-out', { request, body: {} }),
    // The two steps of an agent's OAuth request. `query` is the signed query our page was opened with, exactly as it came.
    continueOAuth: async (request, query) => next(await call('oauth2/continue', { request, body: { selected: true, oauth_query: query } }), EXPIRED),
    consentOAuth: async (request, query, accept) => next(await call('oauth2/consent', { request, body: { accept, oauth_query: query } }), EXPIRED),
    async client(request, clientId) {
      const out = await call('oauth2/public-client', { request, query: { client_id: clientId } });
      return out.ok && out.data ? { name: String(out.data.client_name || ''), uri: String(out.data.client_uri || '') } : null;
    },
    // The OAuth server's own description, for agents that look for it on this origin.
    async metadata() {
      ready();
      const res = await fetch(`${authUrl}/.well-known/oauth-authorization-server`, { signal: AbortSignal.timeout(5000) }).catch(() => null);
      if (!res?.ok) throw new HttpError(503, 'Sign-in is not answering right now. Try again in a moment.', 'unavailable');
      return res.json();
    },
    // {userId, clientId} for a token this branch's Neon Auth signed for our /mcp, else null. All branches of a Neon
    // project share signing keys, so the issuer and audience matter as much as the signature.
    async verifyAccessToken(token) {
      ready();
      try {
        const { payload } = await jwtVerify(token, jwks, { issuer: authUrl, audience: mcpUrl, algorithms: ['EdDSA'], requiredClaims: ['sub', 'exp'], clockTolerance: 5 });
        const clientId = payload.client_id ?? payload.azp;
        return clientId ? { userId: String(payload.sub), clientId: String(clientId) } : null;
      } catch (e) {
        const bad = e instanceof errors.JOSEError && !(e instanceof errors.JWKSTimeout) && !(e instanceof errors.JWKSInvalid) && e.code !== 'ERR_JOSE_GENERIC';
        if (bad) return null;
        log('jwks', e);
        throw new HttpError(503, 'Golden Hour could not check this sign-in right now. Try again in a moment.', 'unavailable');
      }
    },
  };
}
