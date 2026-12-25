// /connect: signing in, and handing that sign-in to the extension or to an agent.
//
// The extension opens /connect?ext=<its id>&challenge=<base64url SHA-256 of a secret it keeps>&state=<random> in
// chrome.identity.launchWebAuthFlow, and gets back a one-time code at https://<its id>.chromiumapp.org/. It trades the
// code and the secret for a session (POST /v1/auth/exchange), so no token is ever in a URL.
//
// An agent's OAuth request arrives from Neon Auth at /connect (its login page) and then /connect/consent (its consent
// page), carrying a signed query that goes back to Neon untouched.
import * as accounts from './accounts.mjs';
import { limit } from './limits.mjs';
import * as pages from './pages.mjs';
import { hasWebCookie } from './neonauth.mjs';
import { HttpError, ipOf, json, readJson, text } from './util.mjs';

const NEXT_COOKIE = '__Host-gh-next';   // where to go on after Google, for ten minutes
const cookie = (request, name) => (request.headers.get('cookie') || '').split(';').map((c) => c.trim()).find((c) => c.startsWith(`${name}=`))?.slice(name.length + 1) || '';

export const html = (body, { status = 200, cookies = [] } = {}) => withCookies(new Response(body, { status, headers: { 'Content-Type': 'text/html; charset=utf-8' } }), cookies);
export const redirect = (location, cookies = []) => withCookies(new Response(null, { status: 303, headers: { Location: location } }), cookies);
export function withCookies(res, cookies) {
  for (const c of cookies) res.headers.append('Set-Cookie', c);
  return res;
}

// Requests that act for a signed-in browser must come from our own pages.
export function sameOrigin(request, config) {
  if (request.headers.get('origin') !== config.origin) throw new HttpError(403, 'This can only be done from the Golden Hour site.');
}

function extensionRequest(params, config) {
  const ext = params.get('ext') || '';
  const challenge = params.get('challenge') || '';
  const state = params.get('state') || '';
  if (!config.extensionIds.includes(ext)) throw new HttpError(400, 'This extension cannot sign in to Golden Hour. Install Golden Hour from the Chrome Web Store.');
  if (!/^[\w-]{43}$/.test(challenge) || !/^[\w-]{8,200}$/.test(state)) throw new HttpError(400, 'This sign-in link is not complete. Start again from the extension.');
  return { ext, challenge, state };
}
const isAgentRequest = (params) => params.has('client_id') && params.has('response_type');
const flowOf = (params) => (params.has('ext') ? 'extension' : isAgentRequest(params) ? 'agent' : 'account');

// Where Neon says to go next: our consent page, or the agent's own address. Never something a browser would run.
function safeNext(url) {
  let at;
  try { at = new URL(url); } catch { throw new HttpError(502, 'Sign-in gave an address that does not work. Try again.', 'unavailable'); }
  if (/^(javascript|data|blob|file|vbscript|about|chrome|view-source):$/i.test(at.protocol)) throw new HttpError(400, 'That agent asked for an address Golden Hour will not open.');
  return at.toString();
}

