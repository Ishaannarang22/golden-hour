// Settings (local to this browser) and dashboard data (tasks, focus), with a tiny event bus.
import { migrateTransit } from './transit/agencies.js';
import { NO_TRANSIT } from './transit/agent.js';
import { migratePhotos } from './photochoice.js';

const PREFIX = 'gh.';

// Units and the clock start the way this browser's language writes them.
const language = globalThis.navigator?.language || 'en-US';
const fahrenheit = ['US', 'BS', 'BZ', 'FM', 'KY', 'LR', 'MH', 'PW'].includes(new Intl.Locale(language).maximize().region);
const clock24 = !new Intl.DateTimeFormat(language, { hour: 'numeric' }).resolvedOptions().hour12;

export const DEFAULT_SETTINGS = {
  name: '',
  clock24,
  showSeconds: false,
  showAmPm: false,
  clockStyle: 'digital',         // 'digital' | 'percent' | 'analog'
  focusGoal: 60,                 // daily focus goal in minutes
  below: { mode: 'goal', launchpad: false, launchpadSource: 'top' },
  show: {
    links: true, focusButton: true, search: false, weather: true, focusStat: true,
    greeting: true, goal: true, quote: true, todo: true, calendar: true, sounds: true, notes: true, widgets: true,
    transit: false, agenda: false,
  },
  photos: {
    frequency: 'daily',            // 'tab' | 'hourly' | 'daily'
    where: [],                     // parts of the world (ids in photochoice.js); empty is all of them
    what: [],                      // kinds of scene, the same way
    favoritesOnly: false,
    favorites: [],
    hidden: [],
    pinned: null,
    motion: true,                  // slow drift on the photo
  },
  timer: { work: 25, short: 5, long: 15, longEvery: 4, autoBreaks: true, chime: true, focusSound: 'none', focusSpotify: null },
  spotify: { clientId: '' },
  sound: { volume: 0.5, last: 'rain', customUrl: '' },
  focusMode: {
    blockSites: false,
    blocked: ['x.com', 'twitter.com', 'instagram.com', 'reddit.com', 'youtube.com', 'facebook.com', 'tiktok.com'],
    blurBackground: false,
    mantras: true,
    stashes: [],
  },
  weather: { units: fahrenheit ? 'f' : 'c', place: null },   // place: {name, lat, lon} or null for auto
  calendar: { sources: [] },               // [{name, url, color}]
  bridge: { url: 'http://localhost:7788', token: '', enabled: false },
  agents: { allowHtml: true, hidden: [] },
  links: [
    { title: 'Gmail', url: 'https://mail.google.com' },
    { title: 'Calendar', url: 'https://calendar.google.com' },
    { title: 'GitHub', url: 'https://github.com' },
    { title: 'ChatGPT', url: 'https://chatgpt.com' },
  ],
  quotes: { favorites: [], custom: [] },
  mantras: { enabled: true, frequency: 'rarely', useBuiltin: true, useMine: true, custom: [], favorites: [] },
  appearance: { theme: 'dark', font: 'classic', labels: 'always', lowPerformance: false, contrast: 'off' },
  balance: { enabled: false, hours: '9-5', customStart: 9, customEnd: 17, days: 'weekdays', customDays: [1, 2, 3, 4, 5] },
  linksOpts: { newTab: false, stayOpen: false, bookmarksBar: false, iconsOnly: false, topSitesFolder: true, bookmarksManager: false },
  focusExtras: { showTasks: true, topTaskInCenter: false, countUp: false, showLinks: true, showCalendar: true, showWidgets: false },
  search: { engine: 'google' },
  agenda: { x: null, y: null, scale: 1, w: null, h: null },   // spot (0-1), text size, and width and height in px (null: its own size) of the calendar panel
  // agency: an id from transit/agencies.js, one of `own` (agencies the person added, with any key), or 'agent'. stop: that
  // agency's stop id. Then the spot (0-1) and size of the panel.
  transit: { agency: null, stop: null, own: [], x: null, y: null, scale: 1 },
  onboarding: { done: false, step: 0, started: false, agent: '' },   // first-run setup: the scene you're on, and how your agent connected ('app', 'key' or 'look')
  tips: { footer: { done: false, shown: 0 } },   // one-time notes: how to hide Chrome's footer
  layoutAt: 0,                   // time of the last agent layout change applied here (server clock)
};

