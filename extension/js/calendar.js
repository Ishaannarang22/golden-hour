// Calendar tile (top right): the next event, and a popover with the month and the day you pick in it.
import { on } from './store.js';
import { h, iconEl, setOpen, isPanelOpen, dismissible } from './ui.js';
import { openSettings } from './settings.js';
import { calendarState, initEvents, showRange } from './events.js';
import { dayDiff, dayStart } from './dayplan.js';
import { connectForm, dayList, dayName, daySummary, live, monthPicker, nextWords, onMinute, paint, troubles } from './calview.js';

let tile;
let pop;
let month;
let headEl;
let listEl;
let day = null;                 // the day picked in the month, or null for today
const opened = new Set();

const shownDay = () => day ?? dayStart(Date.now());

function drawTile() {
  const next = nextWords(Date.now());
  const [big, small] = tile.children;
  big.lastChild.textContent = next ? next.big : '';
  small.textContent = next ? next.e.title : 'Calendar';
  tile.setAttribute('aria-label', next ? `Calendar. ${next.e.title}, ${next.big}` : 'Calendar');
  return next?.fast;
}

function drawPop() {
  if (!isPanelOpen(pop)) return;
  const { connected } = calendarState();
  pop.classList.toggle('connected', connected);
  month.el.hidden = !connected;
  if (!connected) {
    if (!pop.querySelector('.cal-connect')) { headEl.replaceChildren(); listEl.replaceChildren(connectForm()); listEl.painted = null; }
    return;
  }
  const now = Date.now();
  month.render();
  headEl.replaceChildren(h('b', {}, dayName(shownDay())), h('span', {}, daySummary(shownDay(), now)));
  paint(listEl, [...troubles(openSettings), h('ol', { class: 'ev-list' }, ...dayList(shownDay(), now, { opened, redraw: drawPop, fill: dayDiff(shownDay(), now) ? 0 : 5 }))]);
}

function toggle(open = !isPanelOpen(pop)) {
  setOpen(pop, open);
  tile.setAttribute('aria-expanded', String(open));
  if (!open) { if (pop.contains(document.activeElement)) tile.focus(); return; }
  day = null;
  opened.clear();
  drawPop();
  month.show(Date.now());
}

export function initCalendar() {
  const root = document.getElementById('next-event');
  root.classList.add('anchor');
  tile = h('button', { class: 'tile', title: 'Calendar', 'aria-expanded': 'false', onclick: () => toggle() },
    h('span', { class: 'big' }, iconEl('calendar'), h('span')), h('span', { class: 'cal-next' }));
  headEl = h('div', { class: 'cal-dayhead' });
  listEl = h('div', { class: 'cal-scroll' });
  month = monthPicker({ get: shownDay, needs: showRange, pick: (d) => { day = dayDiff(d, Date.now()) ? d : null; opened.clear(); drawPop(); } });
  pop = h('div', { class: 'pop calendar-pop cal', hidden: true, role: 'dialog', 'aria-label': 'Calendar' }, month.el, headEl, listEl);
  root.append(tile, pop);
  dismissible(pop, () => toggle(false), [root]);
  const draw = () => { drawTile(); drawPop(); };
  on('events', draw);
  on('settings', draw);
  live(tile, drawTile);
  onMinute(drawPop);
  initEvents();
}
