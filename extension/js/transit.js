// Bus times: the next three CATA buses at one stop, kept live. Drag the top to move it, the corner to resize it,
// and click the stop name to pick another stop.
// Polls CATA every 15 seconds while the tab is visible; the countdowns tick every second from the last reply,
// so a bus that leaves is replaced by the next one without waiting for the network.
import { settings, saveSettings, on } from './store.js';
import { h, iconEl } from './ui.js';
import {
  DEFAULT_STOP, fetchDepartures, fetchVehicles, fetchRoutes, fetchStops,
  routeIndex, routeIdsIn, upcoming, countdown, clockTime, oppositeStop, splitStopName, matchStops,
} from './cata.js';

const POLL_MS = 15_000;
const CACHE = 'gh.cata';
const WEEK = 7 * 86_400_000;
const TRACKER = 'https://realtime.catabus.com/InfoPoint/';

let panel;
let card;
let pickEl;
let listEl;
let stopEl;
let dirEl;
let footEl;
const rows = new Map();          // departure key -> row element
let reply = null;                // last StopDepartures reply
let vehicles = [];
let routes = {};
let stops = [];
let lastOk = 0;
let failed = false;
let pollTimer;
let polling = false;
let shownStop = null;

const MIN_SCALE = 0.75;
const MAX_SCALE = 1.6;
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const stopId = () => Number(settings.transit?.stop) || DEFAULT_STOP;
const enabled = () => !!settings.show.transit;

// Routes and stops rarely change: keep them for a week.
function readCache() {
  try { return JSON.parse(localStorage.getItem(CACHE)) || {}; } catch { return {}; }
}
export async function cataStops() {
  const c = readCache();
  if (c.stops?.length && Date.now() - c.at < WEEK) return c.stops;
  const list = (await fetchStops()).map(({ StopId, Name, Latitude, Longitude }) => ({ StopId, Name, Latitude, Longitude }));
  localStorage.setItem(CACHE, JSON.stringify({ ...c, stops: list, at: Date.now() }));
  return list;
}
async function loadRoutes() {
  const c = readCache();
  if (c.routes && Date.now() - (c.routesAt || 0) < WEEK) return c.routes;
  const idx = routeIndex(await fetchRoutes());
  localStorage.setItem(CACHE, JSON.stringify({ ...readCache(), routes: idx, routesAt: Date.now() }));
  return idx;
}

async function poll() {
  clearTimeout(pollTimer);
  if (!enabled()) { polling = false; return; }
  polling = true;
  if (!document.hidden) {
    const id = stopId();
    try {
      if (!Object.keys(routes).length) routes = await loadRoutes().catch(() => ({}));
      if (!stops.length) stops = await cataStops().catch(() => []);
      const next = await fetchDepartures(id);
      if (id === stopId()) {
        reply = next;
        vehicles = await fetchVehicles(routeIdsIn(next)).catch(() => vehicles);
        lastOk = Date.now();
        failed = false;
      }
    } catch {
      failed = true;
    }
    render();
  }
  pollTimer = setTimeout(poll, POLL_MS);
}

function rowEl() {
  return h('li', { class: 'tr-row' },
    h('span', { class: 'tr-badge' }),
    h('div', { class: 'tr-mid' }, h('div', { class: 'tr-dest' }), h('div', { class: 'tr-sub' }, h('i', { class: 'tr-live', 'aria-hidden': 'true' }), h('span', {}))),
    h('div', { class: 'tr-eta' }));
}
function setText(el, text) { if (el.textContent !== text) el.textContent = text; }

function fill(el, dep, now) {
  const badge = el.querySelector('.tr-badge');
  setText(badge, dep.route);
  badge.style.setProperty('--route', dep.color);
  badge.style.setProperty('--route-ink', dep.textColor);
  badge.title = dep.routeName;
  setText(el.querySelector('.tr-dest'), dep.headsign);
  const status = !dep.live ? 'Scheduled'
    : dep.lateMin > 0 ? `${dep.lateMin} min late`
      : dep.lateMin < 0 ? `${-dep.lateMin} min early` : 'On time';
  setText(el.querySelector('.tr-sub span'), `${clockTime(dep.at, settings.clock24)} · ${status}`);
  el.classList.toggle('live', dep.live);
  el.querySelector('.tr-sub').title = dep.live ? `Bus ${dep.bus}, tracked live` : 'Not tracked yet: scheduled time';
  const eta = el.querySelector('.tr-eta');
  setText(eta, countdown(dep.at, now));
  eta.classList.toggle('soon', dep.at - now < 120_000);
}

function message(text) {
  for (const [, el] of rows) el.remove();
  rows.clear();
  listEl.replaceChildren(h('li', { class: 'tr-empty' }, text));
}

