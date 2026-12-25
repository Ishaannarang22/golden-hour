// Sync with the local bridge (bridge/server.mjs): tasks and goal stay in step with what
// ChatGPT, Claude or Friday change, and the bridge can send commands and layout changes to this dashboard.
import { settings, saveSettings, data, replaceData, on, emit, bridgeConfig, uid } from './store.js';
import { checkChanges, applyChanges, currentLayout } from './layout.js';
import { applyPatch } from './patch.js';
import { tryDesign } from './frames.js';
import { toast } from './ui.js';
import { setBridgeStatus } from './settings.js';
import * as focus from './focus.js';
import * as sound from './sounds.js';
import { next as nextPhoto, currentPhoto } from './background.js';
import { toggleBoard } from './board.js';
import { playSpotifyQuery, stopSpotify, spotifyPlaying } from './soundsui.js';

let es = null;
let probeTimer = null;
let connected = false;
let dirty = false;
let sentZone = '';   // the time zone this page last told the bridge

// Changes the wholesale push (PUT /api/state) doesn't carry: ending a view, the wishes, pausing or deleting a routine item,
// data changed in a design, a moved panel, and how designs came out.
// They wait in order in one queue, kept across reloads and tabs, go out when the stream opens, and leave it only once
// the bridge has taken them. Until then they are laid over whatever the bridge sends, so nothing flashes back.
const QUEUE_KEY = 'gh.opQueue';
const CANVAS = ['card.data', 'card.place', 'card.report', 'design.report', 'design.delete'];   // only for a bridge that knows designs
const QUEUED = ['view.end', 'wishes.set', 'routine.pause', 'routine.delete', ...CANVAS];
let designs = false;
const queued = () => { try { return JSON.parse(localStorage.getItem(QUEUE_KEY)) || []; } catch { return []; } };
const keepQueue = (list) => (list.length ? localStorage.setItem(QUEUE_KEY, JSON.stringify(list)) : localStorage.removeItem(QUEUE_KEY));
let sending = false;
let retryTimer;
function sendQueued() {
  const batch = queued();
  if (!batch.length || sending || !connected) return;
  sending = true;
  clearTimeout(retryTimer);
  api('POST', '/api/ops', { ops: batch.map((q) => q.op) }).then(() => {
    const sent = new Set(batch.map((q) => q.id));
    keepQueue(queued().filter((q) => !sent.has(q.id)));
    sending = false;
    sendQueued();   // anything added meanwhile
  }, () => {
    sending = false;
    retryTimer = setTimeout(sendQueued, 5000);   // still kept; again soon, or when the stream next opens
  });
}
// The bridge's state with what is still waiting laid over it.
function withQueued(server) {
  const out = { ...server };
  for (const { op } of queued()) {
    if (op.type === 'view.end' && out.view && (!op.viewId || op.viewId === out.view.id) && (!op.startedAt || op.startedAt === out.view.startedAt)) out.view = null;
    if (op.type === 'card.data') out.cards = out.cards.map((c) => { try { return c.id === op.cardId ? { ...c, data: applyPatch(c.data, op.patch) } : c; } catch { return c; } });
    if (op.type === 'card.place') { out.spots = { ...out.spots, [op.cardId]: op.box }; if (!op.box) delete out.spots[op.cardId]; }
    if (op.type === 'design.delete') out.designs = (out.designs || []).filter((x) => x.id !== op.id);
    if (op.type === 'wishes.set') out.wishes = { text: op.text, updatedAt: op.at };
    if (op.type === 'routine.pause' || op.type === 'routine.delete') {
      const r = out.routine || { items: [] };
      out.routine = { ...r, items: op.type === 'routine.delete' ? r.items.filter((x) => x.id !== op.id) : r.items.map((x) => (x.id === op.id ? { ...x, enabled: !!op.enabled } : x)) };
    }
  }
  return out;
}

const base = () => bridgeConfig().url;
const headers = () => ({ 'Content-Type': 'application/json', ...(settings.bridge.token ? { Authorization: `Bearer ${settings.bridge.token}` } : {}) });

