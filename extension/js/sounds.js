// What the dashboard calls to play soundscapes. The sound itself (soundengine.js) runs in an offscreen document
// (offscreen.js), so a reload of the tab never interrupts it. Every Golden Hour tab shows the same sound; it ends when
// the tab that last played it closes or leaves. sessionStorage (gh.nowPlaying) holds what this tab is playing, which a
// reload resumes.
import { settings, saveSettings, emit } from './store.js';

export { SCENES, sceneLabel } from './soundengine.js';

const KEY = 'gh.nowPlaying';
let now = { id: null, url: '', paused: false };

function show(next) {
  now = { ...now, ...next };
  if (now.id) sessionStorage.setItem(KEY, JSON.stringify(now));
  else sessionStorage.removeItem(KEY);
  emit('sound', { playing: now.id });
}

// ---------- the offscreen document ----------
let port = null;
let linking = null;
let sent = 0;

const hasDoc = async () => (await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'] })).length > 0;

// Connects to the offscreen document (making it first if asked) and resolves with its first word on what plays.
function link(create) {
  if (port) return Promise.resolve();
  return (linking ||= (async () => {
    if (!(await hasDoc())) {
      if (!create) return;
      try {
        await chrome.offscreen.createDocument({ url: 'offscreen.html', reasons: ['AUDIO_PLAYBACK'], justification: 'Plays the soundscapes you start, so they keep going when the tab reloads' });
      } catch (e) {
        if (!(await hasDoc())) throw e;   // another tab made it first
      }
    }
    const p = chrome.runtime.connect({ name: 'sounds' });
    await new Promise((resolve) => {
      p.onMessage.addListener((m) => {
        if (m?.type === 'error') emit('sound', { error: m.error });
        // Skip word sent before the hub had our latest wish, so the pill never flickers back.
        else if (m?.type === 'state' && m.seq >= sent && (m.id !== now.id || m.url !== now.url || m.paused !== now.paused)) {
          show({ id: m.id, url: m.url, paused: m.paused });
        }
        resolve();
      });
      p.onDisconnect.addListener(() => { void chrome.runtime.lastError; port = null; resolve(); });
    });
    port = p;
  })().finally(() => { linking = null; }));
}

// Sends what this tab wants playing. If the document went away (Chrome closes it after 30 s of silence), it is made again.
async function want(next, fade) {
  if (next) show(next);
  const seq = ++sent;
  await link(!!now.id);
  port?.postMessage({ type: 'set', seq, ...now, volume: settings.sound.volume, fade });
}

// ---------- the dashboard's calls ----------
export async function play(id, url, { fade = 1.6 } = {}) {
  url = id === 'custom' ? url || settings.sound.customUrl : '';
  settings.sound.last = id;
  saveSettings();
  return want({ id, url, paused: false }, fade);
}

export function stop(secs = 1.2) {
  if (!now.id) return Promise.resolve();
  return want({ id: null, url: '', paused: false }, secs);
}

export function setVolume(v) {
  settings.sound.volume = v;
  saveSettings();
  if (now.id) want();
}

export const playing = () => now.id;
export const isPaused = () => now.paused;

// Pause keeps the soundscape loaded (and the pill in place); stop() ends it.
export function togglePause() {
  if (now.id) want({ paused: !now.paused });
}

// On load: show what is already playing, or pick up what this tab played before it reloaded.
export async function restoreSounds() {
  const saved = JSON.parse(sessionStorage.getItem(KEY) || 'null');
  const reload = performance.getEntriesByType('navigation')[0]?.type === 'reload';
  await link(false);
  if (now.id) return;
  if (!saved?.id || !reload) { sessionStorage.removeItem(KEY); return; }
  if (saved.paused) show({ ...saved });
  else await play(saved.id, saved.url, { fade: 0.4 });
}
