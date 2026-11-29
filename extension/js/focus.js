// Focus mode: ring timer (focus / break), "I will focus on…", focus stats, site blocker, tab stash.
import { settings, saveSettings, data, mutate, on, emit, today } from './store.js';
import { h, iconEl, toast, ensurePermission } from './ui.js';
import { setQuoteMode } from './quote.js';
import { currentGoal } from './goal.js';
import { initStats } from './stats.js';
import * as sound from './sounds.js';
import { playSpotifyItem, spotifyPlaying } from './soundsui.js';

const KEY = 'gh.timer';
const R = 46;                          // ring radius in viewBox units
const ARC = 0.78;                      // portion of the circle drawn (open at the bottom)
const CIRC = 2 * Math.PI * R;
const hasChrome = typeof chrome !== 'undefined' && !!chrome.runtime?.id;

let timerEl;
let parts = {};
let statEl;
let pillEl;

const readState = () => JSON.parse(localStorage.getItem(KEY) || 'null') || {
  active: false, phase: 'focus', running: false, endsAt: 0, remaining: minutes('focus') * 60_000, segStart: 0, count: 0, intent: '',
};
let state = readState();

function minutes(phase) {
  if (phase === 'focus') return settings.focusExtras.countUp ? 24 * 60 : settings.timer.work;
  if (phase === 'long') return settings.timer.long;
  return settings.timer.short;
}
function save() {
  localStorage.setItem(KEY, JSON.stringify(state));
  emit('timer', state);
}
const left = () => (state.running ? Math.max(0, state.endsAt - Date.now()) : state.remaining);

