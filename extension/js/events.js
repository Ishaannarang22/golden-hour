// The one source of calendar events for the page. Reads the person's private iCal links, falls back to their account's
// server and then the bridge, and keeps the last good copy, so a calendar that fails to load still shows what it had.
// Everything that shows events (the tile, the calendar panel, Next events, the Today board) reads from here and
// listens for the `events` event.
//
//   events()        every event in the loaded window, in order. The shape is documented at parseICS in ics.js.
//                   `calendar` is the name of the calendar it came from, unique among settings.calendar.sources.
//   calendarState() { connected, loading, loadedAt, failed: [names], from, to }. from and to are the loaded window.
//   showRange(a, b) makes sure a stretch of time is loaded, for looking at another month.
//   refreshEvents(force), colorOf(name)
import { settings, saveSettings, on, emit, bridgeConfig } from './store.js';
import { cloud, fetchCalendar as throughAccount } from './cloud.js';
import { localDay, parseICS } from './ics.js';
import { dayDiff, dayStart } from './dayplan.js';

const CACHE = 'gh.events';
const TTL = 10 * 60_000;
const RETRY = 3 * 60_000;       // after a load where every calendar failed
export const COLORS = ['#8fc7a3', '#f3c58f', '#9cc3e6', '#e6a3b4', '#c7b0e8', '#86cfc8', '#e8a684', '#c9cd86'];

let list = [];
let loadedAt = 0;               // when the events shown were fetched
let triedAt = 0;
let failed = [];
let range = { from: 0, to: 0 };   // what is loaded
let wanted = null;                // a wider range someone asked to see
let run = 0;
let loading = null;

export const events = () => list;
export const calendarState = () => ({ connected: settings.calendar.sources.length > 0, loading: !!loading, loadedAt, failed, ...range });
export const colorOf = (name) => settings.calendar.sources.find((s) => s.name === name)?.color || COLORS[0];

// Every calendar has its own name (events carry it) and a color, the first one not taken until the person picks one.
function tidySources() {
  const { sources } = settings.calendar;
  const names = new Set();
  let changed = false;
  for (const s of sources) {
    let name = s.name || 'Calendar';
    for (let n = 2; names.has(name); n++) name = `${s.name || 'Calendar'} ${n}`;
    names.add(name);
    const color = /^#[\da-f]{6}$/i.test(s.color) ? s.color : COLORS.find((c) => !sources.some((x) => x.color === c)) || COLORS[names.size % COLORS.length];
    if (name !== s.name || color !== s.color) changed = true;
    Object.assign(s, { name, color });
  }
  if (changed) saveSettings();
}

// This month and the next, with a week to spare on each side for the month view.
function usualRange() {
  const d = new Date();
  return { from: new Date(d.getFullYear(), d.getMonth(), -6).getTime(), to: new Date(d.getFullYear(), d.getMonth() + 2, 8).getTime() };
}

async function fromBridge({ to }) {
  const b = bridgeConfig();
  if (!b.enabled) throw new Error('off');
  const r = await fetch(`${b.url}/api/calendar/events?days=${dayDiff(to, Date.now()) + 1}`, {
    headers: settings.bridge.token ? { Authorization: `Bearer ${settings.bridge.token}` } : {},
    signal: AbortSignal.timeout(12_000),
  });
  if (!r.ok) throw new Error('bridge');
  return (await r.json()).events;
}

// The text of the file behind a calendar link. How it is fetched is only known here; reading it is parseICS's job.
// Some calendars don't let a browser read them directly. For someone signed in, their account's server then reads the link.
async function fetchCalendar(url) {
  const link = url.replace(/^webcal:/, 'https:');
  const isCalendar = (text) => { if (!text.includes('BEGIN:VCALENDAR')) throw new Error('not a calendar'); return text; };   // also a sign-in page sent in place of the file
  try {
    const r = await fetch(link, { signal: AbortSignal.timeout(15_000) });
    return isCalendar(r.ok ? await r.text() : '');
  } catch (e) {
    if (!cloud.account()) throw e;
    return isCalendar(await throughAccount(link));
  }
}

