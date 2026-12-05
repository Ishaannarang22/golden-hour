// Sync with the hosted service over a WebSocket, once you sign in from Settings.
// Every local change (an op from store.mutate) is kept in a queue in localStorage until the server
// acks it, so changes made offline or before a reload still reach the cloud. The server sends the
// dashboard back as `state`, and commands from an assistant arrive as `command`.
// Signed out, or with cloud sync off, this opens no socket and makes no request.
import { settings, data, replaceData, on, emit } from './store.js';
import { runCommand, presenceSnapshot } from './remote.js';

export const ORIGIN = 'https://golden.ishaannarang.xyz';

const SESSION_KEY = 'cloudSession';          // chrome.storage.local, kept out of settings and backups
const SESSION_LOCAL_KEY = 'gh-cloud-session'; // localStorage, when chrome.storage is missing (tests)
const QUEUE_KEY = 'gh.cloudQueue';
const IMPORT_KEY = 'gh.cloudImport';          // set while an imported backup has not reached the cloud
const MODE_KEY = 'gh.cloudPendingMode';       // a merge or replace whose reply has not arrived yet
// The oldest ops are dropped past this many, so a long time offline can't fill localStorage.
const MAX_QUEUE = 2000;
const OPS_PER_MESSAGE = 100;
const FIRST_WAIT = 2000;
const MAX_WAIT = 60_000;
const FAILS_BEFORE_CHECK = 3;
// Ops the server refuses ({t:'error'}, no ack) are sent again after 10 s, doubling up to a minute.
// A rate limit is waited out. Anything else (a save over the 5 MB cap) won't pass on a retry, so
// after 3 refused resends the queue is dropped and the tab takes the server's copy.
const FIRST_RESEND = 10_000;
const MAX_RESEND = 60_000;
const RESENDS_BEFORE_DROP = 3;
const BUSY = /^Too many requests/;            // cloud/src/user-dash.mjs, the per-minute limit
const REVOKED = 4001;
const CALENDAR_DAYS = 7;
const SYNCED = ['tasks', 'goal', 'top', 'focusLog', 'focusSessions', 'widgets', 'notes'];

const chromeStore = typeof chrome !== 'undefined' && chrome.storage?.local;

let status = 'off';
let session = null;
let sessionLoaded = false;
let early = [];          // ops made before the session was read
let ws = null;
let mode = 'replay';
let resendTimer = null;
let resendWait = FIRST_RESEND;
let resends = 0;
let wait = FIRST_WAIT;
let retryTimer = null;
let failures = 0;
let skipStates = 0;      // states to pass over before the reply to a merge or an import
let confirming = false;  // the next state is that reply
let lastEvents = null;
const warned = new Set();

// ---------------------------------------------------------------- small helpers
// Each kind of problem is logged once, so a misbehaving server can't flood the console.
function warnOnce(what, detail) {
  if (warned.has(String(what))) return;
  warned.add(String(what));
  console.warn('Golden Hour cloud:', what, detail ?? '');
}

function setStatus(next) {
  if (status === next) return;
  status = next;
  emit('cloud-status', status);
}

const enabled = () => !!settings.cloud?.enabled;
const timeZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;
const live = () => ws?.readyState === WebSocket.OPEN;

function read(key, fallback) {
  try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; }
}
const readQueue = () => { const q = read(QUEUE_KEY, []); return Array.isArray(q) ? q : []; };
function writeQueue(q) {
  try {
    if (q.length) localStorage.setItem(QUEUE_KEY, JSON.stringify(q));
    else localStorage.removeItem(QUEUE_KEY);
  } catch (e) {
    warnOnce('could not save the queue', e);
  }
}
function enqueue(ops) {
  const q = readQueue().concat(ops);
  if (q.length > MAX_QUEUE) q.splice(0, q.length - MAX_QUEUE);
  writeQueue(q);
}

// The mode survives a reload until the server answers, so a first sign-in merge always finishes.
function setMode(next) {
  mode = next;
  try {
    if (mode === 'replay') localStorage.removeItem(MODE_KEY);
    else localStorage.setItem(MODE_KEY, mode);
  } catch (e) {
    warnOnce('could not save the sync mode', e);
  }
}

const importPending = () => localStorage.getItem(IMPORT_KEY) === '1';
function setImportPending(on) {
  if (on) localStorage.setItem(IMPORT_KEY, '1');
  else localStorage.removeItem(IMPORT_KEY);
}

function syncedData() {
  const out = {};
  for (const k of SYNCED) out[k] = data[k];
  return out;
}

function send(msg) {
  if (!live()) return false;
  try {
    ws.send(JSON.stringify(msg));
    return true;
  } catch (e) {
    warnOnce('could not send', e);
    return false;
  }
}

function sendOps(ops) {
  for (let i = 0; i < ops.length; i += OPS_PER_MESSAGE) send({ t: 'ops', ops: ops.slice(i, i + OPS_PER_MESSAGE) });
}

// ---------------------------------------------------------------- the session
export function cloudStatus() {
  return status;
}

