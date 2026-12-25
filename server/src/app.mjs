// The whole server as one function: a Request in, a Response out. Every route is in the table below.
import * as accounts from './accounts.mjs';
import * as core from './adapter.mjs';
import { createAgents } from './agents.mjs';
import { createCalendar } from './calendar.mjs';
import { CLIENT_EVENTS, createAnalytics } from './analytics.mjs';
import { LIMITS } from './config.mjs';
import { createConnect, html, redirect, sameOrigin, withCookies } from './connect.mjs';
import { createDaily } from './daily.mjs';
import { createDashboards } from './dashboards.mjs';
import { createMailer, welcomeEmail } from './email.mjs';
import { floodGate, limit } from './limits.mjs';
import { createStops } from './stops.mjs';
import { createNeonAuth } from './neonauth.mjs';
import * as pages from './pages.mjs';
import { bearer, HttpError, ipOf, isObject, json, log, readJson, safeEqual, text } from './util.mjs';

// The same rules as the static pages get in vercel.json.
export const PAGE_HEADERS = {
  'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' https://thumb.wikimedia.org; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
  'X-Frame-Options': 'DENY',
  'Cross-Origin-Opener-Policy': 'same-origin',
};
const HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'same-origin',   // addresses here can carry sign-in requests; other sites never see them
  'Strict-Transport-Security': 'max-age=63072000; includeSubDomains',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=()',
};

const whole = (v, what) => {
  if (v == null || v === '') return null;
  const n = Number(v);
  if (!Number.isInteger(n) || n < 0 || n > 2_147_483_647) throw new HttpError(400, `${what} must be a whole number`);
  return n;
};

