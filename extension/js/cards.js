// Agent cards: whatever your agents put on the dashboard, rendered in place (stack, center, tile, overlay).
// HTML cards run in a sandboxed frame (card.html) with the design kit loaded.
import { settings, data, mutate, on } from './store.js';
import { h, iconEl, escapeHtml, toast, setOpen } from './ui.js';

const PALETTE = { sage: '#8fb39a', sun: '#f3c58f', sky: '#a9cbe0', rose: '#f3a5a5', sand: '#d9c7a7' };
const SERIES = ['#cde4d2', '#f3c58f', '#a9cbe0'];
const rendered = new Map();   // id -> { el, sig }
let away = new Set();         // ids of the cards a view is showing (views.js)
let stackEl;
let tilesEl;
let centerEl;
let pillsEl;
let sheetEl;
let expanded = false;
const moreBtn = h('button', { class: 'chip ac-more', onclick: () => { expanded = !expanded; render(); } });
let kitCss = '';
let frameDoc = '';
fetch('css/kit.css').then((r) => r.text()).then((t) => { kitCss = t; }).catch(() => {});
// In the extension, card.html is a registered sandbox page. On the bridge page, sandboxed frames can't load
// documents from the local server, so the same page is inlined with srcdoc.
const inExtension = location.protocol === 'chrome-extension:';
const lightTheme = () => document.body.classList.contains('theme-light');
if (!inExtension) fetch('card.html').then((r) => r.text()).then((t) => { frameDoc = t; render(); }).catch(() => {});

// ---------- helpers ----------
export function visible(c) {
  const now = Date.now();
  if (c.showAt && new Date(c.showAt).getTime() > now) return false;
  if (c.expiresAt && new Date(c.expiresAt).getTime() <= now) return false;
  if (settings.agents.hidden.includes(c.agent)) return false;
  if (c.kind === 'html' && !settings.agents.allowHtml) return false;
  return true;
}

function md(text) {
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

function send(card, ev) {
  mutate((d) => {
    const c = d.cards?.find((x) => x.id === card.id);
    if (c && ev.eventType === 'check') { const it = c.items?.find((i) => i.id === ev.itemId); if (it) it.done = ev.value; }
    if (c && ev.eventType === 'action' && c.removeOnAction) d.cards = d.cards.filter((x) => x.id !== card.id);
  }, { type: 'card.event', cardId: card.id, ...ev });
}
function dismiss(card, el) {
  el?.classList.add('leaving');
  setTimeout(() => mutate((d) => { d.cards = (d.cards || []).filter((x) => x.id !== card.id); }, { type: 'card.dismiss', cardId: card.id }), el ? 260 : 0);
}

function setChildren(parent, nodes) {
  const next = nodes.filter(Boolean);
  const same = next.length === parent.children.length && next.every((n, i) => parent.children[i] === n);
  if (same) return;
  const top = parent.scrollTop;
  parent.replaceChildren(...next);
  parent.scrollTop = top;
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

function htmlFrame(card) {
  const iframe = h('iframe', { class: 'ac-frame', sandbox: 'allow-scripts allow-popups allow-popups-to-escape-sandbox', title: card.title || 'Agent card' });
  if (inExtension) iframe.src = 'card.html';
  else if (frameDoc) iframe.srcdoc = frameDoc;
  else return h('div', { class: 'ac-sub' }, 'Loading\u2026');
  if (card.height) iframe.style.height = `${card.height}px`;
  return iframe;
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

function content(card) {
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
    case 'html': return htmlFrame(card);
    default: return h('div', { class: 'ac-text', html: md(card.text) });
  }
}

export function cardEl(card, { compact = false } = {}) {
  const accent = PALETTE[card.accent] || 'transparent';
  const reply = card.reply ? (() => {
    const input = h('input', { class: 'field', placeholder: card.reply.placeholder || 'Reply' });
    input.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' || !input.value.trim()) return;
      send(card, { eventType: 'reply', value: input.value.trim() });
      input.value = '';
      toast(`Sent to ${card.agent}`);
    });
    return h('div', { class: 'ac-reply' }, input);
  })() : '';
  return h('article', { class: `acard prio-${card.priority || 'normal'} ${compact ? 'compact' : ''}`, style: { '--accent': accent }, 'data-id': card.id },
    h('header', {},
      card.icon ? iconEl(card.icon) : '',
      h('span', { class: 'ac-title' }, card.title || ''),
      h('span', { class: 'ac-agent' }, card.agent),
      card.dismissible !== false ? h('button', { class: 'icon-btn ac-x', title: 'Dismiss', onclick: (e) => dismiss(card, e.currentTarget.closest('.acard')) }, iconEl('close')) : ''),
    content(card),
    card.link?.url ? h('a', { class: 'ac-link', href: card.link.url, target: '_blank', rel: 'noopener' }, card.link.label || 'Open', iconEl('external')) : '',
    card.actions?.length ? h('div', { class: 'ac-actions' }, ...card.actions.map((a) => h('button', {
      class: `btn ${a.style === 'primary' ? 'primary' : a.style === 'danger' ? 'danger' : ''}`,
      onclick: () => { send(card, { eventType: 'action', action: a.id }); toast(`${a.label} → ${card.agent}`); },
    }, a.label))) : '',
    reply);
}

