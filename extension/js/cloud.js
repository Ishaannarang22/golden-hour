// Sync with the hosted service over a WebSocket, once you sign in from Settings.
// Every local change (an op from store.mutate) is kept in a queue in localStorage until the server
// acks it, so changes made offline or before a reload still reach the cloud. The server sends the
// dashboard back as `state`, and commands from an assistant arrive as `command`.
// Signed out, or with cloud sync off, this opens no socket and makes no request.
//
// Every tab shares the queue, so each op carries the Google account (`sub`) it was made under, and
// a socket only sends the ops of the account it was opened for. Every tab also follows the saved
// session: when another tab signs out or in, this one closes its socket and starts again with it.
//
// The protocol is in cloud/src/sync.mjs. Errors come as {t:'error', code, re}, where `re` is the
// type of the message refused; this file acts on `code` and `re`, never on the message text.
import { settings, data, replaceData, on, emit } from './store.js';
import { runCommand, presenceSnapshot } from './remote.js';

export const ORIGIN = 'https://golden.ishaannarang.xyz';

const SESSION_KEY = 'cloudSession';          // chrome.storage.local, kept out of settings and backups
const SESSION_LOCAL_KEY = 'gh-cloud-session'; // localStorage, when chrome.storage is missing (tests)
const QUEUE_KEY = 'gh.cloudQueue';
// A merge (first sign-in), replace (another account) or import (a restored backup) that the server
// has not answered yet. It survives a reload, and states from the server wait until it is answered.
const MODE_KEY = 'gh.cloudPendingMode';
const PENDING_MODES = ['merge', 'replace', 'import'];
// Past this many queued ops (or when localStorage is full) the queue is let go and the next
// connect merges the local data instead: it already holds every change.
const MAX_QUEUE = 2000;
// The server remembers the last 500 op ids (core/dashboard.mjs). With no more than that unacked,
// a replay after a dropped connection never applies an op twice.
const MAX_IN_FLIGHT = 500;
const OPS_PER_MESSAGE = 100;
const FIRST_WAIT = 2000;
const MAX_WAIT = 60_000;
const FAILS_BEFORE_CHECK = 3;
// Refused ops or imports go again after 10 s, doubling up to a minute, for as long as it takes.
// Only over_cap (the 5 MB limit) gives up: after 3 refused resends the queued ops are dropped
// and the tab shows the server's copy.
const FIRST_RESEND = 10_000;
const MAX_RESEND = 60_000;
const OVER_CAP_RESENDS = 3;
const REVOKED = 4001;
const CALENDAR_DAYS = 7;
const SYNCED = ['tasks', 'goal', 'top', 'focusLog', 'focusSessions', 'widgets', 'notes'];

const chromeStore = typeof chrome !== 'undefined' && chrome.storage?.local;

let status = 'off';
let session = null;
let sessionLoaded = false;
let early = [];          // ops made before the session was read
let ws = null;
let wsSession = null;    // the session the socket was opened with
let mode = 'replay';
let wait = FIRST_WAIT;
let retryTimer = null;
let failures = 0;
let skipStates = 0;      // states to pass over before the reply to a merge or an import
let confirming = false;  // the next state is that reply
const inFlight = new Set();   // ids of ops sent on this socket and not acked yet
let resendTimer = null;
let resendWait = FIRST_RESEND;
let overCapRefusals = 0;
let lastEvents = null;
const warned = new Set();

// ---------------------------------------------------------------- small helpers
// Each kind of problem is logged once, so a misbehaving server can't flood the console.
function warnOnce(what, detail) {
  if (warned.has(String(what))) return;
  warned.add(String(what));
  console.warn('Golden Hour cloud:', what, detail ?? '');
}

// Nothing here may throw into the page, or into the other listeners of the same event.
const safe = (fn) => (...args) => {
  try {
    const r = fn(...args);
    if (r && typeof r.catch === 'function') r.catch((e) => warnOnce('unexpected error', e));
  } catch (e) {
    warnOnce('unexpected error', e);
  }
};

function setStatus(next) {
  if (status === next) return;
  status = next;
  emit('cloud-status', status);
}

const enabled = () => !!settings.cloud?.enabled;
const timeZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;
const live = () => ws?.readyState === WebSocket.OPEN;
const isRecord = (v) => v != null && typeof v === 'object' && !Array.isArray(v);

