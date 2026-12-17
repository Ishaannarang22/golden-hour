// Views: an agent takes the screen for a while: one big card (single), cards side by side (columns), or the usual
// dashboard with only some pieces (normal). The pieces drift up and blur out, then the view's cards rise in.
// "Back to my dashboard", the end time or the agent clearing it reverses that.
import { data, mutate, on } from './store.js';
import { h, iconEl, setOpen } from './ui.js';
import { cardEl, keyed, visible, render as renderCards } from './cards.js';

// What `keep` can name (the settings.show.* names plus clock) and the elements each stands for.
// The photo and the corner controls (settings, photo info) are not pieces: they always stay.
const PIECES = {
  clock: '#clock-wrap', greeting: '#greeting', goal: '.below-wrap', quote: '#quote', weather: '#weather', calendar: '#next-event',
  links: '#links, .launchpad', search: '#search', sounds: '[data-widget="sounds"]', notes: '[data-widget="notes"]', todo: '[data-widget="todo"]',
  widgets: '[data-widget="widgets"], .widgets-row', focusButton: '[data-widget="focusButton"]', focusStat: '[data-widget="focusStat"]',
  transit: '.transit', agenda: '.agenda',
};
// The agent's other cards make room while a single or columns view has the whole screen.
const OTHERS = '.card-stack, .agent-tiles, .center-card, .ac-pills';
const WEIGHT = { board: 2, table: 1.5 };   // a board next to a top three gets the room it needs
const WIDE = ['board', 'table', 'chart'];
const OUT = 560;    // pieces drifting out, the view's cards leaving (ms, matches app.css)
const BACK = 760;   // pieces settling back

let root;          // the view's cards, in the middle of the screen
let bar;           // what is showing, and the way back
let label;
let shown = '';    // key of the view on screen
let ids = new Set();
let busy = false;  // mid-transition: sync again when it ends
let ended = '';    // the view the person closed here, in case the bridge sends it once more before it hears
let timer;
const cache = new Map();   // card id -> rendered card (crossfades in place when it changes)
const slots = new Map();   // card id -> its place in the view

export const inView = (id) => ids.has(id);

export function activeView(d = data) {
  const v = d.view;
  return v && new Date(v.until).getTime() > Date.now() ? v : null;
}

const keyOf = (v) => `${v.id}|${v.startedAt}`;
const calm = () => document.body.classList.contains('fades');

// The cards a view can show right now. Missing or hidden cards are skipped; single and columns need at least one.
function resolve(v) {
  if (!v || keyOf(v) === ended) return null;
  const cards = [...new Set(v.cards || [])].map((id) => (data.cards || []).find((c) => c.id === id)).filter((c) => c && visible(c)).slice(0, 4);
  if (v.layout === 'normal') return { v, cards, layout: 'normal' };
  if (!cards.length) return null;
  return v.layout === 'columns' && cards.length > 1 ? { v, cards, layout: 'columns' } : { v, cards: cards.slice(0, 1), layout: 'single' };
}

function hide(el, yes) {
  el.classList.add('view-piece');
  el.classList.toggle('view-hide', yes);
}
// Hide what the view doesn't keep. `keep` never shows a piece the person switched off (that stays .off).
function mark({ v, layout }) {
  const keep = new Set(v.keep || ['clock']);
  for (const [name, sel] of Object.entries(PIECES)) document.querySelectorAll(sel).forEach((el) => hide(el, !keep.has(name)));
  document.querySelectorAll(OTHERS).forEach((el) => hide(el, layout !== 'normal'));
}

// Kept pieces in the middle move when the view makes room: glide them from where they were.
function glide(change) {
  const els = [...document.querySelectorAll('.region.center > :not(.view)')].filter((el) => el.offsetParent && !el.classList.contains('view-hide'));
  const was = els.map((el) => el.getBoundingClientRect());
  change();
  if (calm()) return;
  els.forEach((el, i) => {
    const a = was[i];
    const b = el.getBoundingClientRect();
    if (!b.height || !a.height) return;
    const dx = a.left + a.width / 2 - b.left - b.width / 2;
    const dy = a.top + a.height / 2 - b.top - b.height / 2;
    const s = a.height / b.height;
    if (Math.abs(dx) + Math.abs(dy) < 1 && Math.abs(s - 1) < 0.01) return;
    el.animate([{ transform: `translate(${dx}px, ${dy}px) scale(${s})` }, { transform: 'none' }], { duration: BACK, easing: 'cubic-bezier(0.22, 0.7, 0.18, 1)' });
  });
}