function tileEl(card) {
  return h('div', { class: 'tile w-tile agent-tile', 'data-id': card.id, title: `${card.title || ''} · ${card.agent}` },
    h('span', { class: 'big' }, `${card.value ?? card.text ?? ''}${card.unit || ''}`), card.label || card.title || '');
}

// Reduce motion and low performance turn card (and view) motion into plain fades (body.fades, set in appearance.js).
const calm = () => document.body.classList.contains('fades');

// A card that changes while on screen keeps its place: the old content fades out over the new one
// and the card eases to its new height, instead of jumping. It takes all of the new card's attributes
// (a tile's tooltip, say) but keeps the classes of a fade it is in the middle of.
const MOTION = ['view-piece', 'view-hide', 'leaving'];
function morph(el, next) {
  const from = el.offsetHeight;
  const ghost = !el.querySelector('iframe') && h('div', { class: 'ac-ghost', 'aria-hidden': 'true' }, ...el.childNodes);
  const held = MOTION.filter((c) => el.classList.contains(c));
  for (const { name } of [...el.attributes]) if (!next.hasAttribute(name)) el.removeAttribute(name);
  for (const { name, value } of next.attributes) el.setAttribute(name, value);
  el.classList.add('swap', ...held);
  el.replaceChildren(...next.childNodes, ghost || '');
  if (ghost) setTimeout(() => ghost.remove(), 450);
  if (!calm() && el.offsetHeight !== from) el.animate([{ height: `${from}px`, overflow: 'hidden' }, { height: `${el.offsetHeight}px`, overflow: 'hidden' }], { duration: 380, easing: 'cubic-bezier(0.22, 0.7, 0.18, 1)' });
}

// Reuse an element when its card hasn't changed, so HTML frames keep their state; morph it when it has.
export function keyed(card, make, cache = rendered) {
  const sig = JSON.stringify(card) + (card.kind === 'html' && !inExtension ? String(!!frameDoc) : '');
  const prev = cache.get(card.id);
  if (prev && prev.sig === sig) return prev.el;
  const el = make(card);
  if (prev?.el.isConnected && prev.el.tagName === el.tagName) { morph(prev.el, el); cache.set(card.id, { el: prev.el, sig }); return prev.el; }
  cache.set(card.id, { el, sig });
  return el;
}

// ---------- regions ----------
// Cards shown in a view leave their usual place while it lasts.
export function setAway(ids) {
  away = ids;
  render();
}