// Throws an Error with the bridge's own message when it refuses.
async function api(method, path, body) {
  const r = await fetch(base() + path, { method, headers: headers(), body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(5000) })
    .catch(() => { throw new Error("The bridge isn't answering"); });
  if (!r.ok) throw new Error((await r.json().catch(() => null))?.error || `${r.status}`);
  return r.status === 204 ? null : r.json();
}

// For Settings and onboarding: the prompt that hands the screen to an agent (form tools or commands),
// and the public address a cloud agent uses, which the bridge checks before saving.
export const getAgentPrompt = async (form) => (await api('GET', `/api/agent-prompt?form=${encodeURIComponent(form)}`)).prompt;
export const setPublicUrl = async (url) => { await api('PUT', '/api/public-url', { url }); };
export const getPublicUrl = async () => (await api('GET', '/api/status')).publicUrl || '';
// Tailscale on this computer: { public, publicUrl, port, tailscale: { found, running, address, funnel } }.
export const getPublicSetup = () => api('GET', '/api/public-setup');
// Turns on Funnel and the token, then checks and saves the address. The bridge answers with its token, which this
// dashboard keeps so it stays connected once local requests need it. Throws with { step, url } when a step is left.
export async function runPublicSetup() {
  const r = await fetch(`${base()}/api/public-setup`, { method: 'POST', headers: headers(), signal: AbortSignal.timeout(45_000) })
    .catch(() => { throw new Error("The bridge isn't answering"); });
  const body = await r.json().catch(() => ({}));
  if (body.token && body.token !== settings.bridge.token) saveSettings({ bridge: { ...settings.bridge, token: body.token } });
  if (!r.ok) throw Object.assign(new Error(body.error || `${r.status}`), { step: body.step || '', url: body.url || '' });
  return body.url;
}
export const isConnected = () => connected;
// Look again right away (onboarding, when the person has just started their bridge).
export const reconnect = () => { if (!connected && !es) probe(); };

function setStatus(ok) {
  const was = connected;
  connected = ok;
  setBridgeStatus(ok ? 'Connected' : bridgeConfig().enabled ? 'Not running. Start it with node bridge/server.mjs' : 'Off');
  if (ok !== was) emit('bridge', ok);   // the connection came or went
}

// A quiet note when another agent takes over the routine while this page is open.
// Not for the first routine, and not on page load (the first state only tells us who keeps it).
let keeper = null;
function noteKeeper(owner = '') {
  if (keeper && owner && owner.toLowerCase() !== keeper.toLowerCase()) toast(`${owner} now keeps your routine`, { timeout: 6000, kind: 'ai' });
  keeper = owner;
}

async function onServerState(server) {
  designs = Array.isArray(server.designs);
  if (!designs) keepQueue(queued().filter((q) => !CANVAS.includes(q.op.type)));   // an older bridge would refuse the whole queue
  noteKeeper(server.routine?.owner);
  if (dirty || data.updatedAt > server.updatedAt) {
    // Changed here while the bridge was away (or raced it): push our copy; the server keeps the newest.
    dirty = false;
    const merged = await api('PUT', '/api/state', data).catch(() => null);
    if (merged) replaceData(withQueued(merged));
    return;
  }
  replaceData(withQueued(server));
}

function runCommand(cmd) {
  switch (cmd.type) {
    case 'focus.start':
      focus.enter({ minutes: cmd.minutes, intent: cmd.intent });
      if (cmd.sound) sound.play(cmd.sound);
      break;
    case 'focus.stop': focus.exit(); break;
    case 'sound.play': sound.play(cmd.scene); break;
    case 'sound.stop': sound.stop(); break;
    case 'photo.next': nextPhoto(); break;
    case 'board': toggleBoard(cmd.open !== false); break;
    case 'spotify.play': sound.stop(); playSpotifyQuery(cmd.query); break;
    case 'spotify.stop': stopSpotify(); break;
    case 'design.try': tryDesign(cmd); break;
    case 'notify': toast(cmd.text, { timeout: 7000, kind: 'ai' }); break;
    default: break;
  }
}

