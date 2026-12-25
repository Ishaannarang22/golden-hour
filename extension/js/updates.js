// The updates on the right: what agents want seen without taking the middle. What is urgent stands on its own warm
// glass, the newest is open, and the rest wait as one quiet line each on a single sheet: click one to read it. New ones
// carry a dot until they have been looked at. What leaves can be looked back at under Earlier.
import { data, mutate, emit } from './store.js';
import { h, iconEl } from './ui.js';
import { keyed, setChildren, bodyOf, closeBtn, accentOf, brief, ago, calm, dismiss, openSheet, EASE } from './cards.js';
import { isLive, nameOf } from './frames.js';

const SHOWN = 5;
const ROOM = 420;              // the tallest an interface may be here
const RANK = { high: 0, normal: 1, low: 2 };
const SEEN = 'gh.seen';        // card id -> updatedAt the person has had on screen
const PAST = 'gh.past';        // the last cards that left, newest first: [{ card, at }]
const MAX_PAST = 30;
const els = new Map();
const opened = new Map();      // what the person opened or closed here: card id -> true or false
const fresh = new Set();       // cards with a dot
const read = (key, otherwise) => { try { return JSON.parse(localStorage.getItem(key)) || otherwise; } catch { return otherwise; } };
const save = (key, v) => { try { localStorage.setItem(key, JSON.stringify(v)); } catch { /* storage is full */ } };

let stackEl;
let sheet;      // the rows
let glass;      // what they scroll in
let head;
let more;
let all = false;        // every card, not only the first few
let past = false;       // looking back
let unfolded = false;   // on a small window, where the updates wait behind one button
let last = new Map();   // the cards of the last render
let first = true;
let seeing;

const id = (card) => `${card.id}|${card.updatedAt}`;
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const names = (cards) => [...new Set(cards.map((c) => c.agent))].slice(0, 3).join(', ').replace(/, ([^,]*)$/, ' and $1');

function isOpen(card, list) {
  if (opened.has(card.id)) return opened.get(card.id);
  if (card.size) return card.size === 'open';
  if (card.priority === 'high') return true;
  if (card.priority === 'low' && list.length > 1) return false;
  return list.length <= 2 || card === list.find((c) => c.priority !== 'high');
}

function row(card, open, host) {
  const says = brief(card);
  const title = card.title || (open || isLive(card) ? nameOf(card) : says) || card.agent;
  const more = isLive(card) || card.kind !== 'text' || says !== title || card.actions?.length || card.reply || card.link;
  const flip = () => { opened.set(card.id, !open); fresh.delete(id(card)); emit('data', data); };
  const bar = h('header', { class: more ? 'ac-flip' : '', ...(more && { role: 'button', tabindex: 0, 'aria-expanded': String(open), onclick: flip, onkeydown: (e) => { if (e.target === e.currentTarget && ['Enter', ' '].includes(e.key)) { e.preventDefault(); flip(); } } }) },
    h('span', { class: 'ac-mark' }, card.icon ? iconEl(card.icon) : ''),
    h('span', { class: 'ac-title' }, title),
    h('time', { class: 'ac-when', datetime: card.updatedAt, title: `${card.agent}, ${new Date(card.updatedAt).toLocaleString([], { weekday: 'long', hour: 'numeric', minute: '2-digit' })}` }, ago(card.updatedAt)),
    closeBtn(card));
  return h('article', { class: `acard up prio-${card.priority || 'normal'}${open ? ' open' : ''}${fresh.has(id(card)) ? ' fresh' : ''}${card.icon || (card.accent && card.accent !== 'none') ? ' marked' : ''}`, style: accentOf(card), 'data-id': card.id, onpointerenter: (e) => looked(card, e.currentTarget) },
    bar,
    ...(open ? [...bodyOf(card, { place: 'stack', room: ROOM }, host), card.title ? h('p', { class: 'ac-by' }, card.agent) : ''] : [card.title && says ? h('p', { class: 'ac-brief' }, says) : '']));
}
function looked(card, el) {
  if (!fresh.delete(id(card))) return;
  el.classList.remove('fresh');
}

