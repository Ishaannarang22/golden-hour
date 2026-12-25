// Agent cards: whatever your agents put on the dashboard, in place: updates on the right (updates.js), free panels
// (panels.js), the center, tiles, and pills that open over the page. Interfaces an agent wrote (kind html and design)
// are drawn in sandboxed frames (frames.js).
import { settings, data, mutate, on } from './store.js';
import { h, iconEl, escapeHtml, toast, setOpen } from './ui.js';
import { applyPatch } from './patch.js';
import { isLive, designOf, liveEl, update, initFrames } from './frames.js';
import { initUpdates, renderUpdates } from './updates.js';
import { initPanels, renderPanels } from './panels.js';

const PALETTE = { sage: 'var(--accent-sage)', sun: 'var(--accent-sun)', sky: 'var(--accent-sky)', rose: 'var(--accent-rose)', sand: 'var(--accent-sand)' };
const SERIES = ['#cde4d2', '#f3c58f', '#a9cbe0'];
const rendered = new Map();   // id -> { el, sig }
let away = new Set();         // ids of the cards a view is showing (views.js)
let tilesEl;
let centerEl;
let pillsEl;
let sheetEl;

// ---------- helpers ----------
export function visible(c) {
  const now = Date.now();
  if (c.showAt && new Date(c.showAt).getTime() > now) return false;
  if (c.expiresAt && new Date(c.expiresAt).getTime() <= now) return false;
  if (settings.agents.hidden.includes(c.agent)) return false;
  if (isLive(c) && !settings.agents.allowHtml && !(c.kind === 'design' && designOf(c)?.ready)) return false;
  return true;
}

export function md(text) {
  const inline = (s) => escapeHtml(s)
    .replace(/\*\*(.+?)\*\*/g, '<b>$1</b>')
    .replace(/\*(.+?)\*/g, '<i>$1</i>')
    .replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>');
  const lines = String(text || '').split('\n');
  let html = '';
  let inList = false;
  for (const l of lines) {
    if (/^\s*[-*] /.test(l)) { if (!inList) { html += '<ul>'; inList = true; } html += `<li>${inline(l.replace(/^\s*[-*] /, ''))}</li>`; continue; }
    if (inList) { html += '</ul>'; inList = false; }
    html += l.trim() ? `<p>${inline(l)}</p>` : '';
  }
  return html + (inList ? '</ul>' : '');
}