function read(key, fallback) {
  try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; }
}
const readQueue = () => { const q = read(QUEUE_KEY, []); return Array.isArray(q) ? q : []; };
// The queued ops of one account, in order.
const queueFor = (sub) => readQueue().filter((op) => sub && op.sub === sub);
function writeQueue(q) {
  try {
    if (q.length) localStorage.setItem(QUEUE_KEY, JSON.stringify(q));
    else localStorage.removeItem(QUEUE_KEY);
    return true;
  } catch (e) {
    warnOnce('could not save the queue', e);
    return false;
  }
}

function setMode(next) {
  mode = next;
  try {
    if (PENDING_MODES.includes(mode)) localStorage.setItem(MODE_KEY, mode);
    else localStorage.removeItem(MODE_KEY);
  } catch (e) {
    warnOnce('could not save the sync mode', e);
  }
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

// ---------------------------------------------------------------- the queue
// Ops where only the newest counts (see applyClientOp in core/dashboard.mjs). Queuing one removes
// any older op with the same key, so typing in a note offline keeps one update, not hundreds.
// task.order lists only the tasks of one view (Today or Inbox) and moves them to the front, keeping
// the rest in place, so only a later order of the same set of tasks replaces it.
// Only ops of the same account replace each other.
function supersedes(op) {
  const key = (() => {
    switch (op?.type) {
      case 'note.update': return `note:${op.id}`;
      case 'widgets.set': return `widgets:${op.kind}`;
      case 'task.order': return Array.isArray(op.ids) ? `order:${[...op.ids].sort().join()}` : null;
      case 'goal.set': case 'goal.clear': return 'goal';
      case 'top.done': return `top:${op.id}`;
      default: return null;
    }
  })();
  return key && `${op.sub}|${key}`;
}

function enqueue(op) {
  const key = supersedes(op);
  const q = key ? readQueue().filter((o) => supersedes(o) !== key) : readQueue();
  q.push(op);
  if (q.length > MAX_QUEUE || !writeQueue(q)) overflow();
}

// Too many changes to keep one by one, or no room to store them. The local data holds every one,
// so let the queue go and merge the data into the cloud on a fresh connect.
function overflow() {
  warnOnce('too many changes to replay one by one, so they will be merged');
  writeQueue([]);
  inFlight.clear();
  // An import already sends the whole data, and a replace takes the new account's copy: merging
  // the previous account's data into it is what a replace must never do.
  if (mode !== 'import' && mode !== 'replace') setMode('merge');
  if (ws) restart();
}

// Sends queued ops that aren't on their way yet, keeping at most MAX_IN_FLIGHT unacked. Only the
// ops of the account the socket was opened for: never another account's.
function pump() {
  if (!live() || resendTimer) return;
  const room = MAX_IN_FLIGHT - inFlight.size;
  if (room <= 0) return;
  const next = queueFor(wsSession?.sub).filter((op) => !inFlight.has(op.opId)).slice(0, room);
  for (let i = 0; i < next.length; i += OPS_PER_MESSAGE) {
    const batch = next.slice(i, i + OPS_PER_MESSAGE);
    if (!send({ t: 'ops', ops: batch })) return;
    for (const op of batch) inFlight.add(op.opId);
  }
}

function resetResend() {
  clearTimeout(resendTimer);
  resendTimer = null;
  resendWait = FIRST_RESEND;
  overCapRefusals = 0;
}

// After a refusal: send the import and the unacked ops again, later.
function scheduleResend() {
  if (resendTimer) return;
  inFlight.clear();
  resendTimer = setTimeout(safe(() => {
    resendTimer = null;
    if (!live()) return;                      // the next hello sends everything
    if (mode === 'import' && !confirming) sendImport();
    pump();
  }), resendWait);
  resendWait = Math.min(resendWait * 2, MAX_RESEND);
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

// Saves the session (or clears it with null). Clearing it closes the socket and lets go of the queue
// and any pending merge; local data stays. The queue then can't be replayed into the wrong account,
// and the next sign-in merges the local data, so changes made meanwhile still reach the cloud.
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
    writeQueue([]);
    setMode('replay');
    setStatus(enabled() ? 'signed-out' : 'off');
  }
}

// The server ended the session this socket was opened with (4001, or a 401 on /auth/session).
// Clear it only if it is still the saved one: another tab may have signed in since, and this tab
// must never sign that session out. Otherwise follow the saved session.
async function sessionEnded(token) {
  const saved = await cloudSession();
  if (saved?.token && saved.token !== token) return followSession(saved);
  if (session?.token && session.token !== token) return;   // this tab already moved on
  await setCloudSession(null);
  setStatus('signed-out');
}

