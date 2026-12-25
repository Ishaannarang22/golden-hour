// Free panels: cards an agent put anywhere on the screen, at any size (place: panel). The person can drag one by its top,
// size it by its corner and double-click its top to put it back; arrow keys do the same (with Shift, its size). Their
// spot is kept on the bridge and wins over the agent's. place.js keeps them on screen and off the clock.
import { data, mutate, on } from './store.js';
import { h } from './ui.js';
import { keyed, setChildren, cardEl } from './cards.js';
import { isLive, nameOf, noRoom } from './frames.js';
import { MARGIN, sizeOf, spotOf, boxOf, arrange, covers } from './place.js';

const HEAD = 34;   // a panel's own header, which its interface doesn't get
// What a panel never covers, and what it only covers when there is nowhere else. Read from the page each time.
const MIDDLE = '#clock-wrap, #greeting, .region.center > :not(.view, #clock-wrap, #greeting), .view-slot > .acard, .view-bar';
const OTHERS = '.region.top > div > *, .region.bottom > *, .card-stack, .gpanel, .ac-pills';
const cache = new Map();
let root;
let rerender;
let cards = [];
let folded = '';
const waits = new Map();
let held = '';    // the panel being dragged

const win = () => ({ width: innerWidth, height: innerHeight });
const boxFor = (c) => ({ ...c.box, ...data.spots?.[c.id] });
const roomFor = (c) => innerHeight - 2 * MARGIN - (c.title || !isLive(c) ? HEAD : 0) - 28;

function panelEl(card, host) {
  const box = boxFor(card);
  const el = cardEl(card, { place: 'panel', room: roomFor(card), fill: box.h != null, sized: soon }, host);
  el.classList.add('panel');
  el.classList.toggle('fixed', box.h != null);
  el.append(
    h('button', { class: 'pn-move', title: 'Drag to move. Double-click to put it back.', 'aria-label': `Move ${nameOf(card)}: arrow keys move it, with Shift they change its size` }),
    h('div', { class: 'pn-size', title: 'Drag to resize', 'aria-hidden': 'true' }));
  return el;
}

const rects = (sel) => [...document.querySelectorAll(sel)].filter((el) => !el.closest('.view-hide, .off, [hidden]'))
  .map((el) => el.getBoundingClientRect()).filter((r) => r.width > 1 && r.height > 1).map(({ left, top, right, bottom }) => ({ left, top, right, bottom }));
const pad = (n) => (r) => ({ left: r.left - n, top: r.top - n, right: r.right + n, bottom: r.bottom + n });
const middle = () => rects(MIDDLE).map(pad(8));

let queued;
const soon = () => { cancelAnimationFrame(queued); queued = requestAnimationFrame(layout); };
function layout() {
  if (!cards.length || held || document.body.matches('.focus-mode')) return;
  const w = win();
  const list = cards.map((c) => {
    const el = cache.get(c.id).el;
    const box = boxFor(c);
    const spot = data.spots?.[c.id];
    el.style.width = `${sizeOf(box, w).w}px`;
    el.style.height = box.h == null ? '' : `${sizeOf(box, w).h}px`;
    el.style.maxHeight = `${w.height - 2 * MARGIN}px`;
    el.classList.remove('folded');   // to be measured
    const size = { w: el.offsetWidth, h: el.offsetHeight };
    return { id: c.id, el, ...size, ...spotOf(box, size, w), mine: !!spot, over: !!spot?.over };
  }).sort((a, b) => b.mine - a.mine);
  const spots = arrange(list, { ...w, middle: middle(), others: rects(OTHERS) });
  for (const s of spots) {
    const { el } = list.find((p) => p.id === s.id);
    el.classList.toggle('folded', !!s.fold);
    clearTimeout(waits.get(s.id));
    if (s.fold) {   // told after a moment: pieces of the page may still be settling
      waits.set(s.id, setTimeout(() => el.isConnected && el.classList.contains('folded') && noRoom(el.querySelector('.ac-live'), `a ${innerWidth} x ${innerHeight} window has no room for ${el.offsetWidth} x ${el.offsetHeight} px clear of the clock, so it waits behind a button. Make it smaller`), 1500));
      continue;
    }
    el.style.left = `${s.left}px`;
    el.style.top = `${s.top}px`;
    if (!el.classList.contains('set')) requestAnimationFrame(() => el.classList.add('set'));   // from now on it glides when it has to move
  }
  const now = spots.filter((s) => s.fold).map((s) => s.id).join('|');
  if (now !== folded) { folded = now; rerender(); }   // one without room waits as a pill
}