// ---------- coming and going ----------
const animates = (el) => el.isConnected && !document.hidden && el.offsetParent;
function arrive(el) {
  if (!animates(el)) return;
  if (calm()) return void el.animate([{ opacity: 0 }, { opacity: 1 }], 420);
  const to = { height: `${el.offsetHeight}px`, paddingBlock: getComputedStyle(el).paddingBlock, opacity: 1, overflow: 'hidden' };
  el.animate([{ height: 0, paddingBlock: 0, opacity: 0, overflow: 'hidden' }, { ...to, opacity: 0, offset: 0.45 }, to], { duration: 620, easing: EASE });
}
function leave(el) {
  if (!animates(el)) return el.remove();
  el.classList.add('leaving');
  el.inert = true;
  const from = { height: `${el.offsetHeight}px`, paddingBlock: getComputedStyle(el).paddingBlock, opacity: 1, overflow: 'hidden' };
  el.animate(calm() ? [{ opacity: 1 }, { opacity: 0 }] : [from, { ...from, opacity: 0, offset: 0.4 }, { height: 0, paddingBlock: 0, opacity: 0, overflow: 'hidden' }], { duration: calm() ? 260 : 440, easing: EASE, fill: 'forwards' });
  setTimeout(() => el.remove(), calm() ? 270 : 450);
}
// Cards that change places glide to the new one.
function glide(change) {
  const cards = [...stackEl.querySelectorAll('.acard:not(.leaving)')];
  const was = cards.map((el) => el.getBoundingClientRect().top);
  change();
  if (calm() || document.hidden) return;
  cards.forEach((el, i) => {
    if (!el.isConnected || el.classList.contains('leaving')) return;
    const by = was[i] - el.getBoundingClientRect().top;
    if (Math.abs(by) > 2) el.animate([{ translate: `0 ${by}px` }, { translate: '0 0' }], { duration: 420, easing: EASE });
  });
}

// ---------- looking back ----------
const isUpdate = (c) => (c.place || 'stack') === 'stack';
function remember(gone) {
  if (!gone.length) return;
  const kept = gone.map((c) => {
    const { actions, reply, html, data: _, ...rest } = c;
    const light = isLive(c) || JSON.stringify(rest).length > 3000 ? { id: c.id, title: c.title, agent: c.agent, icon: c.icon, kind: 'text', text: (c.text || brief(c)).slice(0, 2000), updatedAt: c.updatedAt } : rest;
    return { card: light, at: Date.now() };
  });
  save(PAST, [...kept, ...read(PAST, [])].slice(0, MAX_PAST));
}
export const hasPast = () => read(PAST, []).length > 0;
export function lookBack(on = true) {
  past = on;
  unfolded = on || unfolded;
  emit('data', data);
}
function pastRows() {
  return read(PAST, []).map(({ card }) => h('article', { class: 'acard up past marked', style: accentOf(card) },
    h('header', { class: 'ac-flip', role: 'button', tabindex: 0, onclick: () => openSheet(card, true), onkeydown: (e) => { if (e.key === 'Enter') openSheet(card, true); } },
      h('span', { class: 'ac-mark' }, card.icon ? iconEl(card.icon) : ''), h('span', { class: 'ac-title' }, card.title || brief(card) || card.agent), h('time', { class: 'ac-when' }, ago(card.updatedAt))),
    card.title && brief(card) ? h('p', { class: 'ac-brief' }, brief(card)) : ''));
}

function clearAll() {
  const gone = [...last.values()].filter((c) => c.priority !== 'high' && c.dismissible !== false);
  mutate((d) => { d.cards = d.cards.filter((c) => !gone.some((g) => g.id === c.id)); });
  for (const c of gone) emit('op', { type: 'card.dismiss', cardId: c.id });
}