// Layout changes an agent made with customize, oldest first. Each is applied once per browser, checked again here,
// so a change the user makes afterwards in Settings sticks.
export function applyLayout(entries) {
  const fresh = entries.filter((e) => e.at > settings.layoutAt).sort((a, b) => a.at - b.at);
  if (!fresh.length) return;
  for (const e of fresh) applyChanges(settings, checkChanges(e.changes).ok);
  settings.layoutAt = fresh.at(-1).at;
  saveSettings();
  toast(`${fresh.at(-1).source || 'Your agent'} changed your dashboard`, { timeout: 5000, kind: 'ai' });
}

function presence() {
  if (!connected) return;
  const t = focus.timerState();
  // The zone only when the stream opens or it changes here, so two dashboards in different zones don't take turns.
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  api('POST', '/api/presence', {
    focusMode: t.active,
    timer: t.active ? { phase: t.phase, running: t.running, minutesLeft: Math.ceil(t.left / 60_000) } : null,
    sound: sound.playing() || (spotifyPlaying() ? `Spotify: ${spotifyPlaying().track || spotifyPlaying().item.name}` : null),
    photo: currentPhoto()?.title,
    layout: currentLayout(settings),
    timeZone: zone !== sentZone ? zone : undefined,   // routine and schedule times follow this
  }).then(() => { sentZone = zone; }, () => {});
}

function pushCalendars() {
  if (connected) api('PUT', '/api/calendar/sources', { sources: settings.calendar.sources }).catch(() => {});
}

function open() {
  if (es) return;
  const q = settings.bridge.token ? `?token=${encodeURIComponent(settings.bridge.token)}` : '';
  es = new EventSource(`${base()}/api/stream${q}`);
  es.addEventListener('open', () => {
    setStatus(true);
    sendQueued();
    pushCalendars();
    sentZone = '';   // the most recently opened dashboard sets the zone
    presence();
  });
  es.addEventListener('state', (e) => onServerState(JSON.parse(e.data)));
  es.addEventListener('command', (e) => runCommand(JSON.parse(e.data)));
  es.addEventListener('layout', (e) => applyLayout(JSON.parse(e.data)));
  es.addEventListener('error', () => {
    es.close();
    es = null;
    setStatus(false);
    probe();
  });
}

// Check quietly whether the bridge is up before opening a stream (avoids noisy reconnect loops).
function probe() {
  clearTimeout(probeTimer);
  if (!bridgeConfig().enabled) return setStatus(false);
  fetch(`${base()}/api/health`, { headers: headers(), signal: AbortSignal.timeout(2000) })
    .then((r) => (r.ok ? open() : Promise.reject()))
    .catch(() => { setStatus(false); probeTimer = setTimeout(probe, 15_000); });
}

export function initBridge() {
  on('op', (op) => {
    if (CANVAS.includes(op.type) && connected && !designs) return;
    if (QUEUED.includes(op.type)) {
      keepQueue([...queued(), { id: uid(), op: op.type === 'wishes.set' ? { ...op, at: Date.now() } : op }]);
      return sendQueued();
    }
    if (!connected) { dirty = true; return; }
    api('POST', '/api/ops', { op }).catch(() => { dirty = true; });
  });
  on('calendar-sources', pushCalendars);
  // An imported backup should win on the bridge too.
  on('local-import', () => { if (connected) api('PUT', '/api/state', data).then((s) => s && replaceData(s)).catch(() => { dirty = true; }); else dirty = true; });
  on('timer', presence);
  on('sound', presence);
  on('photo', presence);
  on('spotify-now', presence);
  setInterval(presence, 30_000);
  let presenceTimer;
  on('settings', () => { clearTimeout(presenceTimer); presenceTimer = setTimeout(presence, 1000); });   // so get_layout sees the change
  let lastUrl = settings.bridge.url + settings.bridge.token + settings.bridge.enabled;
  on('settings', () => {
    const now = settings.bridge.url + settings.bridge.token + settings.bridge.enabled;
    if (now === lastUrl) return;
    lastUrl = now;
    es?.close();
    es = null;
    probe();
  });
  probe();
}