// Gives back the cards that have no room in this window, so they can be shown as pills.
export function renderPanels(list) {
  cards = list;
  setChildren(root, list.map((c) => keyed(c, panelEl, cache, JSON.stringify(data.spots?.[c.id]) + innerHeight)));
  for (const id of [...cache.keys()]) if (!list.some((c) => c.id === id)) cache.delete(id);
  if (list.length) layout(); else folded = '';
  const no = folded.split('|');
  return list.filter((c) => no.includes(c.id));
}

// ---------- moving and sizing ----------
function keep(id, box) {
  mutate((d) => { d.spots = { ...d.spots }; if (box) d.spots[id] = box; else delete d.spots[id]; }, { type: 'card.place', cardId: id, box });
}
function settle(id, r, sized) {
  const box = { ...data.spots?.[id], ...(sized && { w: r.w, h: r.h }), ...boxOf(r, win()) };
  // Put over the clock on purpose: then it stays there.
  box.over = covers({ left: r.left, top: r.top, right: r.left + r.w, bottom: r.top + r.h }, middle()) || undefined;
  delete box.at;
  keep(id, box);
}
const within = (v, lo, hi) => Math.min(Math.max(v, lo), Math.max(lo, hi));
function start(e, el, sizing) {
  if (e.button !== 0) return;
  e.preventDefault();
  const { id } = el.dataset;
  const r = el.getBoundingClientRect();
  const at = { left: r.left, top: r.top, w: r.width, h: r.height };
  let moved = false;
  held = id;
  document.body.classList.add('moving-panel');   // frames would swallow the pointer
  el.classList.add('held');
  const move = (ev) => {
    const [dx, dy] = [ev.clientX - e.clientX, ev.clientY - e.clientY];
    if (!moved && Math.hypot(dx, dy) < 4) return;
    moved = true;
    if (sizing) {
      at.w = within(r.width + dx, 200, innerWidth - MARGIN - r.left);
      at.h = within(r.height + dy, 80, innerHeight - MARGIN - r.top);
      el.classList.add('fixed');
      Object.assign(el.style, { width: `${at.w}px`, height: `${at.h}px` });
    } else {
      at.left = within(r.left + dx, MARGIN, innerWidth - MARGIN - r.width);
      at.top = within(r.top + dy, MARGIN, innerHeight - MARGIN - r.height);
      Object.assign(el.style, { left: `${at.left}px`, top: `${at.top}px` });
    }
  };
  const up = () => {
    removeEventListener('pointermove', move);
    removeEventListener('pointerup', up);
    removeEventListener('pointercancel', up);
    document.body.classList.remove('moving-panel');
    el.classList.remove('held');
    held = '';
    if (moved) settle(id, at, sizing); else soon();
  };
  addEventListener('pointermove', move);
  addEventListener('pointerup', up);
  addEventListener('pointercancel', up);
}

export function initPanels(app, render) {
  rerender = render;
  root = h('div', { class: 'panels' });
  app.append(root);
  root.addEventListener('pointerdown', (e) => {
    const el = e.target.closest('.panel');
    if (e.target.closest('.pn-size')) start(e, el, true);
    else if (e.target.closest('.pn-move') || (e.target.closest('header') && !e.target.closest('button'))) start(e, el, false);
  });
  root.addEventListener('dblclick', (e) => { if (e.target.closest('.pn-move, header') && !e.target.closest('.ac-x')) keep(e.target.closest('.panel').dataset.id, null); });
  root.addEventListener('keydown', (e) => {
    const by = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    if (!by || !e.target.matches('.pn-move')) return;
    e.preventDefault();
    const el = e.target.closest('.panel');
    const r = el.getBoundingClientRect();
    const [dx, dy] = by.map((n) => n * 24);
    const at = e.shiftKey ? { left: r.left, top: r.top, w: within(r.width + dx, 200, innerWidth - MARGIN - r.left), h: within(r.height + dy, 80, innerHeight - MARGIN - r.top) }
      : { left: within(r.left + dx, MARGIN, innerWidth - MARGIN - r.width), top: within(r.top + dy, MARGIN, innerHeight - MARGIN - r.height), w: r.width, h: r.height };
    settle(el.dataset.id, at, e.shiftKey);
    root.querySelector(`[data-id="${CSS.escape(el.dataset.id)}"] .pn-move`)?.focus();
  });
  addEventListener('resize', soon);
  on('settings', () => queueMicrotask(soon));
  // The clock, the greeting and the other pieces change size as the day goes on.
  const seen = new ResizeObserver(soon);
  document.querySelectorAll('#clock-wrap, #greeting, .region.center, .card-stack').forEach((el) => seen.observe(el));
}