// The saved session changed (another tab signed in or out, or this one did): close the socket and
// start again with the new session, or stay stopped without one.
function followSession(next) {
  const token = next?.token || null;
  if (sessionLoaded && token === (session?.token || null)) return;
  session = token ? next : null;
  sessionLoaded = true;
  // A sign-in elsewhere may have left a merge or a replace for every tab to finish.
  const pending = localStorage.getItem(MODE_KEY);
  mode = PENDING_MODES.includes(pending) ? pending : 'replay';
  if (session) return restart();
  stop();
  setStatus(enabled() ? 'signed-out' : 'off');
}

function watchSession() {
  if (chromeStore && chrome.storage.onChanged) {
    chrome.storage.onChanged.addListener(safe((changes, area) => {
      if (area === 'local' && SESSION_KEY in changes) followSession(changes[SESSION_KEY].newValue);
    }));
  } else {
    addEventListener('storage', safe((e) => {
      if (e.key !== SESSION_LOCAL_KEY && e.key !== null) return;   // null: storage was cleared
      followSession(read(SESSION_LOCAL_KEY, null));
    }));
  }
}

// ---------------------------------------------------------------- the socket
function stop() {
  clearTimeout(retryTimer);
  retryTimer = null;
  resetResend();
  inFlight.clear();
  const old = ws;
  ws = null;
  try { old?.close(1000); } catch { /* already closed */ }
}

async function start() {
  if (!enabled()) { stop(); return setStatus('off'); }
  if (!sessionLoaded) {
    session = await cloudSession();
    sessionLoaded = true;
    if (session?.sub && enabled()) early.forEach((op) => enqueue({ ...op, sub: session.sub }));
    early = [];
  }
  stop();
  if (!enabled()) return setStatus('off');
  if (!session?.token) return setStatus('signed-out');
  if (!navigator.onLine) return setStatus('offline');
  open(session);
}

function restart() {
  failures = 0;
  wait = FIRST_WAIT;
  safe(start)();
}

function open(sess) {
  setStatus('connecting');
  let sock;
  try {
    sock = new WebSocket(`${ORIGIN.replace('https', 'wss')}/sync`, ['golden-hour', `token.${sess.token}`]);
  } catch (e) {
    warnOnce('could not connect', e);
    failed();
    return;
  }
  ws = sock;
  wsSession = sess;
  let opened = false;
  sock.onopen = safe(() => {
    if (ws !== sock) return;
    opened = true;
    failures = 0;
    wait = FIRST_WAIT;
    setStatus('connected');
    hello();
  });
  sock.onmessage = safe((e) => {
    if (ws === sock) receive(e.data);
  });
  sock.onclose = safe((e) => {
    if (ws !== sock) return;
    ws = null;
    inFlight.clear();
    if (e.code === REVOKED) return sessionEnded(sess.token);
    if (!opened) failures++;
    failed();
  });
}

function sendImport() {
  if (send({ t: 'import', data: syncedData() })) confirming = true;
}

// The first messages on a new socket: hello, then a pending import, then the queue.
function hello() {
  skipStates = 0;
  confirming = false;
  inFlight.clear();
  resetResend();
  if (mode === 'merge') {
    // The data carries every queued change, so replaying the queue too would count them twice.
    writeQueue([]);
    send({ t: 'hello', mode: 'merge', timeZone: timeZone(), data: syncedData() });
    skipStates = 1;              // the state the server sends on connect, before the merge
    confirming = true;
  } else {
    send({ t: 'hello', mode: mode === 'replace' ? 'replace' : 'replay', timeZone: timeZone() });
    if (mode === 'import') {
      sendImport();
      skipStates = 2;            // the state on connect and the reply to hello
    }
  }
  pump();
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
    safe(checkSession)();
  }
  clearTimeout(retryTimer);
  retryTimer = setTimeout(safe(start), wait);
  wait = Math.min(wait * 2, MAX_WAIT);
}

// After a few failed connects: if the server says the session is gone, sign out.
async function checkSession() {
  const token = session?.token;
  if (!token) return;
  try {
    const r = await fetch(`${ORIGIN}/auth/session`, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(5000) });
    if (r.status === 401) await sessionEnded(token);
  } catch {
    // Unreachable: keep trying.
  }
}

