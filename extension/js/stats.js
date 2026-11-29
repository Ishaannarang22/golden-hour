// Focus Stats popover: opens from "Focused today". Last 7 days chart with a daily goal line, today's counts, history.
import { settings, saveSettings, data, on, today } from './store.js';
import { h, iconEl, setOpen, dismissible, toggleOpen } from './ui.js';

let pop;
let range = 7;

function dayKey(offset) {
  const d = new Date();
  d.setDate(d.getDate() - offset);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
const mins = (key) => Math.floor((data.focusLog[key] || 0) / 60);
const fmt = (m) => (m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m}m`);

function chart() {
  const days = Array.from({ length: range }, (_, i) => dayKey(range - 1 - i));
  const goal = settings.focusGoal;
  const max = Math.max(goal, ...days.map(mins), 15);
  const bars = days.map((k) => {
    const m = mins(k);
    const d = new Date(`${k}T12:00`);
    return h('div', { class: `bar ${k === today() ? 'today' : ''}`, title: `${d.toLocaleDateString(undefined, { weekday: 'long' })}: ${fmt(m)}` },
      h('div', { class: 'fill', style: { height: `${(m / max) * 100}%` } }),
      h('span', {}, range === 7 ? d.toLocaleDateString(undefined, { weekday: 'narrow' }) : d.getDate() % 5 === 0 ? d.getDate() : ''));
  });
  return h('div', { class: 'chart' },
    h('div', { class: 'goal-line', style: { bottom: `calc(${(goal / max) * 100}% * 0.86 + 18px)` } }, h('span', {}, `Goal ${fmt(goal)}`)),
    ...bars);
}

function render() {
  const total = Array.from({ length: range }, (_, i) => mins(dayKey(i))).reduce((a, b) => a + b, 0);
  const doneToday = data.tasks.filter((t) => t.done && t.doneAt && new Date(t.doneAt).toDateString() === new Date().toDateString()).length;
  const sessions = data.focusSessions?.[today()] || 0;
  const streak = (() => { let n = 0; while (mins(dayKey(n + (mins(today()) ? 0 : 1))) > 0) n++; return n; })();
  const history = Object.keys(data.focusLog).sort().reverse().slice(0, 14);
  pop.replaceChildren(
    h('div', { class: 'stats-head' },
      h('h3', {}, iconEl('focus'), 'Focus Stats'),
      h('div', { class: 'list-switch' }, ...[[7, 'Last 7 days'], [30, 'Last 30 days']].map(([n, l]) =>
        h('button', { class: `chip ${range === n ? 'on' : ''}`, onclick: () => { range = n; render(); } }, l)))),
    h('div', { class: 'stats-total' }, `${fmt(total)} focused`),
    chart(),
    h('div', { class: 'stats-cards' },
      h('div', {}, h('b', {}, doneToday), h('span', {}, iconEl('tasks'), 'Tasks done')),
      h('div', {}, h('b', {}, sessions), h('span', {}, iconEl('focus'), 'Sessions')),
      h('div', {}, h('b', {}, streak), h('span', {}, iconEl('sun'), 'Day streak'))),
    h('details', { class: 'stats-history' },
      h('summary', {}, 'History'),
      history.length ? h('div', {}, ...history.map((k) => h('div', { class: 'row' },
        h('span', {}, new Date(`${k}T12:00`).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })),
        h('span', {}, fmt(mins(k))))))
        : h('p', { class: 'muted' }, 'Start a focus session to begin your history.')),
    h('label', { class: 'row' }, h('span', { class: 'row-title' }, 'Daily goal'), (() => {
      const sel = h('select', { class: 'field select' }, ...[30, 60, 90, 120, 180, 240].map((m) => h('option', { value: m }, fmt(m))));
      sel.value = settings.focusGoal;
      sel.addEventListener('change', () => { saveSettings({ focusGoal: Number(sel.value) }); render(); });
      return sel;
    })()),
  );
}

export function initStats(statEl) {
  pop = h('div', { class: 'pop stats-pop', hidden: true });
  statEl.classList.add('anchor');
  statEl.style.cursor = 'pointer';
  statEl.append(pop);
  statEl.addEventListener('click', (e) => {
    if (pop.contains(e.target)) return;
    if (pop.hidden) render();
    toggleOpen(pop);
  });
  dismissible(pop, () => setOpen(pop, false), [statEl]);
  on('data', () => { if (!pop.hidden) render(); });
}
