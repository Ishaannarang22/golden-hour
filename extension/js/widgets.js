// "Add" widgets in the top right: World Clocks, Countdowns and Metrics.
// They live in synced data so assistants can update them (e.g. a metric).
import { data, mutate, on, uid } from './store.js';
import { h, iconEl, setOpen, dismissible, toast, toggleOpen } from './ui.js';

let row;
let addPop;

const list = (kind) => data.widgets?.[kind] || [];
function save(kind, items) {
  mutate((d) => { d.widgets = { clocks: [], countdowns: [], metrics: [], ...d.widgets, [kind]: items }; }, { type: 'widgets.set', kind, items });
}

function clockTile(c) {
  const t = new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', timeZone: c.tz });
  return h('div', { class: 'tile w-tile' }, h('span', { class: 'big' }, t), c.label);
}
function countdownTile(c) {
  const ms = new Date(c.date).getTime() - Date.now();
  const days = Math.ceil(ms / 86_400_000);
  const big = ms <= 0 ? 'Today' : days > 1 ? `${days}d` : `${Math.ceil(ms / 3_600_000)}h`;
  return h('div', { class: 'tile w-tile' }, h('span', { class: 'big' }, big), c.title);
}
function metricTile(m) {
  return h('div', { class: 'tile w-tile', title: m.updatedAt ? `Updated ${new Date(m.updatedAt).toLocaleString()}` : '' },
    h('span', { class: 'big' }, `${m.value}${m.unit || ''}`), m.label);
}

function editable(kind, tileFn) {
  return list(kind).map((item) => {
    const el = tileFn(item);
    el.append(h('button', {
      class: 'icon-btn w-x', title: 'Remove',
      onclick: (e) => { e.stopPropagation(); save(kind, list(kind).filter((x) => x.id !== item.id)); },
    }, iconEl('close')));
    return el;
  });
}

function render() {
  row.replaceChildren(
    ...editable('clocks', clockTile),
    ...editable('countdowns', countdownTile),
    ...editable('metrics', metricTile),
  );
}

const POPULAR = [
  ['New York', 'America/New_York'], ['Los Angeles', 'America/Los_Angeles'], ['São Paulo', 'America/Sao_Paulo'], ['London', 'Europe/London'], ['Paris', 'Europe/Paris'],
  ['Lagos', 'Africa/Lagos'], ['Dubai', 'Asia/Dubai'], ['Mumbai', 'Asia/Kolkata'], ['Singapore', 'Asia/Singapore'], ['Tokyo', 'Asia/Tokyo'], ['Sydney', 'Australia/Sydney'],
];
const timeIn = (tz) => new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', timeZone: tz });
const addClock = (label, tz) => { save('clocks', [...list('clocks'), { id: uid(), label, tz }]); setOpen(addPop, false); };

// World clock: search any city (Open-Meteo geocoding returns its time zone), or pick a popular one.
function clockForm() {
  const input = h('input', { class: 'field', placeholder: 'Search a city', 'aria-label': 'City' });
  const results = h('div', { class: 'city-results' });
  let timer;
  input.addEventListener('input', () => {
    clearTimeout(timer);
    const q = input.value.trim();
    if (q.length < 2) { results.replaceChildren(); return; }
    timer = setTimeout(async () => {
      try {
        const r = await fetch(`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(q)}&count=8`);
        const hits = ((await r.json()).results || []).filter((x) => x.timezone);
        results.replaceChildren(...(hits.length ? hits.map((x) => h('button', { type: 'button', onclick: () => addClock(x.name, x.timezone) },
          h('span', {}, [x.name, x.admin1, x.country].filter(Boolean).join(', ')), h('small', {}, timeIn(x.timezone))))
          : [h('p', { class: 'muted' }, 'No matching city')]));
      } catch {
        results.replaceChildren(h('p', { class: 'muted' }, 'Could not search right now'));
      }
    }, 250);
  });
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); results.querySelector('button')?.click(); } });
  setTimeout(() => input.focus(), 50);
  return h('div', { class: 'stack' }, input, results,
    h('div', { class: 'chips popular' }, ...POPULAR.map(([label, tz]) => h('button', { class: 'chip', type: 'button', onclick: () => addClock(label, tz) }, label))));
}

function form(kind) {
  if (kind === 'clocks') return clockForm();
  const f = {
    countdowns: [['title', 'What (e.g. Launch)'], ['date', '', 'datetime-local']],
    metrics: [['label', 'Name (e.g. MRR)'], ['value', 'Value'], ['unit', 'Unit (optional)']],
  }[kind];
  const inputs = f.map(([k, ph, type = 'text']) => h('input', { class: 'field', placeholder: ph, type, 'data-k': k }));
  const formEl = h('form', {
    class: 'stack',
    onsubmit: (e) => {
      e.preventDefault();
      const item = { id: uid() };
      inputs.forEach((i) => { item[i.dataset.k] = i.value.trim(); });
      if (Object.entries(item).some(([k, v]) => k !== 'unit' && !v)) return toast('Fill in every field');
      if (kind === 'metrics') item.updatedAt = Date.now();
      save(kind, [...list(kind), item]);
      setOpen(addPop, false);
    },
  }, ...inputs, h('button', { class: 'btn primary', type: 'submit' }, 'Add'));
  setTimeout(() => inputs[0].focus(), 50);
  return formEl;
}

function chooser() {
  const pick = (kind) => addPop.replaceChildren(h('h3', {}, iconEl('plus'), { clocks: 'World clock', countdowns: 'Countdown', metrics: 'Metric' }[kind]), form(kind));
  addPop.replaceChildren(
    h('h3', {}, iconEl('plus'), 'Add'),
    h('div', { class: 'add-grid' },
      h('button', { onclick: () => pick('clocks') }, iconEl('sun'), 'World Clock'),
      h('button', { onclick: () => pick('countdowns') }, iconEl('calendar'), 'Countdown'),
      h('button', { onclick: () => pick('metrics') }, iconEl('board'), 'Metric')),
  );
}

export function initWidgets(topRight) {
  row = h('div', { class: 'widgets-row' });
  addPop = h('div', { class: 'pop add-pop', hidden: true });
  const addBtn = h('button', { class: 'tile add-btn', title: 'Add a widget', onclick: () => { chooser(); toggleOpen(addPop); } }, iconEl('plus'), 'Add');
  const wrap = h('div', { class: 'anchor', 'data-widget': 'widgets' }, addBtn, addPop);
  topRight.prepend(row, wrap);
  dismissible(addPop, () => setOpen(addPop, false), [addBtn]);
  render();
  on('data', render);
  setInterval(render, 30_000);
}