// What a card says in one line: its own text, or the gist of what it holds.
export function brief(card) {
  if (card.text) return card.text.split('\n').find((l) => l.trim())?.replace(/^\s*[-*#]+ /, '').replace(/\*+/g, '').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1') || '';
  const items = card.items || [];
  switch (card.kind) {
    case 'list': return items.some((i) => i.done != null) ? `${items.filter((i) => i.done).length} of ${items.length} done` : items.map((i) => i.text).join(', ');
    case 'stat': return [`${card.value ?? ''}${card.unit || ''}`, card.label, card.delta].filter(Boolean).join(' ');
    case 'progress': return `${card.value ?? 0} of ${card.max || 100}${card.label ? `, ${card.label}` : ''}`;
    case 'table': return `${card.rows?.length || 0} rows`;
    case 'board': return (card.columns || []).map((c) => `${c.title} ${c.items?.length || 0}`).join(', ');
    default: return '';
  }
}
export function ago(iso, now = Date.now()) {
  const min = Math.round((now - new Date(iso).getTime()) / 60_000);
  if (!(min >= 1)) return 'now';
  if (min < 60) return `${min} min`;
  if (min < 60 * 20) return `${Math.round(min / 60)} h`;
  return new Date(iso).toLocaleDateString([], min < 60 * 24 * 6 ? { weekday: 'short' } : { month: 'short', day: 'numeric' });
}

export function send(card, ev) {
  mutate((d) => {
    const c = d.cards?.find((x) => x.id === card.id);
    if (!c) return;
    if (ev.eventType === 'check') { const it = c.items?.find((i) => i.id === ev.itemId); if (it) it.done = ev.value; }
    if (ev.eventType === 'action' && c.removeOnAction) d.cards = d.cards.filter((x) => x.id !== card.id);
    // Shown on the card until its agent changes it, so the person sees the answer went through.
    if (['action', 'reply'].includes(ev.eventType)) c.answered = { type: ev.eventType, say: ev.eventType === 'reply' ? ev.value : card.actions?.find((a) => a.id === ev.action)?.label || '', at: new Date().toISOString() };
  }, { type: 'card.event', cardId: card.id, ...ev });
}
export function dismiss(card) {
  mutate((d) => { d.cards = (d.cards || []).filter((x) => x.id !== card.id); }, { type: 'card.dismiss', cardId: card.id });
}

// Puts exactly these nodes in parent, in order, touching only what has to move (a frame that moves the old way starts over).
export function setChildren(parent, nodes, leave = (el) => el.remove()) {
  const next = nodes.filter(Boolean);
  for (const el of [...parent.children]) if (!next.includes(el) && !el.classList.contains('leaving')) leave(el);
  let at = parent.firstElementChild;
  for (const el of next) {
    while (at && at !== el && at.classList.contains('leaving')) at = at.nextElementSibling;
    if (at === el) at = at.nextElementSibling;
    else if (el.isConnected && parent.isConnected && parent.moveBefore) parent.moveBefore(el, at);
    else parent.insertBefore(el, at);
  }
}

// ---------- kinds ----------
function chartSvg(chart) {
  const labels = chart.labels || [];
  const series = (chart.series || []).slice(0, 3);
  const all = series.flatMap((s) => s.values || []).map(Number).filter((n) => !Number.isNaN(n));
  const max = Math.max(1, ...all);
  const W = 300; const H = 120; const pad = 4;
  const n = Math.max(labels.length, ...series.map((s) => s.values?.length || 0));
  let body = '';
  if (chart.type === 'line') {
    series.forEach((s, si) => {
      const pts = (s.values || []).map((v, i) => `${pad + (i * (W - 2 * pad)) / Math.max(1, n - 1)},${H - pad - (Number(v) / max) * (H - 2 * pad)}`).join(' ');
      body += `<polyline points="${pts}" fill="none" stroke="${SERIES[si]}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>`;
    });
  } else {
    const groupW = (W - 2 * pad) / Math.max(1, n);
    const barW = Math.max(2, (groupW * 0.7) / Math.max(1, series.length));
    series.forEach((s, si) => (s.values || []).forEach((v, i) => {
      const bh = (Number(v) / max) * (H - 2 * pad);
      body += `<rect x="${pad + i * groupW + groupW * 0.15 + si * barW}" y="${H - pad - bh}" width="${barW - 1}" height="${bh}" rx="2" fill="${SERIES[si]}"><title>${escapeHtml(`${labels[i] ?? ''} ${s.name ?? ''}: ${v}`)}</title></rect>`;
    }));
  }
  const legend = series.length > 1 ? `<div class="ac-legend">${series.map((s, i) => `<span><i style="background:${SERIES[i]}"></i>${escapeHtml(s.name || '')}</span>`).join('')}</div>` : '';
  const axis = labels.length ? `<div class="ac-axis">${labels.map((l) => `<span>${escapeHtml(String(l))}</span>`).join('')}</div>` : '';
  return h('div', { class: 'ac-chart', html: `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none">${body}</svg>${axis}${legend}` });
}

// Agent text in tables and boards is only ever set as text (h() makes text nodes), never as HTML.
const NUM = /^[-+\u2212]?[$\u20ac\u00a3\u00a5]?\d[\d,.]*\s?(%|[kKmMbB])?$/;
function tableEl(card) {
  const cols = card.columns || [];
  const rows = card.rows || [];
  const num = cols.map((_, j) => rows.some((r) => r[j] != null && r[j] !== '') && rows.every((r) => r[j] == null || r[j] === '' || NUM.test(String(r[j]).trim())));
  const cell = (tag, j, text) => h(tag, { class: num[j] ? 'num' : '' }, text ?? '');
  const wrap = h('div', { class: 'ac-table-wrap', onscroll: () => edge(wrap) }, h('table', { class: 'ac-table' },
    h('thead', {}, h('tr', {}, ...cols.map((c, j) => cell('th', j, c)))),
    h('tbody', {}, ...rows.map((r, i) => h('tr', { style: { '--i': i } }, ...cols.map((_, j) => cell('td', j, r[j])))))));
  const seen = new ResizeObserver(() => edge(wrap));
  seen.observe(wrap);
  seen.observe(wrap.firstChild);   // the table grows when its font arrives
  return wrap;
}
// A table wider than its card scrolls sideways; its far edge fades while there is more to see.
const edge = (wrap) => wrap.classList.toggle('more', wrap.scrollLeft + wrap.clientWidth < wrap.scrollWidth - 1);

function boardEl(card) {
  const cols = card.columns || [];
  const pick = (col, ci, it, ii, btn) => {
    btn.classList.remove('sent');
    void btn.offsetWidth;
    btn.classList.add('sent');
    send(card, { eventType: 'click', columnId: String(col.id ?? ci), itemId: String(it.id ?? ii) });
  };
  return h('div', { class: 'ac-board' }, h('div', { class: 'ac-cols', style: { '--cols': cols.length } }, ...cols.map((col, ci) => {
    const items = col.items || [];
    return h('section', { class: 'ac-col' },
      h('header', {}, h('span', { class: 'ac-col-title' }, col.title ?? ''), h('span', { class: 'ac-count' }, items.length)),
      h('ul', {}, ...items.map((it, ii) => h('li', {}, h('button', { class: 'ac-item', style: { '--i': ci + ii }, onclick: (e) => pick(col, ci, it, ii, e.currentTarget) },
        h('span', {}, it.text ?? ''), it.sub ? h('span', { class: 'ac-sub' }, it.sub) : ''))),
      items.length ? '' : h('li', { class: 'ac-empty' })));
  })));
}

// how: where an html or design card is ({ place, fill, room }, see liveEl). host: the frame it already has, which stays
// where it is and takes the change in place; an .ac-slot marks its spot (see morph).
function content(card, how, host) {
  switch (card.kind) {
    case 'table': return tableEl(card);
    case 'board': return boardEl(card);
    case 'list': return h('ul', { class: 'ac-list' }, ...(card.items || []).map((it) => {
      const hasCheck = it.done != null;
      const check = hasCheck ? h('button', { class: `check ${it.done ? 'on' : ''}`, onclick: () => send(card, { eventType: 'check', itemId: it.id, value: !it.done }) }, iconEl('check')) : '';
      return h('li', { class: it.done ? 'done' : '' }, check, h('div', {}, h('div', {}, it.text), it.sub ? h('div', { class: 'ac-sub' }, it.sub) : ''));
    }));
    case 'stat': return h('div', { class: 'ac-stat' }, h('span', { class: 'ac-big' }, `${card.value ?? ''}${card.unit || ''}`),
      card.delta ? h('span', { class: `ac-delta ${String(card.delta).startsWith('-') ? 'down' : 'up'}` }, card.delta) : '',
      card.label ? h('div', { class: 'ac-sub' }, card.label) : '');
    case 'progress': {
      const pct = Math.max(0, Math.min(100, (Number(card.value) / Number(card.max || 100)) * 100));
      return h('div', { class: 'ac-progress' }, h('div', { class: 'ac-between' }, h('span', {}, card.label || ''), h('span', {}, `${card.value}/${card.max || 100}`)),
        h('div', { class: 'gh-bar' }, h('span', { style: { width: `${pct}%` } })));
    }
    case 'chart': return chartSvg(card.chart || {});
    case 'html': case 'design':
      if (!host) return liveEl(card, how);
      update(host, card, how);
      return h('i', { class: 'ac-slot' });
    default: return h('div', { class: 'ac-text', html: md(card.text) });
  }
}

export const closeBtn = (card, onclick) => (card.dismissible === false ? '' : h('button', { class: 'icon-btn ac-x', title: 'Dismiss', onclick: onclick || ((e) => { e.stopPropagation(); dismiss(card); }) }, iconEl('close')));
export const accentOf = (card) => ({ '--accent': PALETTE[card.accent] || 'currentColor' });

// Everything under the header: what the card holds, its link, its buttons and a reply line, or what the person answered.
export function bodyOf(card, how, host) {
  const { answered } = card;
  const reply = () => {
    const input = h('input', { class: 'field', placeholder: card.reply.placeholder || 'Reply', 'aria-label': `Reply to ${card.agent}` });
    const go = () => { if (input.value.trim()) { send(card, { eventType: 'reply', value: input.value.trim() }); toast(`Sent to ${card.agent}`); } };
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing) go(); });
    return h('div', { class: 'ac-reply' }, input, h('button', { class: 'icon-btn', title: 'Send', onclick: go }, iconEl('next')));
  };
  return [
    content(card, how, host),
    card.link?.url && /^(https?|mailto):/i.test(card.link.url) ? h('a', { class: 'ac-link', href: card.link.url, target: '_blank', rel: 'noopener' }, card.link.label || 'Open', iconEl('external')) : '',
    answered && (card.reply || card.actions?.length) ? h('div', { class: 'ac-answered' }, iconEl('check'), h('span', {}, answered.say ? (answered.type === 'reply' ? `You said: ${answered.say}` : answered.say) : 'Sent')) : '',
    card.actions?.length && answered?.type !== 'action' ? h('div', { class: 'ac-actions' }, ...card.actions.map((a) => h('button', {
      class: `btn ${a.style === 'primary' ? 'primary' : a.style === 'danger' ? 'danger' : ''}`,
      onclick: () => { send(card, { eventType: 'action', action: a.id }); toast(`${a.label}: sent to ${card.agent}`); },
    }, a.label))) : '',
    card.reply && !answered ? reply() : '',
  ];
}