function slot(card, i) {
  const el = slots.get(card.id) || h('div', { class: 'view-slot' });
  slots.set(card.id, el);
  el.style.setProperty('--i', i);
  el.style.setProperty('--wt', WEIGHT[card.kind] || 1);
  const c = keyed(card, (x) => cardEl(x), cache);
  if (el.firstChild !== c) el.replaceChildren(c);
  return el;
}

const LAYOUTS = ['view-single', 'view-columns', 'view-normal'];
function setLayout(layout) { LAYOUTS.forEach((c) => document.body.classList.toggle(c, c === `view-${layout}`)); }
function setLabel(v) { label.replaceChildren(v.title ? h('b', {}, v.title) : '', v.agent ? h('span', {}, v.title ? v.agent : `From ${v.agent}`) : ''); }

function update(want) {
  const { v, cards, layout } = want;
  mark(want);
  setLabel(v);
  if (!document.body.classList.contains(`view-${layout}`)) glide(() => setLayout(layout));   // e.g. a columns view down to one card
  root.style.setProperty('--n', cards.length);
  root.classList.toggle('wide', layout === 'single' && WIDE.includes(cards[0]?.kind));
  const next = cards.map(slot);
  [...root.children].forEach((el) => { if (!next.includes(el)) el.remove(); });
  next.forEach((el, i) => { if (root.children[i] !== el) root.insertBefore(el, root.children[i] || null); });
  for (const id of [...slots.keys()]) if (!cards.some((c) => c.id === id)) { slots.delete(id); cache.delete(id); }
  const same = cards.length === ids.size && cards.every((c) => ids.has(c.id));
  ids = new Set(cards.map((c) => c.id));
  if (!same) renderCards();   // the view's cards leave their usual place, or come back to it
}

function enter(want) {
  shown = keyOf(want.v);
  busy = true;
  document.body.classList.add('viewing');
  mark(want);
  // The view's cards fade from where they are now, with the pieces.
  const going = new Set(want.cards.map((c) => c.id));
  document.querySelectorAll('[data-id]').forEach((el) => { if (going.has(el.dataset.id) && !root.contains(el)) hide(el, true); });
  setLayout(want.layout);
  setLabel(want.v);
  setOpen(bar, true);
  setTimeout(() => {
    busy = false;
    const now = resolve(activeView());
    if (now && keyOf(now.v) === shown) glide(() => { document.body.classList.add('view-on'); root.hidden = false; update(now); });
    sync();
  }, OUT);
}

function leave() {
  busy = true;
  root.classList.add('leaving');
  setOpen(bar, false);
  setTimeout(() => {
    shown = '';
    ids = new Set();
    slots.clear();
    cache.clear();
    glide(() => {
      root.hidden = true;
      root.classList.remove('leaving');
      root.replaceChildren();
      document.body.classList.remove('view-on', ...LAYOUTS);
    });
    void document.body.offsetWidth;   // so the pieces come back from where they drifted to
    document.querySelectorAll('.view-hide').forEach((el) => el.classList.remove('view-hide'));
    renderCards();
    setTimeout(() => { busy = false; document.body.classList.remove('viewing'); sync(); }, BACK);
  }, OUT);
}

function sync() {
  clearTimeout(timer);
  const want = resolve(activeView());
  // Ends on this screen at its time, without waiting for the bridge.
  if (want) timer = setTimeout(sync, Math.min(new Date(want.v.until).getTime() - Date.now() + 50, 2 ** 31 - 1));
  if (busy) return;
  if (want && shown === keyOf(want.v)) update(want);
  else if (shown) leave();
  else if (want) enter(want);
}

function end() {
  const v = activeView();
  if (v) ended = keyOf(v);
  mutate((d) => { d.view = null; }, { type: 'view.end' });
}

export function initViews() {
  root = h('div', { class: 'view', hidden: true });
  label = h('span', { class: 'view-label' });
  bar = h('div', { class: 'view-bar', hidden: true }, label,
    h('button', { class: 'view-back', onclick: end }, iconEl('prev'), 'Back to my dashboard'));
  document.querySelector('.region.center').append(root);
  document.getElementById('app').append(bar);
  // A view that is already on when the page opens shows at once, without the dashboard showing first.
  const want = resolve(activeView());
  if (want) {
    shown = keyOf(want.v);
    document.body.classList.add('view-instant', 'viewing', 'view-on');
    setLayout(want.layout);
    root.hidden = false;
    bar.hidden = false;
    bar.classList.add('open');
    update(want);
    requestAnimationFrame(() => requestAnimationFrame(() => document.body.classList.remove('view-instant')));
  }
  on('data', sync);
  on('settings', sync);
  setInterval(sync, 30_000);   // cards that expire or come due
  sync();
}
