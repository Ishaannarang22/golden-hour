// Calendar (top right): next event chip + "Upcoming events" popover, from private iCal links.
import { settings, saveSettings, on, emit, bridgeConfig } from './store.js';
import { parseICS } from './ics.js';
import { h, iconEl, setOpen, dismissible, toast, toggleOpen } from './ui.js';

const CACHE = 'gh.events';
const TTL = 10 * 60_000;
let root;
let pop;
let events = [];
let loadedAt = 0;               // when the events shown were fetched

async function fromBridge() {
  const b = bridgeConfig();
  if (!b.enabled) throw new Error('off');
  const r = await fetch(`${b.url}/api/calendar/events?days=7`, {
    headers: settings.bridge.token ? { Authorization: `Bearer ${settings.bridge.token}` } : {},
    signal: AbortSignal.timeout(4000),
  });
  if (!r.ok) throw new Error('bridge');
  return (await r.json()).events;
}

async function direct() {
  const all = await Promise.all(settings.calendar.sources.map(async (s) => {
    const r = await fetch(s.url.replace(/^webcal:/, 'https:'));
    if (!r.ok) throw new Error(s.name);
    return parseICS(await r.text(), { calendar: s.name });
  }));
  return all.flat().sort((a, b) => a.start - b.start);
}

export async function refreshEvents(force = false) {
  const cached = JSON.parse(localStorage.getItem(CACHE) || 'null');
  if (cached && (!navigator.onLine || (!force && Date.now() - cached.at < TTL))) {
    events = cached.events;
    loadedAt = cached.at;
  } else if (settings.calendar.sources.length) {
    try {
      events = await direct().catch(fromBridge);
      loadedAt = Date.now();
      localStorage.setItem(CACHE, JSON.stringify({ at: loadedAt, events }));
    } catch {
      if (cached) { events = cached.events; loadedAt = cached.at; }
      if (navigator.onLine) toast('Could not load your calendar. Check the iCal link in Settings > Calendar.');
    }
  } else {
    events = [];
  }
  render();
  emit('events', events);
}

export const timeFmt = (ms) => new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', hour12: !settings.clock24 });
export function dayLabel(ms) {
  const d = new Date(ms);
  const t = new Date();
  const diff = Math.round((new Date(d.toDateString()) - new Date(t.toDateString())) / 86_400_000);
  if (diff === 0) return 'Today';
  if (diff === 1) return 'Tomorrow';
  return d.toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' });
}
export function relative(ms) {
  const m = Math.round((ms - Date.now()) / 60_000);
  if (m <= 0) return 'now';
  if (m < 60) return `in ${m} min`;
  const hrs = Math.floor(m / 60);
  return hrs < 24 ? `in ${hrs}h ${m % 60 ? `${m % 60}m` : ''}`.trim() : dayLabel(ms);
}

function nextEvent() {
  const now = Date.now();
  return events.find((e) => !e.allDay && e.end > now);
}

export function connectView() {
  const name = h('input', { class: 'field', placeholder: 'Name (e.g. Work)' });
  const url = h('input', { class: 'field', placeholder: 'Secret iCal address (.ics)' });
  return h('div', { class: 'cal-connect' },
    h('p', { class: 'muted' }, 'Connect a calendar to see your next events.'),
    h('details', {},
      h('summary', {}, 'Google Calendar'),
      h('p', { class: 'muted small' }, 'Open Google Calendar settings, pick your calendar, then copy "Secret address in iCal format".')),
    h('details', {},
      h('summary', {}, 'Outlook Calendar'),
      h('p', { class: 'muted small' }, 'Outlook settings > Calendar > Shared calendars > Publish a calendar, then copy the ICS link.')),
    h('form', {
      class: 'stack',
      onsubmit: (e) => {
        e.preventDefault();
        if (!url.value.trim()) return;
        settings.calendar.sources.push({ name: name.value.trim() || 'Calendar', url: url.value.trim() });
        saveSettings();
        emit('calendar-sources', settings.calendar.sources);
      },
    }, name, url, h('button', { class: 'btn primary', type: 'submit' }, 'Connect')),
  );
}

function listView() {
  const now = Date.now();
  const upcoming = events.filter((e) => e.end > now).slice(0, 12);
  if (!upcoming.length) return h('p', { class: 'muted' }, 'Nothing on your calendar for the next week.');
  const groups = [];
  for (const e of upcoming) {
    const label = dayLabel(e.start);
    if (groups.at(-1)?.label !== label) groups.push({ label, items: [] });
    groups.at(-1).items.push(e);
  }
  return h('div', { class: 'cal-list' }, ...groups.map((g) => h('div', { class: 'cal-group' },
    h('div', { class: 'cal-day' }, g.label),
    ...g.items.map((e) => h('div', { class: `cal-item ${e.start <= now ? 'now' : ''}` },
      h('span', { class: 'cal-time' }, e.allDay ? 'All day' : timeFmt(e.start)),
      h('span', { class: 'cal-title' }, e.title),
      e.link ? h('a', { class: 'chip', href: e.link, target: '_blank', rel: 'noopener' }, 'Join') : '')))));
}

function render() {
  const nx = nextEvent();
  const chip = h('button', { class: 'tile', title: 'Upcoming events', onclick: () => toggleOpen(pop) },
    h('span', { class: 'big' }, iconEl('calendar'), nx ? relative(nx.start).replace('in ', '') : ''),
    nx ? nx.title.slice(0, 22) : 'Calendar');
  pop.replaceChildren(
    h('h3', {}, iconEl('calendar'), 'Upcoming events'),
    settings.calendar.sources.length ? listView() : connectView(),
  );
  root.replaceChildren(chip, pop);
}

export const upcomingEvents = () => events;
export const eventsAt = () => loadedAt;

export function initCalendar() {
  root = document.getElementById('next-event');
  root.classList.add('anchor');
  pop = h('div', { class: 'pop calendar-pop', hidden: true });
  dismissible(pop, () => setOpen(pop, false), [root]);
  refreshEvents(false);
  setInterval(() => refreshEvents(false), 60_000);
  addEventListener('online', () => refreshEvents(true));
  on('calendar-sources', () => refreshEvents(true));
}