export async function cloudSession() {
  try {
    if (chromeStore) return (await chromeStore.get(SESSION_KEY))[SESSION_KEY] || null;
    return read(SESSION_LOCAL_KEY, null);
  } catch {
    return null;
  }
}

// Saves the session (or clears it with null). Clearing it closes the socket; local data stays.
export async function setCloudSession(next) {
  session = next?.token ? next : null;
  sessionLoaded = true;
  try {
    if (chromeStore) {
      if (session) await chromeStore.set({ [SESSION_KEY]: session });
      else await chromeStore.remove(SESSION_KEY);
    } else if (session) {
      localStorage.setItem(SESSION_LOCAL_KEY, JSON.stringify(session));
    } else {
      localStorage.removeItem(SESSION_LOCAL_KEY);
    }
  } catch (e) {
    warnOnce('could not save the session', e);
  }
  if (!session) {
    stop();
    setMode('replay');
    setStatus(enabled() ? 'signed-out' : 'off');
  }
}

async function signOut() {
  await setCloudSession(null);
  setStatus('signed-out');
}

// ---------------------------------------------------------------- the socket
function stop() {
  clearTimeout(retryTimer);
  retryTimer = null;
  resetResend();
  const old = ws;
  ws = null;
  try { old?.close(1000); } catch { /* already closed */ }
}

async function start() {
  if (!enabled()) { stop(); return setStatus('off'); }
  if (!sessionLoaded) {
    session = await cloudSession();
    sessionLoaded = true;
    if (session?.token && enabled()) enqueue(early);
    early = [];
  }
  stop();
  if (!enabled()) return setStatus('off');
  if (!session?.token) return setStatus('signed-out');
  if (!navigator.onLine) return setStatus('offline');
  open();
}

function open() {
  setStatus('connecting');
  let sock;
  try {
    sock = new WebSocket(`${ORIGIN.replace('https', 'wss')}/sync`, ['golden-hour', `token.${session.token}`]);
  } catch (e) {
    warnOnce('could not connect', e);
    failed();
    return;
  }
  ws = sock;
  let opened = false;
  sock.onopen = () => {
    if (ws !== sock) return;
    opened = true;
    failures = 0;
    wait = FIRST_WAIT;
    setStatus('connected');
    hello();
  };
  sock.onmessage = (e) => {
    if (ws === sock) receive(e.data);
  };
  sock.onclose = (e) => {
    if (ws !== sock) return;
    ws = null;
    if (e.code === REVOKED) { signOut().catch((err) => warnOnce('unexpected error', err)); return; }
    if (!opened) failures++;
    failed();
  };
}

// The first messages on a new socket: hello, then an import still waiting, then the queue.
function hello() {
  skipStates = 0;
  confirming = false;
  resetResend();
  const msg = { t: 'hello', mode, timeZone: timeZone() };
  if (mode === 'merge') {
    // The data carries every queued change, so the queue (and any import) would count twice.
    msg.data = syncedData();
    writeQueue([]);
    setImportPending(false);
    skipStates = 1;              // the state the server sends on connect, before the merge
    confirming = true;
  }
  send(msg);
  if (mode !== 'merge' && importPending()) {
    send({ t: 'import', data: syncedData() });
    skipStates = 2;              // the state on connect and the reply to hello
    confirming = true;
  }
  sendOps(readQueue());
  sendPresence();
  sendCalendar();
}

// Try again later: 2 s, doubling up to a minute. While the browser is offline, wait for `online`.
function failed() {
  if (!enabled() || !session) return;
  setStatus('offline');
  if (!navigator.onLine) return;
  if (failures >= FAILS_BEFORE_CHECK) {
    failures = 0;
    checkSession();
  }
  clearTimeout(retryTimer);
  retryTimer = setTimeout(() => { start().catch((e) => warnOnce('unexpected error', e)); }, wait);
  wait = Math.min(wait * 2, MAX_WAIT);
}

// After a few failed connects: if the server says the session is gone, sign out.
async function checkSession() {
  const token = session?.token;
  if (!token) return;
  try {
    const r = await fetch(`${ORIGIN}/auth/session`, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(5000) });
    if (r.status === 401 && session?.token === token) await signOut();
  } catch {
    // Unreachable: keep trying.
  }
}

// ---------------------------------------------------------------- messages from the server
function receive(raw) {
  let msg;
  try { msg = JSON.parse(raw); } catch { return warnOnce('ignored a message that is not JSON'); }
  if (!msg || typeof msg !== 'object') return warnOnce('ignored a message that is not an object');
  try {
    switch (msg.t) {
      case 'state': return onState(msg.state);
      case 'ack': return onAck(msg.opIds);
      case 'command': return msg.command && typeof msg.command === 'object' ? runCommand(msg.command) : warnOnce('ignored a command that is not an object');
      case 'error': return onError(String(msg.message ?? ''));
      default: return warnOnce('ignored a message of an unknown type', msg.t);
    }
  } catch (e) {
    warnOnce('could not handle a message', e);
  }
}

