// Golden Hour's server: signing in, keeping this browser and your account the same, and everything else asked of it.
//
// Every change made here (an op from store.mutate) waits in localStorage, one entry each, until the server has taken it,
// so nothing typed is lost to a reload, a closed tab or a lost connection. Each has an id, and the server applies an id once.
// What the server says is shown with the waiting changes laid over it.
//
// However many tabs are open, one of them talks to the server: a visible tab that holds a browser-wide lock. The others
// hear from it over a BroadcastChannel. When no tab is visible, nothing is asked.
//
// The session token lives in chrome.storage.local, away from the page's storage, backups and exports.
// createCloud(env) has no DOM or Chrome of its own, so the tests can run it against the real server code in Node.
import { REPORTS, SHRINKS, about, applyOp, replaces } from './ops.js';

export const SERVER = 'https://golden-hour-tab.vercel.app';

const SESSION = 'cloud';          // in chrome.storage.local: { token, email, name, counts }
const NOTES = 'gh.cloud';         // { user: the last account here, seq, send: 'merge' or 'replace' while a whole copy waits, sent }
const WAITING = 'gh.q.';          // one key per waiting change, so two tabs never overwrite each other's
const MAX_OPS = 200;
const MAX_BATCH = 700_000;        // characters
const RETRY_FULL = 5 * 60_000;    // how often something that didn't fit is tried again
const DAY = 86_400_000;
const COPY = ['tasks', 'notes', 'goal', 'focusLog', 'focusSessions', 'widgets', 'wishes', 'top', 'cards', 'designs', 'spots', 'schedules', 'routine', 'transit'];   // parts of data, never settings

const b64 = (bytes) => btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
const digest = (v) => { const s = JSON.stringify(v) || ''; let n = 0; for (let i = 0; i < s.length; i++) n = (Math.imul(31, n) + s.charCodeAt(i)) | 0; return `${s.length}.${n}`; };

// How long to wait after the nth failure in a row: 2 s, 4 s, 8 s and so on up to 5 minutes, spread out so browsers don't return at once.
export const backoff = (n, random = Math.random) => Math.min(300_000, 1000 * 2 ** Math.min(n, 9)) * (0.5 + random() / 2);