// A card with its header. An interface without a title has its own heading, so it gets the whole card and its
// sender and close button only show on hover.
export function cardEl(card, how = {}, host) {
  const bare = isLive(card) && !card.title;
  return h('article', { class: `acard prio-${card.priority || 'normal'}${bare ? ' bare' : ''}${isLive(card) && card.surface === 'clear' ? ' clear' : ''}`, style: accentOf(card), 'data-id': card.id },
    h('header', {},
      card.icon && !bare ? iconEl(card.icon) : '',
      h('span', { class: 'ac-title' }, card.title || ''),
      h('span', { class: 'ac-agent' }, card.agent),
      closeBtn(card)),
    ...bodyOf(card, how, host));
}

function tileEl(card) {
  return h('div', { class: 'tile w-tile agent-tile', 'data-id': card.id, title: [card.title, card.agent].filter(Boolean).join(', ') },
    h('span', { class: 'big' }, `${card.value ?? card.text ?? ''}${card.unit || ''}`), card.label || card.title || '');
}

// Reduce motion and low performance turn card (and view) motion into plain fades (body.fades, set in appearance.js).
export const calm = () => document.body.classList.contains('fades');

// A card that changes while on screen keeps its place: the old content fades out over the new one
// and the card eases to its new height, instead of jumping. It takes all of the new card's attributes
// (a tile's tooltip, say) but keeps the classes of a fade it is in the middle of.
const MOTION = ['view-piece', 'view-hide', 'leaving'];
export const EASE = 'cubic-bezier(0.22, 0.7, 0.18, 1)';
function morph(el, next) {
  const from = el.offsetHeight;
  const typed = el.querySelector('.ac-reply input');
  const held = MOTION.filter((c) => el.classList.contains(c));
  for (const { name } of [...el.attributes]) if (!next.hasAttribute(name)) el.removeAttribute(name);
  for (const { name, value } of next.attributes) el.setAttribute(name, value);
  const slot = next.querySelector(':scope > .ac-slot');
  if (slot) {   // its frame stays exactly where it is; everything around it is new
    const host = el.querySelector(':scope > .ac-live');
    const kids = [...next.childNodes];
    for (const n of [...el.childNodes]) if (n !== host) n.remove();
    host.before(...kids.slice(0, kids.indexOf(slot)));
    host.after(...kids.slice(kids.indexOf(slot) + 1));
    el.classList.add(...held);
  } else {
    const ghost = !el.querySelector('iframe') && h('div', { class: 'ac-ghost', 'aria-hidden': 'true' }, ...el.childNodes);
    el.classList.add('swap', ...held);
    el.replaceChildren(...next.childNodes, ghost || '');
    if (ghost) setTimeout(() => ghost.remove(), 450);
  }
  // An answer the person was still writing stays.
  const now = el.querySelector(':scope > .ac-reply input');
  if (typed?.value && now) { now.value = typed.value; if (typed.dataset.focused) now.focus(); }
  if (!calm() && el.offsetHeight !== from) el.animate([{ height: `${from}px`, overflow: 'hidden' }, { height: `${el.offsetHeight}px`, overflow: 'hidden' }], { duration: 380, easing: EASE });
}

