// Calendar panel: your next events by day, from the same private calendar links as the next-event tile.
import { settings, on } from './store.js';
import { h, iconEl } from './ui.js';
import { glassPanel } from './panel.js';
import { connectView, dayLabel, timeFmt, relative, refreshEvents, upcomingEvents, eventsAt } from './calendar.js';

const SHOWN = 5;
const COLORS = ['#8fc7a3', '#f3c58f', '#9cc3e6', '#e6a3b4', '#c7b0e8'];
let titleEl;
let listEl;
let footEl;
let place;
let shown = '';

// An event that began on an earlier day is listed under today.
const dayOf = (e, now) => Math.max(e.start, new Date(new Date(now).toDateString()).getTime());

function rowEl(e, now) {
  const on = !e.allDay && e.start <= now;
  const soon = !e.allDay && e.start - now < 15 * 60_000;
  const color = COLORS[Math.max(0, settings.calendar.sources.findIndex((s) => s.name === e.calendar)) % COLORS.length];
  const when = e.allDay ? 'All day' : `${timeFmt(e.start)} to ${timeFmt(e.end)}`;
  const where = e.location && !/^https?:/.test(e.location) ? ` · ${e.location.split('\n')[0]}` : '';
  return h('li', { class: `ag-row ${on ? 'now' : ''}`, style: { '--cal': color }, title: [e.title, e.calendar].filter(Boolean).join(' · ') },
    h('div', { class: 'ag-mid' }, h('div', { class: 'ag-title' }, e.title), h('div', { class: 'ag-sub' }, when + where)),
    e.link && soon ? h('a', { class: 'ag-join', href: e.link, target: '_blank', rel: 'noopener' }, 'Join')
      : !e.allDay && e.start - now < 12 * 3600_000 ? h('div', { class: 'ag-in' }, on ? 'Now' : relative(e.start)) : '');
}

function content(now) {
  if (!settings.calendar.sources.length) return [h('li', { class: 'ag-connect' }, connectView())];
  const list = upcomingEvents().filter((e) => e.end > now).sort((a, b) => dayOf(a, now) - dayOf(b, now) || a.start - b.start);
  if (!list.length) return [h('li', { class: 'gp-empty' }, eventsAt() ? 'Nothing on your calendar for the next week.' : 'Loading your calendar…')];
  const out = [];
  let day = '';
  for (const e of list.slice(0, SHOWN)) {
    const label = dayLabel(dayOf(e, now));
    if (label !== day) out.push(h('li', { class: 'ag-day' }, label));
    day = label;
    out.push(rowEl(e, now));
  }
  if (list.length > SHOWN) out.push(h('li', { class: 'ag-more' }, `${list.length - SHOWN} more this week`));
  return out;
}

function render() {
  if (!settings.show.agenda) return;
  const now = Date.now();
  titleEl.textContent = new Date(now).toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' });
  const items = content(now);
  const html = items.map((el) => el.outerHTML).join('');
  if (html !== shown) {   // only touch the page when something changed, so a half-typed link is never lost
    shown = html;
    listEl.replaceChildren(...items);
    place();
  }
  footEl.hidden = !settings.calendar.sources.length;
  const min = Math.floor((now - eventsAt()) / 60_000);
  footEl.firstChild.textContent = !eventsAt() ? 'Connecting' : min < 1 ? 'Updated just now' : min < 60 ? `Updated ${min} min ago` : `Updated ${Math.floor(min / 60)}h ago`;
}

export function initAgenda() {
  titleEl = h('div', { class: 'gp-title' });
  listEl = h('ol', { class: 'ag-list' });
  footEl = h('button', { class: 'gp-foot', title: 'Refresh now', onclick: () => refreshEvents(true) }, h('span', {}), iconEl('reset'));
  const head = h('header', {}, h('div', { class: 'gp-label' }, 'CALENDAR'), titleEl);
  ({ place } = glassPanel('agenda', { label: 'Calendar', head, body: [listEl, footEl] }));
  on('events', render);
  on('settings', render);
  setInterval(() => { if (!document.hidden) render(); }, 5000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) render(); });
  render();
}