export function createCloud(env) {
  let host = null;                // what the dashboard gives us, see sync.js
  let session = null;
  let ready = false;              // the saved session has been read
  const tab = b64(env.randomBytes(12));
  let channel = null;

  // ---------------------------------------------------------------- what is kept in this browser
  const notes = () => { try { return { user: '', seq: null, send: '', sent: {}, ...JSON.parse(env.local.getItem(NOTES)) }; } catch { return { user: '', seq: null, send: '', sent: {} }; } };
  const note = (change) => { try { env.local.setItem(NOTES, JSON.stringify({ ...notes(), ...change })); } catch { /* storage is full */ } };
  const unsaved = new Map();      // changes that didn't fit in this browser's storage, kept while the tab is open

  function keep(item) {
    try { env.local.setItem(WAITING + item.opId, JSON.stringify(item)); } catch { unsaved.set(item.opId, item); }
  }
  function drop(opId) { env.local.removeItem(WAITING + opId); unsaved.delete(opId); }
  // Oldest first. Changes made while signed out have no account yet; the next one to sign in here gets them.
  function waiting(user = session?.email || '') {
    const all = [];
    for (const k of env.local.keys()) if (k.startsWith(WAITING)) try { all.push(JSON.parse(env.local.getItem(k))); } catch { env.local.removeItem(k); }
    return [...all, ...unsaved.values()].filter((x) => x?.op && x.user === user).sort((a, b) => a.at - b.at);
  }
  let lastAt = 0;
  const tick = () => (lastAt = Math.max(env.now(), lastAt + 1));

  // ---------------------------------------------------------------- asking the server
  // Throws an Error with words the person can read, plus status, code and retryAfter (ms) when the server answered.
  async function ask(method, path, body, { token = session?.token, timeout = 20_000 } = {}) {
    const text = body === undefined ? undefined : JSON.stringify(body);
    const r = await env.fetch(SERVER + path, {
      method, body: text, signal: AbortSignal.timeout(timeout),
      keepalive: method === 'POST' && text?.length < 50_000,   // so a last change still leaves when its tab closes
      headers: { ...(text === undefined ? {} : { 'Content-Type': 'application/json' }), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    }).catch(() => { throw Object.assign(new Error('Golden Hour can’t be reached right now. Check your connection and try again.'), { status: 0 }); });
    const answer = await r.json().catch(() => null);
    if (r.ok && answer) return answer;
    throw Object.assign(new Error(answer?.error || 'Something went wrong. Try again in a moment.'), { status: r.status, code: answer?.code || '', retryAfter: (Number(r.headers.get('retry-after')) || 0) * 1000 });
  }
  async function api(method, path, body, options) {
    const { token } = session || {};
    if (!token) throw Object.assign(new Error('Sign in first.'), { status: 401 });
    try { return await ask(method, path, body, options); } catch (e) {
      if (e.status === 401) await signedOut(token);
      throw e;
    }
  }

  // ---------------------------------------------------------------- one tab leads
  let leading = false;
  let release = null;             // gives the lock back
  let asking = null;              // aborts waiting for it
  const needed = () => !!session && !!host && (env.visible() || !!waiting().length || !!notes().send);

  function lead() {
    if (leading || asking || !needed()) return;
    const mine = asking = new AbortController();
    env.locks.request('gh-cloud', { signal: mine.signal }, () => new Promise((done) => {
      asking = null;
      if (!needed()) return done();   // another tab did it meanwhile
      leading = true;
      release = () => { leading = false; release = null; clearTimeout(timer); done(); };
      turn();
    })).catch(() => {}).finally(() => { if (asking === mine) asking = null; });
  }
  function standDown() {
    asking?.abort();
    asking = null;
    if (!busy) release?.();
  }

  // ---------------------------------------------------------------- talking to the server
  let busy = false;
  let again = false;
  let timer;
  let fails = 0;
  let rev = null;                 // the version of the dashboard this tab shows
  let online = false;             // the last request worked
  let careful = false;            // send changes one at a time, after the server refused a batch
  let full = false;
  const stuck = new Map();        // opId -> when a change last didn't fit
  let toldPresence = '';

  let due = 0;                    // when the next request is planned
  let resting = 0;                // the server asked for quiet until then
  const plan = (ms) => { clearTimeout(timer); due = env.now() + ms; timer = setTimeout(turn, ms); };
  // Ask sooner than planned, never later. After a failure only the person coming back (asked) shortens the wait.
  function soon(ms = 150, asked = false) {
    if (!leading) return lead();
    if (busy) { again = true; return; }
    const now = env.now();
    const at = Math.max(now + ms, resting, fails && !asked ? due : 0);
    if (due < now) plan(0);   // overdue, like after this computer slept
    else if (at < due) plan(at - now);
  }

  async function turn() {
    if (busy) { again = true; return; }
    clearTimeout(timer);
    busy = true;
    again = false;
    let wait;
    try {
      wait = await exchange();
      fails = 0;
    } catch (e) {
      if (e.status === undefined) throw e;   // a mistake of ours, not the server's or the network's
      wait = Math.max(backoff(++fails, env.random), e.retryAfter || 0);
      resting = env.now() + (e.retryAfter || 0);
      setOnline(false);
    } finally { busy = false; }
    if (!leading) return;
    // Out of sight there is nothing to ask for. What couldn't be sent stays here for the next tab that is seen.
    if (!session || (!env.visible() && (fails || !sendable().length))) return release?.();
    plan(again && !fails ? 0 : wait);
  }

  // What to send next. When the account is full, things being removed go first and the rest one at a time, so a change
  // that doesn't fit holds back only later changes to the same thing.
  function sendable() {
    const all = waiting();
    if (!all.length) { careful = false; stuck.clear(); setFull(false); return []; }
    if (!careful) {
      let size = 0;
      return all.slice(0, MAX_OPS).filter((x, i) => (size += JSON.stringify(x).length) < MAX_BATCH || !i);
    }
    const less = all.filter((x) => SHRINKS.has(x.op.type)).slice(0, MAX_OPS);
    if (less.length) return less;
    const held = new Set();
    for (const x of all) {
      if (env.now() - (stuck.get(x.opId) ?? -Infinity) < RETRY_FULL || held.has(about(x.op))) held.add(about(x.op));
      else return [x];
    }
    return [];
  }

  async function exchange() {
    const me = session;
    const { send, seq, sent } = notes();
    if (send) return sendCopy(send, me);
    const batch = sendable();
    const { presence, layout, calendar } = host.status();
    const news = {};
    if (!careful) {
      if (JSON.stringify(presence) !== toldPresence) news.presence = presence;
      if (digest(layout) !== sent.layout) news.layout = layout;
      if (calendar !== undefined && digest(calendar) !== sent.calendar) news.calendar = calendar;
    }
    const at = { rev, seq, tab, timeZone: host.timeZone() };
    let answer;
    try {
      answer = batch.length || Object.keys(news).length
        ? await api('POST', '/v1/ops', { ...at, ...news, ops: batch.map(({ opId, at: made, op }) => ({ opId, op, at: env.now() - made > 50 * DAY ? env.now() : made })) })
        : await api('GET', `/v1/sync?${new URLSearchParams({ ...(rev == null ? {} : { rev }), ...(seq == null ? {} : { seq }), tab, tz: at.timeZone })}`);
    } catch (e) {
      if (session !== me || ![400, 413].includes(e.status) || !(batch.length || Object.keys(news).length)) throw e;
      // Something in there was refused. Try the changes one by one, and leave out the rest for now.
      if (!batch.length) { remember({ presence, layout, calendar }); return 0; }
      if (careful && batch.length === 1) {
        if (e.status === 413) { stuck.set(batch[0].opId, env.now()); setFull(true); } else refuse(batch, e.message);
      }
      careful = true;
      return 0;
    }
    if (session !== me) return 0;
    remember(news);
    if (batch.some((x) => SHRINKS.has(x.op.type))) stuck.clear();
    take(answer);
    const no = (answer.results || []).filter((r) => r.status === 'rejected');
    if (no.length) refuse(batch.filter((x) => no.some((r) => r.opId === x.opId)), no[0].error);
    return rev == null || sendable().length ? 0 : answer.poll.visible;
  }
  function remember({ presence, layout, calendar }) {
    if (presence !== undefined) toldPresence = JSON.stringify(presence);
    if (layout !== undefined || calendar !== undefined) {
      note({ sent: { ...notes().sent, ...(layout === undefined ? {} : { layout: digest(layout) }), ...(calendar === undefined ? {} : { calendar: digest(calendar) }) } });
    }
  }
  // The server won't have these. Let them go, say so, and ask for everything again so the screen is right.
  function refuse(items, why) {
    for (const x of items) drop(x.opId);
    post({ gone: items.map((x) => x.opId) });
    rev = null;
    if (!items.every((x) => REPORTS.has(x.op.type))) host.refused(why);
  }

  // Sends everything this browser has: merged in on a first sign-in, in place of the account's when a backup was restored.
  async function sendCopy(mode, me) {
    const included = waiting();
    try {
      const answer = await api('POST', '/v1/import', { mode, data: copyOf(host.data()) }, { timeout: 60_000 });
      if (session !== me) return 0;
      note({ send: '' });
      setFull(false);
      take({ ...answer, results: included });
      return 0;
    } catch (e) {
      if (e.status === 413) setFull(true);
      throw e;
    }
  }
  const copyOf = (data) => Object.fromEntries(COPY.filter((k) => data[k] !== undefined).map((k) => [k, data[k]]));

  // An answer from the server: shown here, and passed on to the other tabs.
  function take(answer) {
    const gone = (answer.results || []).map((r) => r.opId);
    gone.forEach(drop);
    note({ seq: answer.seq });
    if (answer.changed) rev = answer.rev;
    post({ gone, rev, ...(answer.changed ? { state: answer.state, layout: answer.layout } : {}) });
    if (answer.changed) show(answer.state, answer.layout);
    setOnline(true);
    for (const { seq, ...cmd } of answer.commands) host.command(cmd);
  }
  function show(state, layout) {
    host.setData(waiting().reduce((d, x) => applyOp(d, x.op, x.at), state));
    if (layout?.length) host.layout(layout);
  }

  // ---------------------------------------------------------------- between tabs
  const post = (m) => channel?.postMessage(m);
  function heard(m) {
    if (m.item) {   // a change made in another tab
      const next = applyOp(host.data(), m.item.op, m.item.at);
      if (next !== host.data()) host.setData(next);
      if (m.item.opId && !env.local.getItem(WAITING + m.item.opId) && session) unsaved.set(m.item.opId, m.item);
      return soon();
    }
    if ('full' in m) { full = m.full; return host.changed(); }
    m.gone?.forEach((id) => unsaved.delete(id));
    if (!session) return;
    if (m.state) { rev = m.rev; show(m.state, m.layout); }
    if (!online) { online = true; host.changed(); }
    if (asking && !needed()) standDown();
  }

  function setOnline(v) { if (online !== v) { online = v; host.changed(); } }
  function setFull(v) { if (full !== v) { full = v; post({ full }); host.changed(); } }

  // ---------------------------------------------------------------- the session
  function use(next) {
    if (next?.token === session?.token) { session = next || null; return host?.changed(); }
    session = next || null;
    rev = null;
    online = full = careful = false;
    fails = resting = 0;
    toldPresence = '';
    stuck.clear();
    if (!session) standDown(); else lead();
    host?.changed();
  }
  // The server no longer knows this session: signed out from another browser, or unused for long. Everything stays here.
  async function signedOut(token) {
    if (session?.token !== token) return;
    await env.session.remove(SESSION);
    use(null);
    host.signedOut();
  }

  const profile = ({ user, analytics }) => ({ email: user.email.toLowerCase(), name: user.name || '', counts: analytics !== false });

  async function signIn() {
    const verifier = b64(env.randomBytes(32));
    const challenge = b64(new Uint8Array(await env.sha256(verifier)));
    const state = b64(env.randomBytes(16));
    const back = new URL(await env.signInWindow(`${SERVER}/connect?${new URLSearchParams({ ext: env.extensionId(), challenge, state })}`));
    const code = back.searchParams.get('code');
    if (!code || back.searchParams.get('state') !== state) throw new Error('Sign-in did not finish. Try again.');
    const { token, account } = await ask('POST', '/v1/auth/exchange', { code, verifier, label: env.label() }, { token: '' });
    const next = { token, ...profile(account) };
    const before = notes();
    // The first account here gets what this browser holds. Another account later gets only what was made while signed
    // out, or restored from a backup, since the rest is the first account's.
    note({ user: next.email, seq: null, sent: {}, send: !before.user || (before.send && before.user !== next.email) ? 'merge' : before.send });
    for (const x of waiting('')) keep({ ...x, user: next.email });
    await env.session.set({ [SESSION]: next });
    use(next);
    return account;
  }
  async function signOut() {
    const { token } = session || {};
    if (!token) return;
    if (waiting().length && online) await Promise.race([settled(), new Promise((r) => { setTimeout(r, 3000); })]);
    // Anything still unsent goes back to waiting for whoever signs in here next.
    for (const x of waiting()) keep({ ...x, user: '' });
    await env.session.remove(SESSION);
    use(null);
    await ask('POST', '/v1/auth/signout', {}, { token }).catch(() => {});
  }
  const settled = async () => { soon(0, true); while (session && waiting().length) await new Promise((r) => { setTimeout(r, 50); }); };

  return {
    // host: { data(), setData(next), command(cmd), layout(entries), status(), timeZone(), changed(), refused(why), signedOut() }
    async start(given) {
      host = given;
      channel = env.channel('gh-cloud');
      channel.onmessage = (e) => heard(e.data);
      env.session.onChange((changes) => { if (changes[SESSION]) use(changes[SESSION].newValue); });
      env.onSeen(() => { if (!session) return; if (env.visible()) soon(0, true); else if (leading && !fails && sendable().length) turn(); else standDown(); });
      ready = true;
      use((await env.session.get(SESSION).catch(() => ({})))[SESSION]);
    },
    stop() { standDown(); channel?.close(); session = null; host = null; },

    available: () => env.available(),
    ready: () => ready,
    account: () => (session ? { email: session.email, name: session.name, counts: session.counts } : null),
    connected: () => !!session && online,
    full: () => !!session && full,
    unsent: () => waiting().length + (notes().send ? 1 : 0),
    knows: () => !!notes().user,   // someone has signed in here before

    // A change made in this tab.
    push(op) {
      const item = { opId: b64(env.randomBytes(12)), at: tick(), user: session?.email || '', op };
      if (!notes().user) return post({ item: { op, at: item.at } });   // a first sign-in brings everything anyway
      for (const x of waiting()) if (replaces(op, x.op)) drop(x.opId);
      keep(item);
      post({ item });
      soon();
    },
    // A backup was restored here, and takes the place of what the account has.
    pushAll() { if (notes().user) { note({ send: 'replace' }); soon(); } },
    // What the tab is doing, its layout or the calendar may have changed.
    nudge() { if (leading) soon(1500); },
    syncNow() { soon(0, true); },

    signIn, signOut, api,
    // Adds someone's data from elsewhere to the account.
    async bring(data) { take(await api('POST', '/v1/import', { mode: 'merge', data: copyOf(data) }, { timeout: 60_000 })); },
    // Changes to the account come back to every tab through the saved session.
    async updateAccount(change) {
      const account = await api('PATCH', '/v1/account', change);
      if (session) await env.session.set({ [SESSION]: { ...session, ...profile(account) } });
      return account;
    },
    async deleteAccount() {
      const { email } = session || {};
      await api('DELETE', '/v1/account', { confirm: 'delete' });
      for (const x of [...waiting(email), ...waiting('')]) drop(x.opId);
      env.local.removeItem(NOTES);   // as if nobody had signed in: a new account gets everything here again
      await env.session.remove(SESSION);
      use(null);
    },
    async fetchCalendar(url) { return (await api('POST', '/v1/calendar', { url }, { timeout: 30_000 })).ics; },
  };
}

// ---------------------------------------------------------------- in the browser
const browser = {
  available: () => typeof chrome !== 'undefined' && !!chrome.identity?.launchWebAuthFlow && !!chrome.storage?.local,
  fetch: (url, init) => fetch(url, init),
  randomBytes: (n) => crypto.getRandomValues(new Uint8Array(n)),
  sha256: (text) => crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)),
  random: Math.random,
  now: Date.now,
  local: { getItem: (k) => localStorage.getItem(k), setItem: (k, v) => localStorage.setItem(k, v), removeItem: (k) => localStorage.removeItem(k), keys: () => Object.keys(localStorage) },
  session: {
    get: async (k) => (browser.available() ? chrome.storage.local.get(k) : {}),
    set: (v) => chrome.storage.local.set(v),
    remove: (k) => chrome.storage.local.remove(k),
    onChange(fn) { if (browser.available()) chrome.storage.onChanged.addListener((changes, area) => { if (area === 'local') fn(changes); }); },
  },
  locks: { request: (...a) => navigator.locks.request(...a) },
  channel: (name) => new BroadcastChannel(name),
  visible: () => document.visibilityState === 'visible',
  onSeen(fn) { document.addEventListener('visibilitychange', fn); addEventListener('online', fn); },
  extensionId: () => new URL(chrome.identity.getRedirectURL()).hostname.split('.')[0],
  label: () => `Chrome on ${{ macOS: 'Mac', 'Chrome OS': 'Chromebook' }[navigator.userAgentData?.platform] || navigator.userAgentData?.platform || 'a computer'}`,
  async signInWindow(url) {
    try { return await chrome.identity.launchWebAuthFlow({ url, interactive: true }); } catch (e) {
      if (/could not be loaded/i.test(e.message)) throw new Error('Golden Hour can’t be reached right now. Check your connection and try again.');
      throw Object.assign(new Error('Sign-in was closed before it finished.'), { closed: true });
    }
  },
};

export const cloud = createCloud(browser);
// The text of a calendar link that this browser may not read itself. Throws with plain words.
export const fetchCalendar = (url) => cloud.fetchCalendar(url);