// Reuse an element when its card hasn't changed; change it in place when it has, so frames keep what they show.
// make(card, host) builds it; `extra` is anything else the element depends on.
export function keyed(card, make, cache = rendered, extra = '') {
  const sig = JSON.stringify(card) + (card.kind === 'design' ? designOf(card)?.version : '') + extra;
  const prev = cache.get(card.id);
  if (prev && prev.sig === sig) return prev.el;
  const shown = prev?.el.isConnected && !prev.el.classList.contains('leaving') && prev.el;
  const el = make(card, isLive(card) && shown ? shown.querySelector(':scope > .ac-live') : null);
  if (shown && shown.tagName === el.tagName) { morph(shown, el); cache.set(card.id, { el: shown, sig }); return shown; }
  cache.set(card.id, { el, sig });
  return el;
}

// ---------- regions ----------
// Cards shown in a view leave their usual place while it lasts.
export function setAway(ids) {
  away = ids;
  render(true);
}

// `at once`: cards that go to a view or come back from one don't also play leaving here.
function render(atOnce) {
  const cards = (data.cards || []).filter((c) => visible(c) && !away.has(c.id));
  const by = (p) => cards.filter((c) => (c.place || 'stack') === p);
  renderUpdates(by('stack'), atOnce === true);
  const folded = renderPanels(by('panel'));

  setChildren(tilesEl, by('tile').map((c) => keyed(c, tileEl)));

  const center = by('center').sort((a, b) => new Date(b.updatedAt) - new Date(a.updatedAt))[0];
  setChildren(centerEl, [center && keyed(center, (c, host) => cardEl(c, { place: 'center', room: Math.round(innerHeight * 0.46) }, host))]);
  document.querySelector('.below-wrap')?.classList.toggle('has-center', !!center);
  centerEl.hidden = !center;

  const overlays = [...by('overlay'), ...folded];
  setChildren(pillsEl, overlays.map((c) => keyed(c, pillEl, pills)));
  if (!sheetEl.hidden) {
    const open = overlays.find((c) => c.id === sheetEl.dataset.id);
    if (open) setChildren(sheetEl.querySelector('.sheet-body'), [keyed(open, sheetCard, sheets)]);
    else if (sheetEl.classList.contains('open') && !sheetEl.dataset.past) closeSheet();
  }

  for (const id of [...rendered.keys()]) if (!cards.some((c) => c.id === id)) rendered.delete(id);
}
const pills = new Map();
const sheets = new Map();
const pillEl = (c) => h('button', { class: 'pill-btn ac-pill', 'data-id': c.id, style: accentOf(c), title: c.agent, onclick: () => openSheet(data.cards.find((x) => x.id === c.id) || c) }, iconEl(c.icon || 'board'), c.title || c.agent);
const sheetCard = (c, host) => cardEl({ ...c, surface: undefined }, { place: 'overlay', room: Math.round(innerHeight * 0.86) - 90 }, host);

