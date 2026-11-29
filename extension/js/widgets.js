// "Add" widgets in the top right: World Clocks, Countdowns and Metrics.
// They live in synced data so assistants can update them (e.g. a metric) through the bridge.
import { data, mutate, on, uid } from './store.js';
import { h, iconEl, setOpen, dismissible, toast } from './ui.js';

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

function form(kind) {
  const f = {
    clocks: [['label', 'City (e.g. Tokyo)'], ['tz', 'Time zone (e.g. Asia/Tokyo)']],
    countdowns: [['title', 'What (e.g. Launch)'], ['date', '', 'datetime-local']],
    metrics: [['label', 'Name (e.g. MRR)'], ['value', 'Value'], ['unit', 'Unit (optional)']],
  }[kind];
  const inputs = f.map(([k, ph, type = 'text']) => h('input', { class: 'field', placeholder: ph, type, 'data-k': k }));
  if (kind === 'clocks') {
    inputs[0].addEventListener('change', () => {
      const guess = Intl.supportedValuesOf?.('timeZone').find((z) => z.toLowerCase().endsWith(`/${inputs[0].value.trim().toLowerCase().replace(/\s+/g, '_')}`));
      if (guess && !inputs[1].value) inputs[1].value = guess;
    });
  }
  return h('form', {
    class: 'stack',
    onsubmit: (e) => {
      e.preventDefault();
      const item = { id: uid() };
      inputs.forEach((i) => { item[i.dataset.k] = i.value.trim(); });
      if (kind === 'clocks') {
        try { new Intl.DateTimeFormat([], { timeZone: item.tz }); } catch { return toast('Unknown time zone'); }
      }
      if (Object.entries(item).some(([k, v]) => k !== 'unit' && !v)) return toast('Fill in every field');
      if (kind === 'metrics') item.updatedAt = Date.now();
      save(kind, [...list(kind), item]);
      setOpen(addPop, false);
    },
  }, ...inputs, h('button', { class: 'btn primary', type: 'submit' }, 'Add'));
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
  const addBtn = h('button', { class: 'tile add-btn', title: 'Add a widget', onclick: () => { chooser(); setOpen(addPop, addPop.hidden); } }, iconEl('plus'), 'Add');
  const wrap = h('div', { class: 'anchor', 'data-widget': 'widgets' }, addBtn, addPop);
  topRight.prepend(row, wrap);
  dismissible(addPop, () => setOpen(addPop, false), [addBtn]);
  render();
  on('data', render);
  setInterval(render, 30_000);
}
