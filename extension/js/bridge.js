// Sync with the local bridge (bridge/server.mjs): tasks and goal stay in step with what
// ChatGPT, Claude or Friday change, and the bridge can send commands to this dashboard.
import { settings, data, replaceData, on } from './store.js';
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

const base = () => settings.bridge.url.replace(/\/$/, '');
const headers = () => ({ 'Content-Type': 'application/json', ...(settings.bridge.token ? { Authorization: `Bearer ${settings.bridge.token}` } : {}) });

async function api(method, path, body) {
  const r = await fetch(base() + path, { method, headers: headers(), body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(5000) });
  if (!r.ok && r.status !== 204) throw new Error(`${r.status}`);
  return r.status === 204 ? null : r.json();
}

function setStatus(ok) {
  connected = ok;
  setBridgeStatus(ok ? 'Connected' : settings.bridge.enabled ? 'Not running. Start it with node bridge/server.mjs' : 'Off');
}

async function onServerState(server) {
  if (dirty || data.updatedAt > server.updatedAt) {
    // Changed here while the bridge was away (or raced it): push our copy; the server keeps the newest.
    dirty = false;
    const merged = await api('PUT', '/api/state', data).catch(() => null);
    if (merged) replaceData(merged);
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

function presence() {
  if (!connected) return;
  const t = focus.timerState();
  api('POST', '/api/presence', {
    focusMode: t.active,
    timer: t.active ? { phase: t.phase, running: t.running, minutesLeft: Math.ceil(t.left / 60_000) } : null,
    sound: sound.playing() || (spotifyPlaying() ? `Spotify: ${spotifyPlaying().track || spotifyPlaying().item.name}` : null),
    photo: currentPhoto()?.title,
  }).catch(() => {});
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
    pushCalendars();
    presence();
  });
  es.addEventListener('state', (e) => onServerState(JSON.parse(e.data)));
  es.addEventListener('command', (e) => runCommand(JSON.parse(e.data)));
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
  if (!settings.bridge.enabled) return setStatus(false);
  fetch(`${base()}/api/health`, { headers: headers(), signal: AbortSignal.timeout(2000) })
    .then((r) => (r.ok ? open() : Promise.reject()))
    .catch(() => { setStatus(false); probeTimer = setTimeout(probe, 15_000); });
}

export function initBridge() {
  on('op', (op) => {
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
