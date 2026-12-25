// Views: an agent takes the screen for a while: one big card (single), cards side by side (columns), one card over the
// whole screen (full), cards arranged the way the agent drew them (grid), or the usual dashboard with only some pieces
// (normal). The pieces drift up and blur out, then the view's cards rise in.
// "Back to my dashboard", the end time or the agent clearing it reverses that. Another view goes straight
// from one to the other; the same view sent again (an agent re-sends it on every check-in) updates in place.
import { data, settings, mutate, on } from './store.js';
import { h, iconEl, setOpen } from './ui.js';
import { cardEl, keyed, visible, setAway } from './cards.js';
import { isLive } from './frames.js';

// What `keep` can name (the settings.show.* names plus clock) and the elements each stands for.
// The photo and the corner controls (settings, photo info) are not pieces: they always stay.
const PIECES = {
  clock: '#clock-wrap', greeting: '#greeting', goal: '.below-wrap', quote: '#quote', weather: '#weather', calendar: '#next-event',
  links: '#links, .launchpad', search: '#search', sounds: '[data-widget="sounds"]', notes: '[data-widget="notes"]', todo: '[data-widget="todo"]',
  widgets: '[data-widget="widgets"], .widgets-row', focusButton: '[data-widget="focusButton"]', focusStat: '[data-widget="focusStat"]',
  transit: '.transit', agenda: '.agenda',
};
// The agent's other cards make room while a view other than normal has the whole screen.
const OTHERS = '.card-stack, .agent-tiles, .center-card, .ac-pills, .panels';
const WEIGHT = { board: 2, table: 1.5 };   // a board next to a top three gets the room it needs
const WIDE = ['board', 'table', 'chart', 'design', 'html'];
const OUT = 560;    // pieces drifting out, the view's cards leaving (ms, matches app.css)
const BACK = 760;   // pieces settling back

let root;          // the view's cards, in the middle of the screen
let bar;           // what is showing, and the way back
let label;
let shown = '';    // id of the view on screen
let ids = new Set();
let busy = false;  // mid-transition: sync again when it ends
let ended = '';    // the view the person closed here (id and start), in case the bridge sends it once more before it hears
let timer;
let settling;
const cache = new Map();   // card id -> rendered card (crossfades in place when it changes)
const slots = new Map();   // card id -> its place in the view

export function activeView(d = data) {
  const v = d.view;
  return v && new Date(v.until).getTime() > Date.now() ? v : null;
}

const keyOf = (v) => `${v.id}|${v.startedAt}`;
const calm = () => document.body.classList.contains('fades');

// The cards a view can show right now. Missing or hidden cards are skipped; single and columns need at least one.
// A view from an agent the person hid is ignored, like its cards.
function resolve(v) {
  if (!v || keyOf(v) === ended || settings.agents.hidden.includes(v.agent)) return null;
  const cards = [...new Set(v.cards || [])].map((id) => (data.cards || []).find((c) => c.id === id)).filter((c) => c && visible(c)).slice(0, v.layout === 'grid' ? 8 : 4);
  if (v.layout === 'normal') return { v, cards, layout: 'normal' };
  if (!cards.length) return null;
  if (v.layout === 'full') return { v, cards: cards.slice(0, 1), layout: 'full' };
  if (v.layout === 'grid' && v.areas) return { v, cards, layout: 'grid', areas: areasOf(v, cards) };
  return v.layout === 'columns' && cards.length > 1 ? { v, cards, layout: 'columns' } : { v, cards: cards.slice(0, 1), layout: 'single' };
}

// The rows an agent drew, with each card as c0, c1... (any id is fine that way). Rows and columns left empty go.
function areasOf(v, cards) {
  const at = new Map(cards.map((c, i) => [c.id, `c${i}`]));
  const rows = v.areas.map((r) => r.split(' ').map((id) => at.get(id) || '.')).filter((r) => r.some((c) => c !== '.'));
  const used = rows[0].map((_, x) => rows.some((r) => r[x] !== '.'));
  return rows.map((r) => r.filter((_, x) => used[x]));
}

// A piece in the middle gives its room to the view once it has faded out (display: none in app.css);
// .view-going keeps it in its place while it fades out, or back in.
function hide(el, yes) {
  el.classList.add('view-piece');
  if (el.classList.contains('view-hide') === yes) return;
  const held = document.body.classList.contains('view-on') && el.parentElement?.matches('.region.center');
  if (held) el.classList.add('view-going');
  if (held && !yes) void el.offsetWidth;   // in its place, still transparent, so it fades in
  el.classList.toggle('view-hide', yes);
  if (held && !yes) el.classList.remove('view-going');
  if (held && yes) { clearTimeout(settling); settling = setTimeout(() => glide(settle), OUT); }
}
function settle() { document.querySelectorAll('.view-going').forEach((el) => el.classList.remove('view-going')); }