// ---------- drawing ----------
// Fades at the bottom while there is more to scroll to.
const edge = () => [stackEl, glass].forEach((el) => el.classList.toggle('more', el.scrollTop + el.clientHeight < el.scrollHeight - 4));
const text = (el, s) => { if (el.textContent !== s) el.textContent = s; };
export function renderUpdates(cards, atOnce) {
  const list = [...cards].sort((a, b) => (RANK[a.priority] ?? 1) - (RANK[b.priority] ?? 1) || new Date(b.updatedAt) - new Date(a.updatedAt));
  const seen = read(SEEN, {});
  for (const c of list) if (seen[c.id] !== c.updatedAt && last.get(c.id)?.updatedAt !== c.updatedAt) fresh.add(id(c));
  if (!first) remember([...last.values()].filter((c) => !(data.cards || []).some((x) => x.id === c.id && isUpdate(x))));
  last = new Map(list.map((c) => [c.id, c]));

  const shown = all ? list : list.slice(0, Math.max(SHOWN, list.filter((c) => c.priority === 'high').length));
  const rest = list.slice(shown.length);
  const make = (c) => { const open = isOpen(c, list); return keyed(c, (x, host) => row(x, open, host), els, `${open}${fresh.has(id(c))}${ago(c.updatedAt)}`); };
  const urgent = shown.filter((c) => c.priority === 'high');
  const quiet = shown.filter((c) => c.priority !== 'high');
  const known = new Set(els.keys());
  const off = first || atOnce ? (el) => el.remove() : leave;
  const news = list.filter((c) => fresh.has(id(c))).length;
  const back = hasPast();

  stackEl.hidden = !list.length && !past && ![...sheet.children, ...stackEl.children].some((el) => el.classList.contains('leaving'));
  stackEl.classList.toggle('many', past || list.length > 3);
  stackEl.classList.toggle('unfolded', unfolded);
  stackEl.classList.toggle('news', news > 0);
  text(head.count, past ? 'Earlier' : `${plural(list.length, 'update')}${news && news < list.length ? `, ${news} new` : ''}`);
  head.count.setAttribute('aria-expanded', String(unfolded));
  text(head.back, past ? 'Back' : 'Earlier');
  head.back.hidden = !past && !back;
  head.clear.hidden = past ? !back : list.every((c) => c.priority === 'high' || c.dismissible === false);
  text(more, all ? 'Show fewer' : `${rest.length} more from ${names(rest)}`);

  glide(() => {
    if (past) { els.clear(); sheet.replaceChildren(...(back ? pastRows() : [h('p', { class: 'up-none' }, 'Nothing earlier. Updates you dismiss are kept here.')])); }
    else { sheet.querySelectorAll('.past, .up-none').forEach((el) => el.remove()); setChildren(sheet, [...quiet.map(make), (rest.length || (all && list.length > SHOWN)) && more], off); }
    glass.hidden = !sheet.children.length;
    setChildren(stackEl, [head, ...(past ? [] : urgent.map(make)), glass], off);
    if (!first && !atOnce && !past) for (const c of shown) if (!known.has(c.id)) arrive(els.get(c.id).el);
  });
  for (const k of [...els.keys()]) if (!shown.some((c) => c.id === k)) els.delete(k);   // one that left and comes back starts anew
  for (const k of [...opened.keys()]) if (!last.has(k)) opened.delete(k);
  first = false;

  // On screen for a while means seen: no dot the next time a tab opens.
  clearTimeout(seeing);
  if (list.length) seeing = setTimeout(() => { if (!document.hidden && !stackEl.classList.contains('view-hide')) save(SEEN, Object.fromEntries([...last.values()].map((c) => [c.id, c.updatedAt]))); }, 4000);
}

export function initUpdates(app) {
  head = h('div', { class: 'up-head' });
  head.count = h('button', { class: 'up-count', onclick: () => { unfolded = !unfolded; if (!unfolded) past = false; emit('data', data); } });
  head.back = h('button', { onclick: () => { past = !past; emit('data', data); } });
  head.clear = h('button', { onclick: () => { if (past) { save(PAST, []); past = false; emit('data', data); } else clearAll(); } }, 'Clear');
  head.append(head.count, head.back, head.clear);
  more = h('button', { class: 'up-more', onclick: () => { all = !all; emit('data', data); } });
  sheet = h('div');
  glass = h('div', { class: 'up-sheet', hidden: true, onscroll: edge, onanimationend: edge }, sheet);
  stackEl = h('aside', { class: 'card-stack', 'aria-label': 'Updates', hidden: true, onscroll: edge }, head, glass);
  app.append(stackEl);
  const seen = new ResizeObserver(edge);
  seen.observe(stackEl);
  seen.observe(sheet);
}