function reconcile(list, now) {
  listEl.querySelector('.tr-empty')?.remove();
  const keep = new Set(list.map((d) => d.key));
  for (const [k, el] of rows) {
    if (keep.has(k)) continue;
    rows.delete(k);
    el.classList.add('leave');
    setTimeout(() => el.remove(), 500);
  }
  for (const dep of list) {
    let el = rows.get(dep.key);
    if (!el) {
      el = rowEl();
      el.classList.add('enter');
      rows.set(dep.key, el);
      listEl.append(el);
      requestAnimationFrame(() => requestAnimationFrame(() => el.classList.remove('enter')));
    }
    fill(el, dep, now);
  }
  // Keep rows in time order (a late bus can fall behind the next one).
  const order = [...listEl.children].filter((el) => !el.classList.contains('leave'));
  const want = list.map((d) => rows.get(d.key));
  if (order.some((el, i) => el !== want[i])) want.forEach((el) => listEl.append(el));
}

function renderHeader() {
  const id = stopId();
  const me = stops.find((s) => s.StopId === id);
  const { place, direction } = splitStopName(me?.Name || '');
  setText(stopEl.firstChild, place || `Stop ${id}`);
  const other = oppositeStop(stops, id);
  if (!other) { dirEl.replaceChildren(); return; }
  const key = `${id}:${other.StopId}`;
  if (dirEl.dataset.key === key) return;
  dirEl.dataset.key = key;
  const pair = [[id, direction], [other.StopId, splitStopName(other.Name).direction]]
    .sort((a, b) => (a[1] === 'Inbound' ? -1 : b[1] === 'Inbound' ? 1 : 0));
  dirEl.replaceChildren(...pair.map(([sid, label]) => h('button', {
    class: sid === id ? 'on' : '',
    'aria-pressed': String(sid === id),
    onclick: () => { if (sid !== stopId()) saveSettings({ transit: { ...settings.transit, stop: sid } }); },
  }, label)));
}

function render() {
  if (!panel || !enabled()) return;
  const now = Date.now();
  if (shownStop !== stopId()) {
    shownStop = stopId();
    message('Loading live times…');
  }
  renderHeader();
  if (!reply) {
    if (failed) message("Can't reach CATA right now.");
  } else {
    const list = upcoming(reply, { now, routes, vehicles, n: 3 });
    if (list.length) reconcile(list, now);
    else message('No more buses from this stop today.');
  }
  const ago = Math.max(0, Math.round((now - lastOk) / 1000));
  const fresh = lastOk && !failed;
  footEl.classList.toggle('stale', !fresh);
  setText(footEl.querySelector('span'), !lastOk ? 'Connecting to CATA'
    : fresh ? `Live · updated ${ago < 5 ? 'just now' : `${ago}s ago`}` : 'Offline · last known times');
}

// ---------- placement ----------
// The top-left corner is saved as a fraction of the window (0 to 1 each way) plus a scale, so the panel keeps
// its place when the window changes size, and its corner stays put when it grows or shrinks. It is always kept on screen.
const savedScale = () => clamp(Number(settings.transit.scale) || 1, MIN_SCALE, MAX_SCALE);
function savePlacement(patch) {
  Object.assign(settings.transit, patch);   // set directly: saveSettings(patch) can't clear a value back to null
  saveSettings();
}
const spotOf = (left, top) => ({ x: +(left / innerWidth).toFixed(4), y: +(top / innerHeight).toFixed(4) });
function place() {
  const scale = savedScale();
  card.style.zoom = scale === 1 ? '' : String(scale);
  const { x, y } = settings.transit;
  const free = x != null && y != null;
  panel.classList.toggle('placed', free);
  if (!free) { panel.style.left = ''; panel.style.top = ''; return; }
  const r = panel.getBoundingClientRect();
  panel.style.left = `${Math.round(clamp(x * innerWidth, 0, Math.max(0, innerWidth - r.width)))}px`;
  panel.style.top = `${Math.round(clamp(y * innerHeight, 0, Math.max(0, innerHeight - r.height)))}px`;
}
function pinAt(r) {
  panel.classList.add('placed');
  panel.style.left = `${r.left}px`;
  panel.style.top = `${r.top}px`;
}
function drag(e, onMove, onEnd) {
  e.preventDefault();
  const sx = e.clientX;
  const sy = e.clientY;
  panel.classList.add('dragging');
  const move = (ev) => onMove(ev.clientX - sx, ev.clientY - sy);
  const up = () => {
    removeEventListener('pointermove', move);
    removeEventListener('pointerup', up);
    removeEventListener('pointercancel', up);
    panel.classList.remove('dragging');
    onEnd();
  };
  addEventListener('pointermove', move);
  addEventListener('pointerup', up);
  addEventListener('pointercancel', up);
}
function startMove(e) {
  if (e.button !== 0 || e.target.closest('button, input, a')) return;
  const r = panel.getBoundingClientRect();
  let left = r.left;
  let top = r.top;
  pinAt(r);
  drag(e, (dx, dy) => {
    left = clamp(r.left + dx, 0, Math.max(0, innerWidth - r.width));
    top = clamp(r.top + dy, 0, Math.max(0, innerHeight - r.height));
    panel.style.left = `${left}px`;
    panel.style.top = `${top}px`;
  }, () => { if (left !== r.left || top !== r.top) savePlacement(spotOf(left, top)); });
}
function startResize(e) {
  if (e.button !== 0) return;
  e.stopPropagation();
  const r = panel.getBoundingClientRect();
  const start = savedScale();
  let scale = start;
  pinAt(r);
  drag(e, (dx) => {
    scale = clamp((start * (r.width + dx)) / r.width, MIN_SCALE, MAX_SCALE);
    card.style.zoom = String(scale);
  }, () => savePlacement({ scale: +scale.toFixed(3), ...spotOf(r.left, r.top) }));
}
export function resetPlacement() { savePlacement({ x: null, y: null, scale: 1 }); }