export function createConnect({ db, auth, config, signedUp, agentConnected, newState }) {
  // The person signed in on this site, with their rows made if this is the first time. {user: null} when nobody is.
  async function webUser(request, options) {
    if (!hasWebCookie(request) && !options?.verifier) return { user: null, cookies: [] };
    const { user, cookies } = await auth.session(request, options);
    return { user: user ? await arrive(user) : null, cookies };
  }
  async function arrive(person) {
    const { user, created } = await accounts.ensureUser(db, person, newState);
    if (created) signedUp(user);
    return user;
  }
  async function needUser(request) {
    sameOrigin(request, config);
    const { user, cookies } = await webUser(request);
    if (!user) throw new HttpError(401, 'Sign in again to continue.');
    return { user, cookies };
  }

  return {
    webUser,

    async page(request, url) {
      const flow = flowOf(url.searchParams);
      if (flow === 'extension') extensionRequest(url.searchParams, config);
      const { user, cookies } = await webUser(request);
      if (!user) return html(pages.signInPage({ flow, error: url.searchParams.get('problem') === 'google' ? 'Google sign-in did not finish. Try again, or use an email code.' : '' }), { cookies });
      if (flow === 'extension') return html(pages.extensionPage({ email: user.email }), { cookies });
      if (flow === 'agent') return html(pages.resumePage(), { cookies });
      return redirect('/account', cookies);
    },

    async sendCode(request) {
      sameOrigin(request, config);
      const email = text((await readJson(request)).email, 320).trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new HttpError(400, 'That does not look like an email address.');
      await limit(db, 'signInIp', ipOf(request), 'Too many sign-in attempts from here. Wait a few minutes and try again.');
      await limit(db, 'signInEmail', email, 'Too many codes were sent to this address. Wait a few minutes and try again.');
      await auth.sendCode(request, email);
      return json({ ok: true });
    },

    async verify(request) {
      sameOrigin(request, config);
      const body = await readJson(request);
      const email = text(body.email, 320).trim().toLowerCase();
      const code = text(body.code, 12).replace(/\s/g, '');
      if (!email || !/^\d{4,8}$/.test(code)) throw new HttpError(400, 'Enter the code from the email.');
      await limit(db, 'signInIp', ipOf(request), 'Too many sign-in attempts from here. Wait a few minutes and try again.');
      const { user, cookies } = await auth.signInWithCode(request, email, code);
      await arrive(user);
      return withCookies(json({ ok: true }), cookies);
    },

    async google(request) {
      sameOrigin(request, config);
      await limit(db, 'signInIp', ipOf(request), 'Too many sign-in attempts from here. Wait a few minutes and try again.');
      const query = text((await readJson(request)).query, 3500);
      const { url, cookies } = await auth.googleUrl(request, `${config.origin}/connect/return`);
      return withCookies(json({ url: safeNext(url) }), [...cookies, `${NEXT_COOKIE}=${encodeURIComponent(query)}; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=600`]);
    },
    // Back from Google: finish signing in, then go on with what they were doing.
    async googleReturn(request, url) {
      let query = '';
      try { query = decodeURIComponent(cookie(request, NEXT_COOKIE)); } catch { /* start plain */ }
      const { user, cookies } = await webUser(request, { verifier: auth.verifierIn(url) });
      if (!user) query = `${query ? `${query}&` : ''}problem=google`;
      return redirect(`/connect${query ? `?${query}` : ''}`, [...cookies, `${NEXT_COOKIE}=; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=0`]);
    },

    async extension(request) {
      const { user, cookies } = await needUser(request);
      const params = new URLSearchParams(text((await readJson(request)).query, 3500));
      const { ext, challenge, state } = extensionRequest(params, config);
      const code = await accounts.createSignInCode(db, user.id, ext, challenge);
      return withCookies(json({ url: `https://${ext}.chromiumapp.org/golden-hour?${new URLSearchParams({ code, state })}` }), cookies);
    },

    async resume(request) {
      const { cookies } = await needUser(request);
      const out = await auth.continueOAuth(request, text((await readJson(request)).query, 8000));
      const next = safeNext(out.url);
      // A request with prompt=login comes back here however often someone signs in, so stop instead of going round.
      if (new URL(next).origin === config.origin && new URL(next).pathname === '/connect') throw new HttpError(400, 'This agent asks for a new sign-in each time, which does not work here. Add Golden Hour to it again.');
      return withCookies(json({ url: next }), [...cookies, ...out.cookies]);
    },

    async consentPage(request, url) {
      if (!isAgentRequest(url.searchParams)) throw new HttpError(400, 'Start from your agent: add Golden Hour as a connector there.');
      const { user, cookies } = await webUser(request);
      if (!user) return redirect(`/connect${url.search}`, cookies);
      const client = await auth.client(request, url.searchParams.get('client_id'));
      if (!client) throw new HttpError(400, 'This agent is not known here. Go back to it and connect again.');
      let back = null;
      try { back = new URL(url.searchParams.get('redirect_uri')); } catch { /* Neon refuses it later */ }
      let site = '';
      try { site = new URL(client.uri).host; } catch { /* it gave none */ }
      return html(pages.consentPage({
        email: user.email, name: client.name || 'An agent without a name', site,
        returnsTo: back?.host || back?.protocol.replace(':', '') || 'an unknown address',
        local: ['localhost', '127.0.0.1', '[::1]'].includes(back?.hostname),
      }), { cookies });
    },

    async consent(request) {
      const { user, cookies } = await needUser(request);
      const body = await readJson(request);
      const query = text(body.query, 8000);
      const clientId = new URLSearchParams(query).get('client_id');
      if (!clientId) throw new HttpError(400, 'This request is not complete. Go back to your agent and connect again.');
      if (body.accept !== true) {
        const out = await auth.consentOAuth(request, query, false);
        return withCookies(json({ url: safeNext(out.url) }), cookies);
      }
      const level = accounts.checkLevel(body.level);
      const client = await auth.client(request, clientId);
      // Neon checks the signed query first; only then is the agent let in here.
      const out = await auth.consentOAuth(request, query, true);
      const next = safeNext(out.url);
      const agent = await accounts.connectOAuthAgent(db, user.id, { clientId, name: client?.name, level });
      agentConnected(user, agent);
      return withCookies(json({ url: next }), cookies);
    },

    async signOut(request) {
      sameOrigin(request, config);
      const out = hasWebCookie(request) ? await auth.signOut(request).catch(() => ({ cookies: [] })) : { cookies: [] };
      return withCookies(json({ ok: true }), [...out.cookies, '__Secure-neon-auth.session_token=; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=0']);
    },
  };
}