// ---------- focus stats ----------
function logFocus(ms) {
  if (ms < 1000) return;
  const day = today();
  mutate((d) => { d.focusLog[day] = (d.focusLog[day] || 0) + Math.round(ms / 1000); }, { type: 'focus.log', day, seconds: Math.round(ms / 1000) });
}
function closeSegment() {
  if (state.phase === 'focus' && state.running && state.segStart) logFocus(Date.now() - state.segStart);
  state.segStart = 0;
}
export function focusedToday() {
  const sec = data.focusLog[today()] || 0;
  const live = state.phase === 'focus' && state.running && state.segStart ? (Date.now() - state.segStart) / 1000 : 0;
  const m = Math.floor((sec + live) / 60);
  return m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m}m`;
}

// ---------- controls ----------
export function start() {
  if (state.running) return;
  if (state.remaining <= 0) state.remaining = minutes(state.phase) * 60_000;
  state.running = true;
  state.endsAt = Date.now() + state.remaining;
  state.segStart = Date.now();
  save();
  if (state.phase === 'focus') block(true);
}
export function pause() {
  if (!state.running) return;
  closeSegment();
  state.remaining = left();
  state.running = false;
  save();
}
export function reset() {
  closeSegment();
  state.running = false;
  state.remaining = minutes(state.phase) * 60_000;
  save();
}
export function setPhase(phase, autoStart = false) {
  closeSegment();
  state.phase = phase;
  state.running = false;
  state.remaining = minutes(phase) * 60_000;
  save();
  if (phase !== 'focus') block(false);
  if (autoStart) start();
}

export function enter({ minutes: m, intent } = {}) {
  if (m) { state.phase = 'focus'; state.remaining = m * 60_000; state.running = false; }
  if (intent != null) state.intent = intent;
  state.active = true;
  save();
  apply();
  start();
  const s = settings.timer.focusSound;
  if (s === 'spotify' && settings.timer.focusSpotify && !spotifyPlaying()) playSpotifyItem(settings.timer.focusSpotify);
  else if (s && s !== 'none' && s !== 'spotify' && !sound.playing() && !spotifyPlaying()) sound.play(s);
}
export function exit() {
  closeSegment();
  state = { ...state, active: false, running: false, phase: 'focus', remaining: minutes('focus') * 60_000 };
  save();
  block(false);
  apply();
}
export const isActive = () => state.active;

function complete() {
  const wasFocus = state.phase === 'focus';
  closeSegment();
  state.running = false;
  state.remaining = 0;
  if (wasFocus) {
    state.count += 1;
    const day = today();
    mutate((d) => { d.focusSessions = { ...d.focusSessions, [day]: (d.focusSessions?.[day] || 0) + 1 }; }, { type: 'focus.session', day });
  }
  save();
  if (settings.timer.chime) chime();
  notify(wasFocus ? 'Focus session complete. Time for a break.' : 'Break is over. Ready to focus?');
  const nextPhase = wasFocus ? (state.count % settings.timer.longEvery === 0 ? 'long' : 'short') : 'focus';
  setPhase(nextPhase, settings.timer.autoBreaks);
}

function chime() {
  try {
    const ctx = new AudioContext();
    [523.25, 659.25, 783.99].forEach((f, i) => {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      const t = ctx.currentTime + i * 0.18;
      o.frequency.value = f;
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(0.18, t + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 1.6);
      o.connect(g).connect(ctx.destination);
      o.start(t); o.stop(t + 1.7);
    });
  } catch { /* audio blocked until first interaction */ }
}

function notify(text) {
  toast(text, { timeout: 6000 });
  if ('Notification' in window && Notification.permission === 'granted' && document.hidden) new Notification('Golden Hour', { body: text });
}

// ---------- site blocker (extension only) ----------
function block(on) {
  if (!hasChrome || !settings.focusMode.blockSites) return;
  chrome.runtime.sendMessage({
    type: on ? 'block' : 'unblock',
    sites: settings.focusMode.blocked,
    until: on ? state.endsAt : 0,
  }).catch(() => {});
}

async function stashTabs() {
  if (!hasChrome) return toast('Tab stash works when Golden Hour runs as the Chrome extension.');
  if (!(await ensurePermission('tabs'))) return toast('Chrome permission is needed to stash tabs.');
  const self = await chrome.tabs.getCurrent();
  const tabs = (await chrome.tabs.query({ currentWindow: true })).filter((t) => t.id !== self?.id && !t.pinned && /^https?:/.test(t.url || ''));
  if (!tabs.length) return toast('No tabs to stash');
  const stash = { at: Date.now(), tabs: tabs.map((t) => ({ title: t.title, url: t.url })) };
  settings.focusMode.stashes.unshift(stash);
  settings.focusMode.stashes = settings.focusMode.stashes.slice(0, 10);
  saveSettings();
  await chrome.tabs.remove(tabs.map((t) => t.id));
  toast(`Stashed ${tabs.length} tab${tabs.length > 1 ? 's' : ''}. Restore them from Settings > Focus Mode.`);
}

// ---------- rendering ----------
function fmt(ms) {
  const s = Math.ceil(ms / 1000);
  const m = Math.floor(s / 60);
  return `${m}:${String(s % 60).padStart(2, '0')}`;
}

function build() {
  const visible = CIRC * ARC;
  const rot = 90 + (360 * (1 - ARC)) / 2;
  const ns = 'http://www.w3.org/2000/svg';
  const ring = document.createElementNS(ns, 'svg');
  ring.setAttribute('viewBox', '0 0 100 100');
  ring.setAttribute('class', 'ring');
  ring.innerHTML = `
    <circle class="track" cx="50" cy="50" r="${R}" stroke-dasharray="${visible} ${CIRC}" transform="rotate(${rot} 50 50)"/>
    <circle class="prog" cx="50" cy="50" r="${R}" stroke-dasharray="${visible} ${CIRC}" transform="rotate(${rot} 50 50)"/>`;
  parts.prog = ring.querySelector('.prog');
  parts.visible = visible;

  parts.tabs = h('div', { class: 'phase-tabs' },
    h('button', { 'data-phase': 'focus', onclick: () => setPhase('focus') }, 'Focus'),
    h('button', { 'data-phase': 'short', onclick: () => setPhase('short') }, 'Break'),
  );
  parts.time = h('div', { class: 'timer-time' });
  parts.intent = h('div', { class: 'timer-intent', contenteditable: 'true', spellcheck: 'false', 'data-placeholder': 'I will focus on…' });
  parts.intent.addEventListener('input', () => { state.intent = parts.intent.textContent.trim(); save(); });
  parts.intent.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); parts.intent.blur(); } });
  parts.play = h('button', { class: 'timer-play', 'aria-label': 'Start or pause', onclick: () => (state.running ? pause() : start()) });
  parts.reset = h('button', { class: 'icon-btn timer-reset', title: 'Reset', onclick: reset }, iconEl('reset'));
  timerEl.replaceChildren(ring, h('div', { class: 'timer-inner' }, parts.tabs, parts.time, parts.intent), parts.play, parts.reset);
}

function render() {
  const ms = left();
  const total = minutes(state.phase) * 60_000;
  const countUp = settings.focusExtras.countUp && state.phase === 'focus';
  const elapsed = total - ms;
  const frac = countUp ? (elapsed % 3_600_000) / 3_600_000 : Math.min(1, Math.max(0, 1 - ms / total));
  parts.time.textContent = countUp ? `${fmt(elapsed)}\u2191` : fmt(ms);
  parts.prog.style.strokeDashoffset = String(parts.visible * frac);
  parts.prog.classList.toggle('break', state.phase !== 'focus');
  parts.tabs.querySelectorAll('button').forEach((b) => b.classList.toggle('on', (b.dataset.phase === 'focus') === (state.phase === 'focus')));
  parts.play.innerHTML = '';
  parts.play.append(iconEl(state.running ? 'pause' : 'play'));
  if (document.activeElement !== parts.intent) {
    const topTask = settings.focusExtras.topTaskInCenter ? data.tasks.find((t) => t.list === 'today' && !t.done)?.title : '';
    const intent = state.intent || topTask || currentGoal()?.text || '';
    if (parts.intent.textContent !== intent) parts.intent.textContent = intent;
  }
  if (state.active) document.title = `${fmt(ms)} · ${state.phase === 'focus' ? 'Focus' : 'Break'}`;
  if (statEl) statEl.querySelector('.big').textContent = focusedToday();
}

function apply() {
  const active = state.active;
  document.body.classList.toggle('focus-mode', active);
  document.body.classList.toggle('blur-bg', active && settings.focusMode.blurBackground);
  const fx = settings.focusExtras;
  document.body.classList.toggle('focus-hide-tasks', !fx.showTasks);
  document.body.classList.toggle('focus-hide-links', !fx.showLinks);
  document.body.classList.toggle('focus-hide-calendar', !fx.showCalendar);
  document.body.classList.toggle('focus-hide-widgets', !fx.showWidgets);
  timerEl.hidden = !active;
  document.getElementById('clock').hidden = active;
  pillEl.classList.toggle('open', active);
  setQuoteMode(active && settings.focusMode.mantras ? 'mantra' : 'quote');
  if (!active) document.title = 'New Tab';
  render();
}

export function initFocus({ topLeft, topRight }) {
  timerEl = document.getElementById('timer');
  build();

  // Top-left "Focus" tile
  topLeft.append(h('button', { class: 'tile', 'data-widget': 'focusButton', title: 'Focus mode (F)', onclick: () => (state.active ? exit() : enter()) }, iconEl('focus'), 'Focus'));
  // Top-right "Focused today" stat
  statEl = h('button', { class: 'tile stat', title: 'Minutes focused today' }, h('span', { class: 'big' }, '0m'), 'Focused today');
  topRight.prepend(h('div', { class: 'anchor', 'data-widget': 'focusStat' }, statEl));
  initStats(statEl);

  // Focus-mode top bar: "Focusing ■" pill and quick tools
  pillEl = h('div', { class: 'focus-pill' },
    iconEl('focus'), h('span', {}, 'Focusing'),
    h('button', { class: 'stop', title: 'End focus (Esc)', onclick: exit }, h('span', { class: 'sq' })),
  );
  const tools = h('div', { class: 'focus-tools' },
    h('button', { class: 'tile', title: 'Stash open tabs for later', onclick: stashTabs }, iconEl('stash'), 'Stash'),
    h('button', {
      class: `tile ${settings.focusMode.blockSites ? 'pinned' : ''}`, title: 'Block distracting sites while focusing',
      onclick: async (e) => {
        const btn = e.currentTarget;
        if (!hasChrome) return toast('Site blocking works when Golden Hour runs as the Chrome extension.');
        if (!settings.focusMode.blockSites && !(await ensurePermission('declarativeNetRequest'))) return toast('Chrome permission is needed to block sites.');
        settings.focusMode.blockSites = !settings.focusMode.blockSites;
        saveSettings();
        btn.classList.toggle('pinned', settings.focusMode.blockSites);
        block(settings.focusMode.blockSites && state.running && state.phase === 'focus');
        toast(settings.focusMode.blockSites ? 'Distracting sites are blocked while you focus' : 'Site blocker off');
      },
    }, iconEl('block'), 'Block'),
  );
  topLeft.querySelector('[data-widget="focusButton"]').after(tools);
  document.getElementById('app').append(pillEl);

  // Tick
  const tick = () => {
    if (state.running && left() <= 0) {
      // Another tab may already have completed it.
      const fresh = readState();
      if (fresh.running && fresh.endsAt === state.endsAt) complete(); else state = fresh;
    }
    render();
    // Plain timers keep ticking in background tabs (animation frames pause), so sessions end on time.
    setTimeout(tick, 250);
  };
  tick();
  apply();

  // Stay in sync with other open tabs
  window.addEventListener('storage', (e) => {
    if (e.key !== KEY) return;
    state = readState();
    apply();
  });
  on('settings', () => { if (!state.running) state.remaining = state.remaining || minutes(state.phase) * 60_000; apply(); });
  on('data', render);
  document.addEventListener('keydown', (e) => {
    if (e.target.closest('input, textarea, [contenteditable="true"]') || e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key.toLowerCase() === 'f') (state.active ? exit() : enter());
    if (e.key === 'Escape' && state.active && !document.querySelector('.pop.open, .settings.open, .board.open, .ac-sheet.open')) exit();
    if (e.key === ' ' && state.active) { e.preventDefault(); state.running ? pause() : start(); }
  });
  if ('Notification' in window && Notification.permission === 'default') {
    document.addEventListener('click', () => Notification.requestPermission(), { once: true });
  }
}

export const timerState = () => ({ ...state, left: left() });