// ---------- stop search in the panel ----------
function showResults(q, results) {
  if (!q.trim()) { results.replaceChildren(h('div', { class: 'tr-hint' }, 'Try a street or place, like College Allen or Pattee')); return; }
  const hits = matchStops(stops, q);
  results.replaceChildren(...(hits.length ? hits.map((s) => h('button', {
    class: s.StopId === stopId() ? 'on' : '',
    onclick: () => { togglePicker(false); if (s.StopId !== stopId()) saveSettings({ transit: { ...settings.transit, stop: s.StopId } }); },
  }, s.Name)) : [h('div', { class: 'tr-hint' }, 'No stops match')]));
}
function togglePicker(open = pickEl.hidden) {
  pickEl.hidden = !open;
  stopEl.setAttribute('aria-expanded', String(open));
  if (!open) return;
  const [input, results] = pickEl.children;
  input.value = '';
  showResults('', results);
  input.focus();
  if (!stops.length) cataStops().then((s) => { stops = s; showResults(input.value, results); }).catch(() => results.replaceChildren(h('div', { class: 'tr-hint' }, "Can't reach CATA right now")));
}
function buildPicker() {
  const input = h('input', { class: 'tr-search', placeholder: 'Search CATA stops', 'aria-label': 'Search CATA stops', autocomplete: 'off' });
  const results = h('div', { class: 'tr-results' });
  input.addEventListener('input', () => showResults(input.value, results));
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { e.stopPropagation(); togglePicker(false); stopEl.focus(); }
    if (e.key === 'Enter') results.querySelector('button')?.click();
  });
  return h('div', { class: 'tr-pick', hidden: true }, input, results);
}

export function initTransit() {
  stopEl = h('button', { class: 'tr-stop', title: 'Change stop', 'aria-expanded': 'false', onclick: () => togglePicker() }, h('span', {}), iconEl('edit'));
  pickEl = buildPicker();
  dirEl = h('div', { class: 'tr-dir', role: 'group', 'aria-label': 'Direction' });
  listEl = h('ol', { class: 'tr-list', 'aria-live': 'polite' });
  footEl = h('a', { class: 'tr-foot', href: TRACKER, target: '_blank', rel: 'noopener', title: "Open CATA's live map" },
    h('i', { class: 'tr-live', 'aria-hidden': 'true' }), h('span', {}), iconEl('external'));
  const head = h('header', { class: 'tr-head', title: 'Drag to move. Double-click to put it back.' }, h('div', { class: 'tr-label' }, 'CATABUS'), dirEl, stopEl);
  head.addEventListener('pointerdown', startMove);
  head.addEventListener('dblclick', (e) => { if (!e.target.closest('button, input')) resetPlacement(); });
  const grip = h('div', { class: 'tr-resize', title: 'Drag to resize', 'aria-hidden': 'true' });
  grip.addEventListener('pointerdown', startResize);
  card = h('div', { class: 'tr-card' }, head, pickEl, listEl, footEl, grip);
  panel = h('aside', { class: 'transit widget', 'data-widget': 'transit', 'aria-label': 'Bus times' }, card);
  document.getElementById('app').append(panel);
  // Close the stop search when clicking elsewhere.
  document.addEventListener('pointerdown', (e) => { if (!pickEl.hidden && !panel.contains(e.target)) togglePicker(false); });
  addEventListener('resize', () => place());

  setInterval(() => { if (!document.hidden) render(); }, 1000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden && enabled()) poll(); });
  addEventListener('online', () => { if (enabled()) poll(); });
  let lastStop = stopId();
  on('settings', () => {
    queueMicrotask(place);   // after every settings listener, so visibility is applied and the panel can be measured
    if (stopId() !== lastStop) {
      lastStop = stopId();
      reply = null;
      vehicles = [];
      failed = false;
      lastOk = 0;
      render();
      poll();
    } else if (enabled() && !polling) poll();
  });
  place();
  if (enabled()) poll();
}
