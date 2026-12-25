// Calendar panel. What it shows follows the size it is dragged to: the next event, today as a list, a day on a
// timeline, or several days side by side. The date opens a month to pick another day.
import { settings, on } from './store.js';
import { h, iconEl, setOpen, isPanelOpen, dismissible } from './ui.js';
import { glassPanel } from './panel.js';
import { openSettings } from './settings.js';
import { calendarState, events, refreshEvents, showRange } from './events.js';
import { dayDiff, dayStart, onDay, weekOf } from './dayplan.js';
import { connectForm, dayList, dayTitle, daySummary, details, firstWeekday, joinNow, live, monthPicker, nextUp, onMinute, paint, tick, timeline, troubles } from './calview.js';

// Card sizes in px where one view turns into another
const SHORT = 200;
const TALL = 440;
const WIDE = 500;
const COLUMN = 96;
const ROW = 34;
// The sizes offered in Settings, one per view
export const AGENDA_SIZES = [['next', 'Next event', { w: 300, h: 150 }], ['list', 'Today', { w: null, h: null }], ['day', 'Day', { w: 330, h: 540 }], ['week', 'Week', { w: 756, h: 520 }]];

let panel;
let card;
let place;
let titleEl;
let sumEl;
let navEl;
let bodyEl;
let footEl;
let over;                       // the month or an event's details, on top of the panel
let overKey = '';
let month;
let day = null;                 // the day picked, or null to follow today
let scrolled = '';              // the timeline that has been scrolled to its place
const opened = new Set();

const shownDay = () => day ?? dayStart(Date.now());
export function agendaView(w = card.offsetWidth, tall = card.style.height ? card.offsetHeight : null) {
  if (tall && tall < SHORT) return 'next';
  if (w >= WIDE && tall) return 'week';
  return tall >= TALL ? 'day' : 'list';
}
function columns() {
  const n = Math.min(7, Math.max(3, Math.floor((card.offsetWidth - 80) / COLUMN)));
  return { n, first: n === 7 ? weekOf(shownDay(), firstWeekday) : shownDay() };
}

// ---------- on top of the panel ----------
function closeOver() {
  if (!isPanelOpen(over)) return;
  const back = over.contains(document.activeElement) && card.querySelector(`[data-k="${CSS.escape(overKey)}"]`);
  setOpen(over, false);
  titleEl.setAttribute('aria-expanded', 'false');
  overKey = '';
  if (back) back.focus({ preventScroll: true });
}
// Under the control it belongs to, or above it where there is more room, and always on screen.
function openOver(anchor, label, ...content) {
  const key = anchor.dataset.k;
  if (overKey === key) { closeOver(); return; }
  overKey = key;
  over.setAttribute('aria-label', label);
  over.replaceChildren(...content);
  setOpen(over, true);
  const a = (anchor === titleEl ? titleEl.parentElement : anchor).getBoundingClientRect();
  const p = panel.getBoundingClientRect();
  const [w, tall] = [over.offsetWidth, over.offsetHeight];
  const below = innerHeight - a.bottom - 8;
  const top = below >= tall || below >= a.top ? Math.min(a.bottom + 6, innerHeight - tall - 8) : a.top - tall - 6;
  over.style.left = `${Math.max(8, Math.min(a.left, innerWidth - w - 8)) - p.left}px`;
  over.style.top = `${Math.max(8, top) - p.top}px`;
  over.focus({ preventScroll: true });
}

function go(to) {
  day = dayDiff(to, Date.now()) === 0 ? null : dayStart(to);
  opened.clear();
  closeOver();
  draw();
}
const step = (dir) => () => {
  const { n } = columns();
  go(dayStart(shownDay(), dir * (agendaView() === 'week' ? n : 1)));
};