export function createApp({ db, config, fetch = globalThis.fetch, later = (p) => { p.catch(() => {}); }, auth: givenAuth, mailer: givenMailer, readCalendar = createCalendar(), stops = createStops() }) {
  const auth = givenAuth || createNeonAuth({ ...config, fetch });
  const mailer = givenMailer || createMailer({ config, fetch });
  const analytics = createAnalytics({ config, fetch, later });
  const dashboards = createDashboards({ db, config, stops });
  const agents = createAgents({ db, auth, config, dashboards, analytics });
  const connect = createConnect({
    db, auth, config, newState: core.createState,
    signedUp(user) {
      analytics.track(user, 'signed_up');
      if (mailer.on) later(mailer.send({ to: user.email, ...welcomeEmail({ name: user.name, origin: config.origin }) }, `welcome-${user.analytics_id}`));
    },
    agentConnected: (user, agent) => analytics.track(user, 'agent_connected', { kind: agent.kind, level: agent.level }),
  });
  const daily = createDaily({ db, mailer, config });
  const gate = floodGate();

  const extensionOrigins = new Set(config.extensionIds.map((id) => `chrome-extension://${id}`));

  // ---------------------------------------------------------------- who is asking
  async function session(request) {
    const s = await accounts.sessionFor(db, bearer(request));
    if (!s) throw new HttpError(401, 'You are signed out. Sign in again.');
    return s;
  }
  // The account routes also work from the account page, with the site's own sign-in. Then changes must come from this site.
  async function person(request) {
    if (request.headers.has('authorization')) return { user: await session(request), cookies: [] };
    if (request.method !== 'GET') sameOrigin(request, config);
    const { user, cookies } = await connect.webUser(request);
    if (!user) throw new HttpError(401, 'You are signed out. Sign in again.');
    return { user, cookies };
  }
  const account = (work) => async (request, params) => {
    const { user, cookies } = await person(request);
    if (request.method !== 'GET') await limit(db, 'writes', user.id);
    return withCookies(await work(user, request, params), cookies);
  };
  const id = (v) => { if (!accounts.isId(v)) throw new HttpError(404, 'There is nothing with that id'); return v; };
  const found = (ok) => { if (!ok) throw new HttpError(404, 'There is nothing with that id'); return ok; };

  const inputOf = (b) => ({ ...b, rev: whole(b.rev, 'rev'), seq: whole(b.seq, 'seq') });

  // ---------------------------------------------------------------- routes
  const routes = [
    // The extension
    ['POST', '/v1/auth/exchange', async (request) => {
      await limit(db, 'exchange', ipOf(request));
      const b = await readJson(request);
      const ext = /^chrome-extension:\/\/([a-p]{32})$/.exec(request.headers.get('origin') || '')?.[1];
      if (!ext || !config.extensionIds.includes(ext)) throw new HttpError(403, 'Only the Golden Hour extension can do this.');
      const s = await accounts.exchangeCode(db, { code: text(b.code, 200), verifier: text(b.verifier, 200), extensionId: ext, label: b.label });
      return json({ token: s.token, expiresAt: s.expiresAt, account: await accounts.accountView(db, s.userId, s.id) });
    }],
    ['POST', '/v1/auth/signout', async (request) => {
      const s = await session(request);
      await accounts.endSession(db, s.id, s.session_id);
      return json({ ok: true });
    }],
    ['GET', '/v1/sync', async (request, { url }) => {
      const s = await session(request);
      const q = Object.fromEntries(url.searchParams);
      return json(await dashboards.sync(s.id, inputOf({ rev: q.rev, seq: q.seq, tab: q.tab, timeZone: q.tz })));
    }],
    ['POST', '/v1/ops', async (request) => {
      const s = await session(request);
      await limit(db, 'writes', s.id);
      return json(await dashboards.applyOps(s.id, inputOf(await readJson(request, LIMITS.body))));
    }],
    ['POST', '/v1/import', async (request) => {
      const s = await session(request);
      await limit(db, 'writes', s.id);
      return json(await dashboards.importData(s.id, await readJson(request, LIMITS.importBody)));
    }],
    // The tab keeps the links and parses the answer; nothing about them is stored or logged here.
    ['POST', '/v1/calendar', async (request) => {
      const s = await session(request);
      await limit(db, 'calendar', s.id);
      return json({ ics: await readCalendar(text((await readJson(request)).url, 2000)) });
    }],
    ['POST', '/v1/events', async (request) => {
      const b = await readJson(request);
      if (!Array.isArray(b.events) || b.events.length > 50) throw new HttpError(400, 'events must be an array of up to 50 names');
      const names = b.events.filter((n) => CLIENT_EVENTS.has(n));
      const s = bearer(request) ? await session(request) : null;
      await limit(db, 'events', s ? s.id : ipOf(request));
      const no = b.optOut === true || request.headers.get('dnt') === '1' || request.headers.get('sec-gpc') === '1' || (s && !s.analytics);
      const who = s ? s.analytics_id : accounts.isId(b.id) ? b.id : '';
      if (no || !who || !names.length) return json({ accepted: 0 });
      analytics.forward(who, names);
      return json({ accepted: names.length });
    }],

    // Agents
    ['GET', '/v1/tools', (request) => agents.list(request)],
    ['POST', '/v1/tools/:name', (request, { name }) => agents.tool(request, name)],
    ['*', '/mcp', (request) => agents.mcp(request)],
    ['GET', '/.well-known/oauth-protected-resource', () => agents.resource()],
    ['GET', '/.well-known/oauth-protected-resource/mcp', () => agents.resource()],
    ['GET', '/.well-known/oauth-authorization-server', () => agents.authServer()],

    // The account, from the extension or the account page
    ['GET', '/v1/account', account(async (user) => json({ ...await accounts.accountView(db, user.id, user.session_id), mcpUrl: config.mcpUrl, prompt: core.promptForTools() }))],
    ['PATCH', '/v1/account', account(async (user, request) => {
      await accounts.updateAccount(db, user.id, await readJson(request));
      return json(await accounts.accountView(db, user.id, user.session_id));
    })],
    ['GET', '/v1/account/export', account(async (user) => {
      await limit(db, 'export', user.id);
      return json(await accounts.exportAccount(db, user.id), 200, { 'Content-Disposition': 'attachment; filename="golden-hour.json"' });
    })],
    ['DELETE', '/v1/account', account(async (user, request) => {
      if ((await readJson(request)).confirm !== 'delete') throw new HttpError(400, 'To delete the account, send {"confirm": "delete"}');
      await accounts.deleteAccount(db, user.id);
      analytics.track(user, 'account_deleted');
      return json({ ok: true });
    })],
    ['POST', '/v1/agents', account(async (user, request) => {
      const b = await readJson(request);
      const agent = await accounts.createAgentKey(db, user.id, b);
      return json({ ...agent, prompt: agent.level === 'read' ? null : core.promptWithKey({ origin: config.origin, key: agent.key, level: agent.level }) }, 201);
    })],
    ['PATCH', '/v1/agents/:id', account(async (user, request, p) => json(found(await accounts.updateAgent(db, user.id, id(p.id), await readJson(request)))))],
    ['DELETE', '/v1/agents/:id', account(async (user, request, p) => { found(await accounts.revokeAgent(db, user.id, id(p.id))); return json({ ok: true }); })],
    ['DELETE', '/v1/sessions/:id', account(async (user, request, p) => { found(await accounts.endSession(db, user.id, id(p.id))); return json({ ok: true }); })],

    // Signing in
    ['GET', '/connect', (request, { url }) => connect.page(request, url)],
    ['GET', '/connect/consent', (request, { url }) => connect.consentPage(request, url)],
    ['GET', '/connect/return', (request, { url }) => connect.googleReturn(request, url)],
    ['POST', '/connect/code', (request) => connect.sendCode(request)],
    ['POST', '/connect/verify', (request) => connect.verify(request)],
    ['POST', '/connect/google', (request) => connect.google(request)],
    ['POST', '/connect/extension', (request) => connect.extension(request)],
    ['POST', '/connect/resume', (request) => connect.resume(request)],
    ['POST', '/connect/consent', (request) => connect.consent(request)],
    ['POST', '/connect/sign-out', (request) => connect.signOut(request)],

    // Pages
    ['GET', '/account', async (request) => {
      const { user, cookies } = await connect.webUser(request);
      return user ? html(pages.accountPage(), { cookies }) : redirect('/connect', cookies);
    }],
    ['GET', '/unsubscribe', (request, { url }) => {
      const { token, kind, what } = unsubscribeLink(url);
      return html(pages.unsubscribePage({ token, kind, what }));
    }],
    // Mail apps post here themselves (RFC 8058), so it needs no cookie or origin, only the link's own token.
    ['POST', '/unsubscribe', async (request, { url }) => {
      const { token, kind, what } = unsubscribeLink(url);
      await db.query(`update email_prefs set ${kind} = false where token = $1`, [token]);
      return html(pages.noticePage({ title: 'That is turned off', text: `You will not get the ${what} any more. You can turn it on again in your account.` }));
    }],

    ['GET', '/v1/cron/daily', async (request) => {
      if (!config.cronSecret || !safeEqual(bearer(request), config.cronSecret)) throw new HttpError(401, 'Not for you.');
      return json(await daily());
    }],
    ['GET', '/v1/health', async () => { await db.query('select 1'); return json({ ok: true }); }],
  ].map(([method, path, run]) => ({ method, run, match: new RegExp(`^${path.replace(/[.]/g, '\\.').replace(/:(\w+)/g, '(?<$1>[^/]+)')}$`) }));

  function unsubscribeLink(url) {
    const token = url.searchParams.get('t') || '';
    const kind = url.searchParams.get('k');
    const what = { morning: 'morning summary', weekly: 'weekly recap' }[kind];
    if (!what || !/^[\w-]{20,64}$/.test(token)) throw new HttpError(400, 'This link is not complete. You can turn emails off in your account.');
    return { token, kind, what };
  }

  // ---------------------------------------------------------------- the request
  async function answer(request, url) {
    const path = url.pathname.length > 1 ? url.pathname.replace(/\/$/, '') : url.pathname;
    const here = routes.flatMap((r) => { const m = r.match.exec(path); return m ? [{ ...r, params: { ...m.groups } }] : []; });
    if (!here.length) throw new HttpError(404, 'There is nothing here.');
    const route = here.find((r) => r.method === request.method || r.method === '*' || (r.method === 'GET' && request.method === 'HEAD'));
    if (!route) throw new HttpError(405, `Use ${here.map((r) => r.method).join(' or ')} here.`, undefined, { Allow: here.map((r) => r.method).join(', ') });
    gate(ipOf(request));
    return route.run(request, { ...route.params, url });
  }

  const isApi = (path) => /^\/(v1\/|mcp$|mcp\/|\.well-known\/)/.test(path);

  function failed(e, request, path) {
    const busy = ['55P03', '57014', '40P01', '53300'].includes(e?.code);   // a lock or a query took too long, or no free connection
    if (!(e instanceof HttpError)) log(path.split('/').slice(0, 3).join('/'), e);
    const err = e instanceof HttpError ? e : busy
      ? new HttpError(503, 'Golden Hour is busy. Try again in a few seconds.', 'busy', { 'Retry-After': '3' })
      : new HttpError(500, 'Something went wrong on our side. Try again in a moment.');
    if (!isApi(path) && request.method === 'GET') {
      const again = err.status === 404 ? { href: '/', label: 'Go to the front page' } : { href: '/account', label: 'Go to your account' };
      return html(pages.noticePage({ title: err.status === 404 ? 'There is nothing here' : 'That did not work', text: err.message, link: again }), { status: err.status });
    }
    return json({ error: err.message, code: err.code }, err.status, err.headers);
  }

  return async function handle(request) {
    const url = new URL(request.url);
    const origin = request.headers.get('origin');
    const fromExtension = !!origin && extensionOrigins.has(origin);
    let res;
    if (origin && isApi(url.pathname) && !url.pathname.startsWith('/.well-known/') && !fromExtension && origin !== config.origin) {
      res = json({ error: 'This address cannot be used from another website.', code: 'forbidden' }, 403);
    } else if (request.method === 'OPTIONS') {
      res = new Response(null, { status: 204, headers: fromExtension && isApi(url.pathname)
        ? { 'Access-Control-Allow-Methods': 'GET, POST, PATCH, DELETE', 'Access-Control-Allow-Headers': 'Authorization, Content-Type', 'Access-Control-Max-Age': '86400' } : {} });
    } else {
      try { res = await answer(request, url); } catch (e) { res = failed(e, request, url.pathname); }
    }
    for (const [k, v] of Object.entries(HEADERS)) res.headers.set(k, v);
    if (/^text\/html/.test(res.headers.get('content-type') || '')) for (const [k, v] of Object.entries(PAGE_HEADERS)) res.headers.set(k, v);
    if (!res.headers.has('cache-control')) res.headers.set('Cache-Control', 'no-store');
    if (fromExtension) { res.headers.set('Access-Control-Allow-Origin', origin); res.headers.append('Vary', 'Origin'); }
    return res;
  };
}