export function render() {
  const cards = (data.cards || []).filter((c) => visible(c) && !away.has(c.id));
  const by = (p) => cards.filter((c) => (c.place || 'stack') === p);
  const rank = { high: 0, normal: 1, low: 2 };
  const stack = by('stack').sort((a, b) => rank[a.priority || 'normal'] - rank[b.priority || 'normal'] || new Date(b.updatedAt) - new Date(a.updatedAt));
  const shown = expanded ? stack : stack.slice(0, 3);
  moreBtn.textContent = expanded ? 'Show less' : `+${stack.length - 3} more`;
  setChildren(stackEl, [...shown.map((c) => keyed(c, cardEl)), stack.length > 3 && moreBtn]);
  stackEl.hidden = !stack.length;

  tilesEl.replaceChildren(...by('tile').map((c) => keyed(c, tileEl)));

  const center = by('center').sort((a, b) => new Date(b.updatedAt) - new Date(a.updatedAt))[0];
  setChildren(centerEl, [center && keyed(center, (c) => cardEl(c))]);
  document.querySelector('.below-wrap')?.classList.toggle('has-center', !!center);
  centerEl.hidden = !center;

  const overlays = by('overlay');
  pillsEl.replaceChildren(...overlays.map((c) => h('button', { class: 'pill-btn ac-pill', 'data-id': c.id, onclick: () => openSheet(c) }, iconEl(c.icon || 'board'), `${c.agent}: ${c.title || 'Open'}`)));
  if (!sheetEl.hidden) {
    const open = overlays.find((c) => c.id === sheetEl.dataset.id);
    if (open) setChildren(sheetEl.querySelector('.sheet-body'), [keyed(open, (c) => cardEl(c))]);
    else setOpen(sheetEl, false);
  }

  for (const id of [...rendered.keys()]) if (!cards.some((c) => c.id === id)) rendered.delete(id);
}

function openSheet(card) {
  sheetEl.dataset.id = card.id;
  sheetEl.querySelector('.sheet-body').replaceChildren(keyed(card, (c) => cardEl(c)));
  setOpen(sheetEl, true);
}

export function initCards() {
  stackEl = h('aside', { class: 'card-stack', hidden: true });
  tilesEl = h('div', { class: 'agent-tiles' });
  centerEl = h('div', { class: 'center-card' });
  pillsEl = h('div', { class: 'ac-pills' });
  sheetEl = h('div', { class: 'ac-sheet', hidden: true },
    h('div', { class: 'sheet-inner' }, h('button', { class: 'icon-btn sheet-close', title: 'Close', onclick: () => setOpen(sheetEl, false) }, iconEl('close')), h('div', { class: 'sheet-body' })));
  document.getElementById('app').append(stackEl, pillsEl);
  document.body.append(sheetEl);
  document.querySelector('.top-right').prepend(tilesEl);
  document.querySelector('.below-wrap')?.after(centerEl);
  sheetEl.addEventListener('click', (e) => { if (e.target === sheetEl) setOpen(sheetEl, false); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !sheetEl.hidden) setOpen(sheetEl, false); });

  // Messages from sandboxed HTML cards, wherever the card is (stack, center, sheet or a view). The frame is found
  // on the page, not on load: in the extension its first message can come before its load event.
  addEventListener('message', (e) => {
    const iframe = [...document.querySelectorAll('iframe.ac-frame')].find((x) => x.contentWindow === e.source);
    const card = iframe && (data.cards || []).find((c) => c.id === iframe.closest('.acard')?.dataset.id);
    if (!card) return;
    const msg = e.data || {};
    if (msg.type === 'gh-ready') e.source.postMessage({ type: 'gh-render', cardId: card.id, html: card.html, css: kitCss, light: lightTheme() }, '*');
    if (msg.type === 'gh-size' && !card.height) iframe.style.height = `${Math.min(msg.height + 2, card.place === 'overlay' ? 2000 : 420)}px`;
    if (msg.type === 'gh-action') { send(card, { eventType: 'action', action: msg.action, value: msg.value }); toast(`Sent to ${card.agent}`); }
  });

  // Frames follow the theme as it changes, keeping what they show.
  let light = lightTheme();
  new MutationObserver(() => {
    if (light === lightTheme()) return;
    light = lightTheme();
    document.querySelectorAll('iframe.ac-frame').forEach((f) => f.contentWindow?.postMessage({ type: 'gh-theme', light }, '*'));
  }).observe(document.body, { attributes: true, attributeFilter: ['class'] });

  render();
  on('data', render);
  on('settings', render);
  setInterval(render, 30_000);   // showAt / expiresAt
}