// Hide what the view doesn't keep. `keep` never shows a piece the person switched off (that stays .off).
// With `only`, it only hides: while another view's cards leave, nothing comes back to take their room.
function mark({ v, layout }, only = false) {
  const keep = new Set(v.keep || ['clock']);
  const set = (el, yes) => { if (yes || !only) hide(el, yes); };
  for (const [name, sel] of Object.entries(PIECES)) document.querySelectorAll(sel).forEach((el) => set(el, !keep.has(name)));
  document.querySelectorAll(OTHERS).forEach((el) => set(el, layout !== 'normal'));
}
// The view's cards fade from where they are now, with the pieces.
function lift(cards) {
  const going = new Set(cards.map((c) => c.id));
  document.querySelectorAll('[data-id]').forEach((el) => { if (going.has(el.dataset.id) && !root.contains(el)) hide(el, true); });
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

function slot(card, i, live, layout) {
  let el = slots.get(card.id);
  if (!el) {
    el = h('div', { class: `view-slot${live ? ' grow' : ''}` });   // a card added to a view on screen makes room for itself
    slots.set(card.id, el);
  }
  el.style.setProperty('--i', live && el.classList.contains('grow') ? 0 : i);
  el.style.setProperty('--wt', WEIGHT[card.kind] || 1);
  el.style.gridArea = layout === 'grid' ? `c${i}` : '';
  const fill = ['full', 'grid'].includes(layout);
  const room = Math.round(root.parentElement.clientHeight * (layout === 'single' || layout === 'columns' ? 0.72 : 0.46));
  const c = keyed(card, (x, host) => cardEl(x, { place: 'view', fill, room }, host), cache, isLive(card) ? `${fill}${room}` : '');
  if (el.firstChild !== c) el.replaceChildren(c);
  return el;
}

// Rows of cards share the height left for the view (see .view-slot in app.css).
function fit() {
  if (!root.hidden) root.style.setProperty('--rows', new Set([...root.children].filter((el) => !el.classList.contains('gone')).map((el) => el.offsetTop)).size || 1);
}

const LAYOUTS = ['view-single', 'view-columns', 'view-normal', 'view-full', 'view-grid'];
function setLayout(layout) { LAYOUTS.forEach((c) => document.body.classList.toggle(c, c === `view-${layout}`)); }
function setLabel(v) { label.replaceChildren(v.title ? h('b', {}, v.title) : '', v.agent ? h('span', {}, v.title ? v.agent : `From ${v.agent}`) : ''); }

// The view on screen changes in place: cards that leave it fade out and give their room back, new ones rise in.
function update(want) {
  const { v, cards, layout } = want;
  const live = !!root.firstChild;
  mark(want);
  setLabel(v);
  setLayout(layout);
  root.style.setProperty('--n', cards.length);
  root.classList.toggle('wide', layout === 'single' && WIDE.includes(cards[0]?.kind));
  root.style.gridTemplateAreas = want.areas ? want.areas.map((r) => `"${r.join(' ')}"`).join(' ') : '';
  root.style.setProperty('--across', want.areas?.[0].length || 1);
  const next = cards.map((c, i) => slot(c, i, live, layout));
  for (const el of [...root.children]) {
    if (next.includes(el) || el.classList.contains('gone')) continue;
    el.classList.add('gone');
    setTimeout(() => { el.remove(); fit(); }, OUT);
  }
  next.reduce((prev, el) => {
    let at = prev ? prev.nextSibling : root.firstChild;
    while (at && at !== el && at.classList.contains('gone')) at = at.nextSibling;   // moving a card would restart its entrance
    if (at !== el) root.insertBefore(el, at);
    return el;
  }, null);
  for (const id of [...slots.keys()]) if (!cards.some((c) => c.id === id)) { slots.delete(id); cache.delete(id); }
  const same = cards.length === ids.size && cards.every((c) => ids.has(c.id));
  ids = new Set(cards.map((c) => c.id));
  if (!same) setAway(ids);   // the view's cards leave their usual place, or come back to it
  fit();
}

function enter(want) {
  shown = want.v.id;
  busy = true;
  document.body.classList.add('viewing');
  mark(want);
  lift(want.cards);
  setLayout(want.layout);
  setLabel(want.v);
  setOpen(bar, true);
  setTimeout(() => {
    busy = false;
    const now = resolve(activeView());
    if (now && now.v.id === shown) glide(() => { document.body.classList.add('view-on'); root.hidden = false; update(now); });
    sync();
  }, OUT);
}

// Another view takes over: the old cards leave and the new ones rise in. What both views hide stays hidden.
function replace(want) {
  shown = want.v.id;
  busy = true;
  root.classList.add('leaving');
  mark(want, true);   // what the next view keeps comes back with its cards (update)
  lift(want.cards.filter((c) => !ids.has(c.id)));
  setLabel(want.v);
  setTimeout(() => {
    busy = false;
    const now = resolve(activeView());
    glide(() => {
      settle();
      root.classList.remove('leaving');
      root.replaceChildren();
      slots.clear();
      cache.clear();
      if (now && now.v.id === shown) update(now);
    });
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
    document.querySelectorAll('.view-hide, .view-going').forEach((el) => el.classList.remove('view-hide', 'view-going'));
    setAway(ids);
    setTimeout(() => { busy = false; document.body.classList.remove('viewing'); sync(); }, BACK);
  }, OUT);
}

function sync() {
  clearTimeout(timer);
  const want = resolve(activeView());
  // Ends on this screen at its time, without waiting for the bridge.
  if (want) timer = setTimeout(sync, Math.min(new Date(want.v.until).getTime() - Date.now() + 50, 2 ** 31 - 1));
  if (busy) return;
  if (want && shown === want.v.id) glide(() => update(want));
  else if (want && shown) replace(want);
  else if (shown) leave();
  else if (want) enter(want);
}

// The end names the view, so a click that races a newer view can't end that one.
function end() {
  const v = activeView();
  if (!v) return;
  ended = keyOf(v);
  mutate((d) => { d.view = null; }, { type: 'view.end', viewId: v.id, startedAt: v.startedAt });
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
    shown = want.v.id;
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
  addEventListener('resize', fit);
  setInterval(sync, 30_000);   // cards that expire or come due
  sync();
}
