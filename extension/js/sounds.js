// What the dashboard calls to play soundscapes. The sound itself lives in soundengine.js:
// - In the extension it runs in an offscreen document (offscreen.js), so a reload of the tab never interrupts it.
//   Every Golden Hour tab shows the same sound; it ends when the tab that last played it closes or leaves.
// - On the bridge-served page it runs in the page, and a reload picks it straight back up from sessionStorage.
// Either way sessionStorage (gh.nowPlaying) holds what this tab is playing, which a reload resumes.
import { settings, saveSettings, emit } from './store.js';
import * as engine from './soundengine.js';

export { SCENES, sceneLabel } from './soundengine.js';

const KEY = 'gh.nowPlaying';
const offscreen = typeof chrome !== 'undefined' && !!chrome.offscreen?.createDocument;
let now = { id: null, url: '', paused: false };
let held = false;               // page only: the browser holds the audio back until the person clicks or types

function show(next) {
  now = { ...now, ...next };
  if (now.id) sessionStorage.setItem(KEY, JSON.stringify(now));
  else sessionStorage.removeItem(KEY);
  emit('sound', { playing: now.id });
}

// ---------- extension: the offscreen document ----------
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

// ---------- bridge page: the page itself ----------
engine.onError((e) => emit('sound', e));

async function startHere(id, url, fade) {
  held = false;
  await engine.start(id, url, { vol: settings.sound.volume, fade });
  if (await engine.held()) {
    held = true;
    emit('sound', { playing: id });
  }
}
async function unhold() {
  held = false;
  held = await engine.held();
  emit('sound', { playing: now.id });
}
// After a reload the browser may hold audio back until the first click or key; any one brings it back.
function wake(e) {
  if (held && !e.target.closest?.('.sp-toggle')) unhold();   // the pill's own button resumes it itself
}
if (!offscreen) ['pointerdown', 'keydown'].forEach((t) => addEventListener(t, wake, true));

// ---------- the dashboard's calls ----------
export async function play(id, url, { fade = 1.6 } = {}) {
  url = id === 'custom' ? url || settings.sound.customUrl : '';
  settings.sound.last = id;
  saveSettings();
  if (offscreen) return want({ id, url, paused: false }, fade);
  show({ id, url, paused: false });
  return startHere(id, url, fade);
}

export function stop(secs = 1.2) {
  if (!now.id) return Promise.resolve();
  held = false;
  if (offscreen) return want({ id: null, url: '', paused: false }, secs);
  show({ id: null, url: '', paused: false });
  return engine.stop(secs);
}

export function setVolume(v) {
  settings.sound.volume = v;
  saveSettings();
  if (offscreen) { if (now.id) want(); } else engine.setVolume(v);
}

export const playing = () => now.id;
export const isPaused = () => now.paused || held;

// Pause keeps the soundscape loaded (and the pill in place); stop() ends it.
export function togglePause() {
  if (!now.id) return;
  if (offscreen) { want({ paused: !now.paused }); return; }
  if (held) { unhold(); return; }
  const paused = !now.paused;
  show({ paused });
  if (paused) engine.pause();
  else if (engine.state().id === now.id) engine.resume();
  else startHere(now.id, now.url, 0.6);   // restored paused after a reload: nothing was loaded yet
}

// On load: show what is already playing (extension), or pick up what this tab played before it reloaded.
export async function restoreSounds() {
  const saved = JSON.parse(sessionStorage.getItem(KEY) || 'null');
  const reload = performance.getEntriesByType('navigation')[0]?.type === 'reload';
  if (offscreen) await link(false);
  if (now.id) return;
  if (!saved?.id || !reload) { sessionStorage.removeItem(KEY); return; }
  if (saved.paused) show({ ...saved });
  else await play(saved.id, saved.url, { fade: 0.4 });
}