// The server answers a message it can't take with {t:'error', message} and nothing else.
function onError(message) {
  warnOnce('the server sent an error', message);
  if (confirming && mode === 'merge') {
    // The merge did not happen. Keep the local data and try the merge again later.
    confirming = false;
    stop();
    failed();
  } else if (confirming && importPending()) {
    confirming = false;
    setImportPending(false);      // "Nothing to import"
  } else if (readQueue().length) {
    refused(message);
  }
}

function resetResend() {
  clearTimeout(resendTimer);
  resendTimer = null;
  resendWait = FIRST_RESEND;
  resends = 0;
}

function refused(message) {
  if (resendTimer) return;        // already waiting: the other batches of the same send
  const busy = BUSY.test(message);
  if (!busy && resends >= RESENDS_BEFORE_DROP) {
    warnOnce('the server keeps refusing changes, so they were dropped', message);
    writeQueue([]);
    resetResend();
    send({ t: 'hello', mode: 'replay', timeZone: timeZone() });   // its reply is the server's copy
    return;
  }
  if (!busy) resends++;
  resendTimer = setTimeout(() => {
    resendTimer = null;
    sendOps(readQueue());
  }, resendWait);
  resendWait = Math.min(resendWait * 2, MAX_RESEND);
}

function onState(state) {
  if (!state || typeof state !== 'object' || Array.isArray(state)) return warnOnce('ignored a state');
  if (skipStates > 0) { skipStates--; return; }
  if (confirming) {
    confirming = false;
    if (mode === 'merge') setMode('replay');   // the server has merged; the ack and state after any queued ops follow
    setImportPending(false);
  }
  // Ops still on their way: the server's ack and the state after it bring the merged result.
  if (readQueue().length || importPending()) return;
  // Keep any local-only keys the server doesn't hold.
  replaceData({ ...data, ...state });
  if (mode === 'replace') setMode('replay');
}

function onAck(opIds) {
  if (!Array.isArray(opIds) || !opIds.length) return;
  resetResend();
  const done = new Set(opIds);
  writeQueue(readQueue().filter((op) => !done.has(op.opId)));
}

// ---------------------------------------------------------------- what goes up
function sendPresence() {
  if (live()) send({ t: 'presence', ...presenceSnapshot(), timeZone: timeZone() });
}

// The next 7 days, and only the fields the server keeps (never the calendar's iCal link).
function sendCalendar() {
  if (!live() || !Array.isArray(lastEvents)) return;
  const now = Date.now();
  const until = now + CALENDAR_DAYS * 86_400_000;
  const events = lastEvents
    .filter((e) => e && e.end > now && e.start < until)
    .map((e) => ({
      title: e.title || '', start: e.start, end: e.end, allDay: !!e.allDay,
      location: e.location || '', link: e.link || '', calendar: e.calendar || '',
    }));
  send({ t: 'calendar', at: now, events });
}

function onOp(op) {
  if (!enabled()) return;
  if (!sessionLoaded) { early.push(op); return; }
  if (!session) return;
  enqueue([op]);
  sendOps([op]);
}

// An imported backup replaces the cloud copy too. It supersedes anything still queued.
function onImport() {
  if (!enabled() || !session) return;
  writeQueue([]);
  setImportPending(true);
  if (live() && send({ t: 'import', data: syncedData() })) {
    skipStates = 0;
    confirming = true;
  }
}

// ---------------------------------------------------------------- public
// Connect now. Task 11's sign-in uses 'merge' (first sign-in in this browser) or 'replace'
// (another account: the cloud copy wins). Either one is remembered until the server answers it,
// so it finishes after a reload; otherwise initCloud replays the queue.
export function connect(next = 'replay') {
  setMode(['replay', 'merge', 'replace'].includes(next) ? next : 'replay');
  if (mode === 'replace') {
    writeQueue([]);
    setImportPending(false);
  }
  restart();
}

function restart() {
  failures = 0;
  wait = FIRST_WAIT;
  start().catch((e) => warnOnce('unexpected error', e));
}

export function initCloud() {
  // Replay, unless a merge or replace started before a reload is still waiting for its reply.
  const pending = localStorage.getItem(MODE_KEY);
  mode = pending === 'merge' || pending === 'replace' ? pending : 'replay';
  on('op', (op) => { try { onOp(op); } catch (e) { warnOnce('unexpected error', e); } });
  on('local-import', () => { try { onImport(); } catch (e) { warnOnce('unexpected error', e); } });
  on('events', (events) => { lastEvents = events; sendCalendar(); });
  for (const evt of ['timer', 'sound', 'photo', 'spotify-now']) on(evt, sendPresence);
  setInterval(sendPresence, 30_000);
  let wasEnabled = enabled();
  on('settings', () => {
    if (enabled() === wasEnabled) return;
    wasEnabled = enabled();
    if (wasEnabled) restart();      // keeps a pending merge or replace
    else { stop(); setStatus('off'); }
  });
  addEventListener('online', () => {
    if (!enabled() || !session || ws) return;
    wait = FIRST_WAIT;
    start().catch((e) => warnOnce('unexpected error', e));
  });
  start().catch((e) => warnOnce('unexpected error', e));
}