// ---------------------------------------------------------------- messages from the server
function receive(raw) {
  let msg;
  try { msg = JSON.parse(raw); } catch { return warnOnce('ignored a message that is not JSON'); }
  if (!isRecord(msg)) return warnOnce('ignored a message that is not an object');
  switch (msg.t) {
    case 'state': return onState(msg.state);
    case 'ack': return onAck(msg.opIds);
    case 'command': return isRecord(msg.command) ? runCommand(msg.command) : warnOnce('ignored a command that is not an object');
    case 'error': return onError(msg);
    default: return warnOnce('ignored a message of an unknown type', msg.t);
  }
}

// Only an error that answers our hello, import or ops changes anything (`re` says which).
function onError({ code, re, message }) {
  warnOnce('the server refused a message', `${code}: ${message}`);
  if (re === 'hello' && mode === 'merge' && confirming) {
    // The merge did not happen. Keep the local data and try the merge again on a new socket.
    confirming = false;
    stop();
    failed();
  } else if (re === 'import' && mode === 'import') {
    confirming = false;
    if (code === 'nothing_to_import') setMode('replay');
    else scheduleResend();
  } else if (re === 'ops') {
    if (resendTimer) return;     // the other batches of the same send
    if (code === 'over_cap' && ++overCapRefusals > OVER_CAP_RESENDS) dropForServerCopy();
    else scheduleResend();
  }
}

// The cloud is full and these ops will never fit: show the server's copy instead of waiting forever.
function dropForServerCopy() {
  warnOnce('the cloud is over 5 MB, so changes it refused were dropped');
  writeQueue([]);
  resetResend();
  inFlight.clear();
  send({ t: 'hello', mode: 'replay', timeZone: timeZone() });   // its reply is the server's copy
}

function onState(state) {
  if (!isRecord(state)) return warnOnce('ignored a state that is not an object');
  if (skipStates > 0) { skipStates--; return; }
  if (confirming) {
    // The reply to a merge or import: the server has it. Any ops still queued are acked next.
    confirming = false;
    if (mode === 'merge' || mode === 'import') setMode('replay');
  }
  if (mode === 'merge' || mode === 'import') return;   // still to be answered
  if (queueFor(wsSession?.sub).length) return;   // the ack and the state after it bring the merged result
  // Keep any local-only keys the server doesn't hold.
  replaceData({ ...data, ...state });
  if (mode === 'replace') setMode('replay');
}

function onAck(opIds) {
  if (!Array.isArray(opIds) || !opIds.length) return;
  resetResend();
  const done = new Set(opIds);
  for (const id of opIds) inFlight.delete(id);
  writeQueue(readQueue().filter((op) => !done.has(op.opId)));
  pump();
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
  if (!session?.sub) return;
  enqueue({ ...op, sub: session.sub });
  pump();
}

// An imported backup replaces the cloud copy too. The local data is now the backup, so anything
// still queued is part of it; the import stays pending (across reloads) until the server takes it.
function onImport() {
  if (!enabled() || !session) return;
  writeQueue([]);
  inFlight.clear();
  setMode('import');
  skipStates = 0;
  confirming = false;
  if (live() && !resendTimer) sendImport();
}

// ---------------------------------------------------------------- public
// Connect now. Sign-in (settings.js) uses 'merge' (the same account, or the first in this browser)
// or 'replace' (another account: the cloud copy wins). Either one is remembered until the server
// answers it, so it finishes after a reload; otherwise initCloud replays the queue.
export function connect(next = 'replay') {
  setMode(['replay', 'merge', 'replace'].includes(next) ? next : 'replay');
  if (mode === 'replace') writeQueue([]);
  restart();
}

export function initCloud() {
  const pending = localStorage.getItem(MODE_KEY);
  mode = PENDING_MODES.includes(pending) ? pending : 'replay';
  on('op', safe(onOp));
  on('local-import', safe(onImport));
  on('events', safe((events) => { lastEvents = events; sendCalendar(); }));
  for (const evt of ['timer', 'sound', 'photo', 'spotify-now']) on(evt, safe(sendPresence));
  setInterval(safe(sendPresence), 30_000);
  let wasEnabled = enabled();
  watchSession();
  on('settings', safe(() => {
    if (enabled() === wasEnabled) return;
    wasEnabled = enabled();
    if (wasEnabled) restart();      // keeps a pending merge, replace or import
    else { stop(); setStatus('off'); }
  }));
  addEventListener('online', safe(() => {
    if (!enabled() || !session || ws) return;
    restart();
  }));
  restart();
}