// Only calendars still connected, all-day events on their own dates (the copy may come from another time zone), and
// an event that is on two calendars once.
function settle(all) {
  const names = new Set(settings.calendar.sources.map((s) => s.name));
  const seen = new Set();
  return all.filter((e) => names.has(e.calendar) && !seen.has(e.id) && seen.add(e.id))
    .map((e) => (e.day ? { ...e, start: localDay(e.day), end: localDay(e.endDay) } : e))
    .sort((a, b) => a.start - b.start || b.end - a.end);
}

async function load(want) {
  const mine = ++run;
  const sources = [...settings.calendar.sources];
  triedAt = Date.now();
  const direct = await Promise.all(sources.map((s) => fetchCalendar(s.url).then((text) => parseICS(text, { fromMs: want.from, toMs: want.to, calendar: s.name })).catch(() => null)));
  const bridge = direct.includes(null) ? await fromBridge(want).catch(() => null) : null;
  if (mine !== run) return;   // the calendars changed while this was loading
  const servedByBridge = /^https?:$/.test(location.protocol);
  const missing = [];
  const all = sources.flatMap((s, i) => {
    const viaBridge = bridge?.filter((e) => e.calendar === s.name);
    const got = direct[i] || (viaBridge && (viaBridge.length || servedByBridge) ? viaBridge : null);
    if (got) return got;
    missing.push(s.name);
    return list.filter((e) => e.calendar === s.name);
  });
  failed = missing;
  if (missing.length === sources.length) return;
  list = settle(all);
  loadedAt = Date.now();
  // The bridge only looks ahead, from yesterday on.
  range = { ...want, from: bridge ? Math.max(want.from, dayStart(Date.now(), -1)) : want.from };
  try { localStorage.setItem(CACHE, JSON.stringify({ at: loadedAt, events: list, ...range })); } catch { localStorage.removeItem(CACHE); }   // too big to keep
}

export async function refreshEvents(force = false) {
  if (!settings.calendar.sources.length) {
    run++;
    list = [];
    failed = [];
    loadedAt = 0;
    loading = null;
    localStorage.removeItem(CACHE);
    emit('events', list);
    return;
  }
  const usual = usualRange();
  const want = { from: Math.min(usual.from, wanted?.from ?? Infinity), to: Math.max(usual.to, wanted?.to ?? 0) };
  if (!force && (loading || !navigator.onLine || Date.now() - triedAt < RETRY || (Date.now() - loadedAt < TTL && range.to >= want.to))) return;
  const mine = load(want);
  loading = mine;
  emit('events', list);
  await mine;
  if (loading !== mine) return;
  loading = null;
  emit('events', list);
}

export function showRange(from, to) {
  if (from >= range.from && to <= range.to) return;
  if (wanted && from >= wanted.from && to <= wanted.to) return;   // asked before: loading, or as far as it goes
  wanted = { from: Math.min(from, wanted?.from ?? from), to: Math.max(to, wanted?.to ?? to) };
  refreshEvents(true);
}

export function initEvents() {
  tidySources();
  try {
    const saved = JSON.parse(localStorage.getItem(CACHE));
    if (saved?.events) {
      list = settle(saved.events);
      loadedAt = saved.at;
      range = { from: saved.from ?? 0, to: saved.to ?? 0 };
    }
  } catch { /* unreadable copy: load it again */ }
  refreshEvents();
  setInterval(() => { if (!document.hidden) refreshEvents(); }, 60_000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refreshEvents(); });
  addEventListener('online', () => refreshEvents(true));
  on('calendar-sources', () => { tidySources(); refreshEvents(true); });
  on('bridge', (connected) => { if (connected && failed.length) refreshEvents(true); });
  let signedIn = false;
  on('sync', () => { const was = signedIn; signedIn = !!cloud.account(); if (signedIn && !was && failed.length) refreshEvents(true); });
}
