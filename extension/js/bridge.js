// Sync with the local bridge (bridge/server.mjs): tasks and goal stay in step with what
// ChatGPT, Claude or Friday change, and the bridge can send commands and layout changes to this dashboard.
import { settings, saveSettings, data, replaceData, on, bridgeConfig } from './store.js';
import { checkChanges, applyChanges, currentLayout } from './layout.js';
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

// "Back to my dashboard" pressed while the bridge was away. Kept across tabs and sent once when the stream opens,
// so the view doesn't come back; until then the bridge's copy of that view is not shown.
const END_KEY = 'gh.viewEnd';
const pendingEnd = () => { try { return JSON.parse(localStorage.getItem(END_KEY)); } catch { return null; } };
const ended = (view, op = pendingEnd()) => !!(op && view && (!op.viewId || op.viewId === view.id) && (!op.startedAt || op.startedAt === view.startedAt));
function sendPendingEnd() {
  const op = pendingEnd();
  if (!op) return;
  api('POST', '/api/ops', { op }).catch(() => {}).finally(() => localStorage.removeItem(END_KEY));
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
export const isConnected = () => connected;
// Look again right away (onboarding, when the person has just started their bridge).
export const reconnect = () => { if (!connected && !es) probe(); };

function setStatus(ok) {
  connected = ok;
  setBridgeStatus(ok ? 'Connected' : bridgeConfig().enabled ? 'Not running. Start it with node bridge/server.mjs' : 'Off');
}

// A quiet note when another agent takes over the routine while this page is open.
// Not for the first routine, and not on page load (the first state only tells us who keeps it).
let keeper = null;
function noteKeeper(owner = '') {
  if (keeper && owner && owner.toLowerCase() !== keeper.toLowerCase()) toast(`${owner} now keeps your routine`, { timeout: 6000, kind: 'ai' });
  keeper = owner;
}

async function onServerState(server) {
  noteKeeper(server.routine?.owner);
  if (ended(server.view)) server = { ...server, view: null };
  if (dirty || data.updatedAt > server.updatedAt) {
    // Changed here while the bridge was away (or raced it): push our copy; the server keeps the newest.
    dirty = false;
    const merged = await api('PUT', '/api/state', data).catch(() => null);
    if (merged) replaceData(ended(merged.view) ? { ...merged, view: null } : merged);
    return;
  }
  replaceData(server);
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
    sendPendingEnd();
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
  const unsent = (op) => {
    dirty = true;
    if (op.type === 'view.end') localStorage.setItem(END_KEY, JSON.stringify(op));
  };
  on('op', (op) => {
    if (!connected) return unsent(op);
    api('POST', '/api/ops', { op }).catch(() => unsent(op));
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