const DEFAULT_DATA = {
  tasks: [],                       // {id, title, done, list:'today'|'inbox', createdAt, doneAt, source}
  goal: { text: '', date: '', done: false },
  top: { items: [], at: 0, source: '' },   // top three, set by an agent: items [{id, title, why, done}]
  focusLog: {},                    // { 'YYYY-MM-DD': seconds }
  focusSessions: {},               // { 'YYYY-MM-DD': completed focus sessions }
  widgets: { clocks: [], countdowns: [], metrics: [] },
  notes: [],                       // {id, text, updatedAt, source}
  cards: [],                       // placed by agents
  designs: [],                     // interfaces agents saved; html only for the ones a card uses
  spots: {},                       // where the person put a panel: card id -> { x, y, w, h, over }
  schedules: [],                   // what agents have planned, only to read and cancel
  view: null,                      // an agent's view of the whole screen: {id, title, layout, cards, keep, until, agent, startedAt}
  timeZone: '',                    // the person's time zone, as the server knows it
  wishes: { text: '', updatedAt: 0 },   // what the person wants from their screen, in their words
  routine: { owner: '', items: [], lastCheckIn: 0, staleSince: 0 },   // the routine their agent keeps
  transit: NO_TRANSIT,             // departures an agent sends for the bus panel (shape in transit/agent.js)
  updatedAt: 0,
};

const listeners = new Map();
export function on(evt, fn) {
  if (!listeners.has(evt)) listeners.set(evt, new Set());
  listeners.get(evt).add(fn);
  return () => listeners.get(evt).delete(fn);
}
export function emit(evt, payload) {
  (listeners.get(evt) || []).forEach((fn) => fn(payload));
}

function read(key, fallback) {
  try {
    const raw = localStorage.getItem(PREFIX + key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}
const backup = typeof chrome !== 'undefined' && chrome.storage?.local;
function write(key, value) {
  localStorage.setItem(PREFIX + key, JSON.stringify(value));
  backup?.set({ [PREFIX + key]: value }).catch(() => {});
}

// If this browser's page storage was cleared but the extension's backup survived, bring it back.
// Returns true when data was restored (the caller reloads).
export async function restoreFromBackup() {
  if (!backup || localStorage.getItem(`${PREFIX}settings`)) return false;
  const saved = await backup.get([`${PREFIX}settings`, `${PREFIX}data`]).catch(() => ({}));
  if (!saved[`${PREFIX}settings`]) return false;
  for (const [k, v] of Object.entries(saved)) localStorage.setItem(k, JSON.stringify(v));
  return true;
}

function merge(base, extra) {
  if (Array.isArray(base) || typeof base !== 'object' || base === null) return extra ?? base;
  const out = { ...base };
  for (const k of Object.keys(extra || {})) {
    out[k] = k in base ? merge(base[k], extra[k]) : extra[k];
  }
  return out;
}

export const settings = merge(DEFAULT_SETTINGS, read('settings', {}));
// Photos used to come from one or two states: that choice keeps working.
migratePhotos(settings.photos);
// Before other agencies existed only a CATA stop number was saved: that stop keeps working.
migrateTransit(settings.transit);
localStorage.removeItem('gh.cata');
export let data = merge(DEFAULT_DATA, read('data', {}));

export function saveSettings(patch) {
  if (patch) Object.assign(settings, merge(settings, patch));
  write('settings', settings);
  emit('settings', settings);
}

// Replace data wholesale (used when a server sends state).
export function replaceData(next, { silent = false } = {}) {
  data = merge(DEFAULT_DATA, next);
  write('data', data);
  if (!silent) emit('data', data);
}

// Local change: mutate, stamp, persist, notify. `op` describes the change for sync.js.
export function mutate(fn, op) {
  fn(data);
  data.updatedAt = Date.now();
  write('data', data);
  emit('data', data);
  if (op) emit('op', op);
}

// The page served by the bridge (http/https) connects to its own origin by default.
const DEFAULT_BRIDGE = 'http://localhost:7788';
const servedByBridge = /^https?:$/.test(location.protocol);
export function bridgeConfig() {
  const b = settings.bridge;
  const url = (servedByBridge && b.url === DEFAULT_BRIDGE ? location.origin : b.url).replace(/\/$/, '');
  return { url, token: b.token, enabled: b.enabled || (servedByBridge && !b.optedOut) };
}

export const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

export const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);

export function resetAll() {
  Object.keys(localStorage).filter((k) => k.startsWith(PREFIX)).forEach((k) => localStorage.removeItem(k));
  backup?.clear().catch(() => {});
}