// ---------- drawing ----------
// A wide panel in its usual spot takes the right side of the page, and the middle moves over for it. Without room for
// that, next to the bus times if they are there, the panel is as narrow as the others (app.css).
function moveAside() {
  const { x, w, scale } = settings.agenda;
  const room = w * (scale || 1) + 14;
  const bus = settings.show.transit && settings.transit.x == null ? 332 : 0;
  const aside = x == null && w >= WIDE && innerWidth - 52 - room - bus >= 428;
  document.body.classList.toggle('cal-aside', aside);
  if (!aside) return;
  document.body.style.setProperty('--cal-room', `${room}px`);
  document.body.style.setProperty('--bus-room', `${bus}px`);
}
function draw() {
  if (!settings.show.agenda) { document.body.classList.remove('cal-aside'); return; }
  moveAside();
  const now = Date.now();
  const { connected, loadedAt } = calendarState();
  const view = connected ? agendaView() : 'connect';
  if (card.dataset.view !== view) { card.dataset.view = view; closeOver(); }
  const from = shownDay();
  let title = dayTitle(view === 'next' ? now : from);
  let sum = daySummary(from, now);
  let nodes;
  let mark = '';
  if (view === 'connect') {
    sum = '';
    if (bodyEl.querySelector('.cal-connect')) nodes = null;   // keep a half-typed link
    else { bodyEl.painted = null; nodes = [connectForm()]; }
  } else if (view === 'next') {
    sum = '';
    nodes = [nextUp(now) || (loadedAt && h('p', { class: 'ev-none' }, 'Nothing in the week ahead'))].filter(Boolean);
  } else if (view === 'list') {
    showRange(from, dayStart(from, 1));
    const fill = card.style.height ? Math.floor(bodyEl.clientHeight / ROW) : 5;
    nodes = [h('ol', { class: 'ev-list' }, ...dayList(from, now, { opened, redraw: draw, fill: day == null ? fill : 0 }))];
  } else {
    const { n, first } = view === 'week' ? columns() : { n: 1, first: from };
    const end = dayStart(first, n);
    showRange(first, end);
    if (view === 'week') {
      title = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' }).formatRange(first, end - 1);
      const count = events().filter((e) => e.start < end && e.end > first).length;
      sum = first <= now && end > now ? daySummary(dayStart(now), now) : count ? `${count} event${count > 1 ? 's' : ''}` : 'Nothing planned';
    }
    mark = `${view} ${first} ${n} ${!!loadedAt}`;
    nodes = [timeline(first, n, now, { onOpen: (e, el) => openOver(el, e.title, h('div', { class: 'ev-name' }, e.title), details(e)), onDay: go })];
  }
  titleEl.firstChild.textContent = title;
  paint(sumEl, [h('span', {}, sum), mark && joinNow(now)].filter((x) => x && x.textContent));
  navEl.firstChild.hidden = day == null;
  if (nodes) {
    const at = bodyEl.querySelector('.tl-scroll')?.scrollTop;
    const changed = paint(bodyEl, [...(connected ? troubles(openSettings) : []), ...nodes]);
    if (changed && mark) scrollTimeline(mark, at, from);
    if (changed) place();
  }
  scrolled = mark;
}
// A timeline opens with the present, or the first event, in view; redrawn, it stays where it was.
function scrollTimeline(mark, at, from) {
  const box = bodyEl.querySelector('.tl-scroll');
  if (mark === scrolled) { box.scrollTop = at; return; }
  const to = box.querySelector('.tl-now') || box.querySelector('.tl-ev');
  if (to && (dayDiff(from, Date.now()) === 0 || onDay(events(), from).timed.length)) box.scrollTop = to.offsetTop - box.clientHeight * 0.35;
}

export function initAgenda() {
  titleEl = h('button', { class: 'gp-title ag-date', 'data-k': 'date', 'aria-haspopup': 'dialog', 'aria-expanded': 'false', onclick: () => {
    if (agendaView() === 'next') return;
    openOver(titleEl, 'Pick a day', month.el);
    const open = overKey === 'date';
    titleEl.setAttribute('aria-expanded', String(open));
    if (open) { month.show(shownDay()); month.focusDay(); }
  } }, h('span'), iconEl('next'));
  sumEl = h('div', { class: 'ag-sum' });
  navEl = h('div', { class: 'ag-nav' }, h('button', { class: 'cal-today', 'data-k': 'today', onclick: () => go(Date.now()) }, 'Today'),
    h('button', { class: 'icon-btn', 'data-k': 'prev', title: 'Earlier', 'aria-label': 'Earlier', onclick: step(-1) }, iconEl('prev')),
    h('button', { class: 'icon-btn', 'data-k': 'next', title: 'Later', 'aria-label': 'Later', onclick: step(1) }, iconEl('next')));
  bodyEl = h('div', { class: 'ag-body' });
  footEl = h('button', { class: 'gp-foot', title: 'Refresh now', onclick: () => refreshEvents(true) }, h('span'), iconEl('reset'));
  month = monthPicker({ get: shownDay, pick: go, needs: showRange });
  over = h('div', { class: 'pop ag-over', hidden: true, role: 'dialog', tabindex: '-1' });
  ({ panel, card, place } = glassPanel('agenda', {
    label: 'Calendar', head: h('header', {}, titleEl, navEl, sumEl), body: [bodyEl, footEl],
    size: { w: [230, 1100], h: [130, 900], tall: (w) => (w >= WIDE ? 520 : null) },
  }));
  panel.classList.add('cal');
  panel.append(over);
  card.addEventListener('click', (e) => { if (!e.target.closest('[aria-haspopup]')) closeOver(); });
  dismissible(over, closeOver, [card]);
  new ResizeObserver(() => requestAnimationFrame(draw)).observe(card);
  live(footEl.firstChild, (now) => {
    const { loadedAt, loading } = calendarState();
    const min = Math.floor((now - loadedAt) / 60_000);
    footEl.firstChild.textContent = loading ? 'Updating' : !loadedAt ? 'Not loaded yet' : min < 1 ? 'Updated just now' : min < 60 ? `Updated ${min} min ago` : `Updated ${Math.floor(min / 60)}h ago`;
  });
  on('events', () => { draw(); tick(); if (overKey === 'date') month.render(); });
  on('settings', () => queueMicrotask(draw));   // once the panel has its new size
  onMinute(draw);
  addEventListener('resize', draw);
  draw();
}