// `past`: a card that is gone, opened to look back at. Nothing on it can be pressed.
export function openSheet(card, past = false) {
  sheets.clear();
  sheetEl.dataset.id = card.id;
  sheetEl.dataset.past = past ? '1' : '';
  const el = keyed(card, sheetCard, sheets);
  if (past) el.querySelector(':scope > .ac-x, header .ac-x')?.remove();
  sheetEl.querySelector('.sheet-body').replaceChildren(el);
  setOpen(sheetEl, true);
}
function closeSheet() {
  setOpen(sheetEl, false);
  setTimeout(() => { if (sheetEl.hidden) { sheetEl.querySelector('.sheet-body').replaceChildren(); sheets.clear(); } }, 500);   // its frame gives its memory back
}

export function initCards() {
  tilesEl = h('div', { class: 'agent-tiles' });
  centerEl = h('div', { class: 'center-card' });
  pillsEl = h('div', { class: 'ac-pills' });
  sheetEl = h('div', { class: 'ac-sheet', hidden: true },
    h('div', { class: 'sheet-inner' }, h('button', { class: 'icon-btn sheet-close', title: 'Close', onclick: closeSheet }, iconEl('close')), h('div', { class: 'sheet-body' })));
  const app = document.getElementById('app');
  initUpdates(app);
  initPanels(app, render);
  app.append(pillsEl);
  document.body.append(sheetEl);
  document.querySelector('.top-right').prepend(tilesEl);
  document.querySelector('.below-wrap')?.after(centerEl);
  sheetEl.addEventListener('click', (e) => { if (e.target === sheetEl) closeSheet(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !sheetEl.hidden) closeSheet(); });
  document.addEventListener('focusin', (e) => { if (e.target.matches('.ac-reply input')) e.target.dataset.focused = '1'; });
  document.addEventListener('focusout', (e) => { if (e.target.matches?.('.ac-reply input') && e.target.isConnected) delete e.target.dataset.focused; });

  initFrames({
    send(card, ev) { send(card, ev); toast(`Sent to ${card.agent}`); },
    // The change shows here at once and goes to the agent; one that doesn't fit the data is an error in the design.
    change(card, patch) {
      const c = data.cards.find((x) => x.id === card.id);
      if (!c) return;
      const next = applyPatch(c.data, patch);
      mutate(() => { c.data = next; }, { type: 'card.data', cardId: c.id, patch });
    },
    escape: () => { if (!sheetEl.hidden) closeSheet(); },
  });

  render();
  on('data', render);
  on('settings', render);
  setInterval(render, 30_000);   // showAt, expiresAt and how long ago
}
