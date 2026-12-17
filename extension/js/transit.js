// Bus times: the next CATA buses at one stop, kept live. Drag the top to move it, the corner to resize it (down or up
// shows more or fewer buses), and click the stop name to pick another stop.
// Polls CATA every 15 seconds while the tab is visible; the countdowns tick every second from the last reply,
// so a bus that leaves is replaced by the next one without waiting for the network.
import { settings, saveSettings, on } from './store.js';
import { h, iconEl } from './ui.js';
import { glassPanel } from './panel.js';
import {
  fetchDepartures, fetchVehicles, fetchRoutes, fetchStops,
  routeIndex, routeIdsIn, upcoming, countdown, clockTime, oppositeStop, splitStopName, matchStops,
} from './cata.js';

const POLL_MS = 15_000;
const CACHE = 'gh.cata';
const WEEK = 7 * 86_400_000;
const TRACKER = 'https://realtime.catabus.com/InfoPoint/';
const ROWS = { height: 58, min: 1, max: 10, initial: 3 };   // height matches .tr-row

let panel;
let pickEl;
let listEl;
let noteEl;
let rowCount;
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
let shownStop;                   // stop the list was last drawn for (undefined before the first draw)

const stopId = () => Number(settings.transit?.stop) || null;   // no stop until the user or their agent picks one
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
      const next = id && await fetchDepartures(id);
      if (id && id === stopId()) {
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
  listEl.replaceChildren(h('li', { class: 'gp-empty' }, text));
}

function reconcile(list, now) {
  listEl.querySelector('.gp-empty')?.remove();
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
  if (!id) { setText(stopEl.firstChild, 'Pick a stop'); dirEl.replaceChildren(); delete dirEl.dataset.key; return; }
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
    message(shownStop ? 'Loading live times…' : 'Pick a stop above, or ask your agent to set one.');
  }
  renderHeader();
  if (!shownStop) {
    noteEl.hidden = true;
    footEl.classList.add('stale');
    setText(footEl.querySelector('span'), 'No stop picked');
    return;
  }
  if (!reply) {
    if (failed) message("Can't reach CATA right now.");
  } else {
    const n = rowCount();
    const list = upcoming(reply, { now, routes, vehicles, n });
    if (list.length) reconcile(list, now);
    else message('No more buses from this stop today.');
    noteEl.hidden = !list.length || list.length >= n;
  }
  const ago = Math.max(0, Math.round((now - lastOk) / 1000));
  const fresh = lastOk && !failed;
  footEl.classList.toggle('stale', !fresh);
  setText(footEl.querySelector('span'), !lastOk ? 'Connecting to CATA'
    : fresh ? `Live · updated ${ago < 5 ? 'just now' : `${ago}s ago`}` : 'Offline · last known times');
}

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
  stopEl = h('button', { class: 'gp-title tr-stop', title: 'Change stop', 'aria-expanded': 'false', onclick: () => togglePicker() }, h('span', {}), iconEl('edit'));
  pickEl = buildPicker();
  dirEl = h('div', { class: 'tr-dir', role: 'group', 'aria-label': 'Direction' });
  listEl = h('ol', { class: 'tr-list', 'aria-live': 'polite' });
  noteEl = h('div', { class: 'tr-note', hidden: true }, 'CATA lists no more buses yet');
  footEl = h('a', { class: 'gp-foot tr-foot', href: TRACKER, target: '_blank', rel: 'noopener', title: "Open CATA's live map" },
    h('i', { class: 'tr-live', 'aria-hidden': 'true' }), h('span', {}), iconEl('external'));
  const head = h('header', {}, h('div', { class: 'gp-label' }, 'CATABUS'), dirEl, stopEl);
  ({ panel, rowCount } = glassPanel('transit', {
    label: 'Bus times', head, body: [pickEl, h('div', { class: 'tr-body' }, listEl, noteEl), footEl], rows: { ...ROWS, changed: render },
  }));
  // Close the stop search when clicking elsewhere.
  document.addEventListener('pointerdown', (e) => { if (!pickEl.hidden && !panel.contains(e.target)) togglePicker(false); });

  setInterval(() => { if (!document.hidden) render(); }, 1000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden && enabled()) poll(); });
  addEventListener('online', () => { if (enabled()) poll(); });
  let lastStop = stopId();
  on('settings', () => {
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
  if (enabled()) poll();
}
