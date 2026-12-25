// Bus times: the next departures at one stop, from any agency, kept live. Drag the top to move the panel, the corner to
// resize it (down or up shows more or fewer), and click the stop's name to pick another stop or agency.
// It only talks to a provider (transit/provider.js) and never knows which one. It asks again every 15 to 60 seconds while
// the tab is visible; the countdowns tick every second from the last answer, so a bus that leaves is replaced by the next
// one without waiting for the network.
import { settings, data, on } from './store.js';
import { h, iconEl } from './ui.js';
import { glassPanel } from './panel.js';
import { nextUp, countdown, clockTime, ago } from './transit/times.js';
import { stopPicker, allow, currentAgency, currentProvider, setTransit } from './transit/picker.js';
import { canRead } from './transit/access.js';

const ROWS = { height: 58, min: 1, max: 10, initial: 3 };   // height matches .tr-row
const OLD = 30 * 60_000;                                    // an agent's times older than this show as old

let panel;
let place;
let picker;
let pickEl;
let listEl;
let noteEl;
let rowCount;
let labelEl;
let stopEl;
let dirEl;
let footEl;
const rows = new Map();     // departure key -> row element
const FRESH = { reply: null, lastOk: 0, error: null, blocked: false, place: null, progress: 0 };
let board = { ...FRESH };   // what we know about the chosen stop; replaced when the stop changes
let pollTimer;
let polling = false;
let shown = '';             // the message on screen, so it is only drawn again when it changes

const enabled = () => !!settings.show.transit;
const chosen = () => `${settings.transit.agency}:${settings.transit.stop}`;
const ready = () => currentAgency() && (settings.transit.agency === 'agent' || settings.transit.stop);

async function poll() {
  clearTimeout(pollTimer);
  if (!enabled() || !ready()) { polling = false; render(); return; }
  polling = true;
  const agency = currentAgency();
  const provider = currentProvider();
  if (!document.hidden) {
    const mine = board;
    const stop = settings.transit.stop;
    try {
      mine.blocked = !(await canRead(agency));
      if (!mine.blocked) {
        const reply = await provider.departures(stop, (p) => { mine.progress = p; if (mine === board) render(); });
        Object.assign(mine, { reply, lastOk: Date.now(), error: null });
        if (!mine.place || agency.type === 'agent') mine.place = await provider.stop(stop).catch(() => null);
      }
    } catch (e) {
      mine.error = e;
    }
    if (mine !== board) return;   // another stop was picked meanwhile, and has its own poll
    render();
  }
  clearTimeout(pollTimer);
  pollTimer = setTimeout(poll, provider.every);
}
function startOver() {
  board = { ...FRESH };
  shown = '';
  clearRows();
  render();
  poll();
}

// ---------- rows ----------
function rowEl() {
  return h('li', { class: 'tr-row' },
    h('span', { class: 'tr-badge' }),
    h('div', { class: 'tr-mid' }, h('div', { class: 'tr-dest' }), h('div', { class: 'tr-sub' }, h('i', { class: 'tr-live', 'aria-hidden': 'true' }), h('span', {}))),
    h('div', { class: 'tr-eta' }));
}
function setText(el, text) { if (el.textContent !== text) el.textContent = text; }

function fill(el, dep, now) {
  const badge = el.querySelector('.tr-badge');
  setText(badge, dep.route || '•');
  badge.style.setProperty('--route', dep.color);
  badge.style.setProperty('--route-ink', dep.textColor);
  badge.classList.toggle('long', dep.route.length > 4);
  badge.title = dep.routeName;
  const dest = el.querySelector('.tr-dest');
  setText(dest, dep.headsign);
  dest.title = dep.headsign;
  const status = !dep.live ? 'Scheduled'
    : dep.lateMin > 0 ? `${dep.lateMin} min late`
      : dep.lateMin < 0 ? `${-dep.lateMin} min early` : 'On time';
  setText(el.querySelector('.tr-sub span'), `${clockTime(dep.at, settings.clock24)} · ${status}`);
  el.classList.toggle('live', dep.live);
  el.querySelector('.tr-sub').title = !dep.live ? 'Not tracked yet: scheduled time' : dep.vehicle ? `Vehicle ${dep.vehicle}, tracked live` : 'Tracked live';
  const eta = el.querySelector('.tr-eta');
  setText(eta, countdown(dep.at, now));
  eta.classList.toggle('soon', dep.at - now < 120_000);
}
function clearRows() {
  for (const [, el] of rows) el.remove();
  rows.clear();
}

// One calm message in place of the rows. `key` says when it is a different one; make() builds it.
function message(key, make) {
  if (shown === key) return;
  shown = key;
  clearRows();
  listEl.replaceChildren(...[make()].flat());
}
const say = (text, ...more) => h('li', { class: 'gp-empty tr-say' }, h('span', {}, text), ...more);
const button = (text, onclick) => h('button', { class: 'tr-act', onclick }, text);

function reconcile(list, now) {
  if (shown) { shown = ''; listEl.replaceChildren(); }
  const keep = new Set(list.map((d) => d.key));
  for (const [k, el] of rows) {
    if (keep.has(k)) continue;
    rows.delete(k);
    el.classList.add('leave');
    setTimeout(() => el.remove(), 500);
  }
  let fresh = 0;
  for (const dep of list) {
    let el = rows.get(dep.key);
    if (!el) {
      el = rowEl();
      el.classList.add('enter');
      el.style.transitionDelay = `${fresh++ * 60}ms`;
      rows.set(dep.key, el);
      listEl.append(el);
      requestAnimationFrame(() => requestAnimationFrame(() => el.classList.remove('enter')));
      setTimeout(() => { el.style.transitionDelay = ''; }, 900);
    }
    fill(el, dep, now);
  }
  // Keep rows in time order (a late bus can fall behind the next one).
  const order = [...listEl.children].filter((el) => !el.classList.contains('leave'));
  const want = list.map((d) => rows.get(d.key));
  if (order.some((el, i) => el !== want[i])) want.forEach((el) => listEl.append(el));
}

// ---------- drawing ----------
function renderHeader(agency) {
  setText(labelEl, agency?.id === 'agent' ? data.transit?.title || 'Bus times' : agency?.name || 'Bus times');
  const { stop, other } = board.place || {};
  setText(stopEl.firstChild, !agency ? 'Pick your bus' : stop?.name || (agency.id === 'agent' ? 'From your agent' : settings.transit.stop ? board.reply || board.error ? `Stop ${settings.transit.stop}` : 'Finding your stop' : 'Pick a stop'));
  const key = stop ? `${stop.id}:${stop.direction}:${other?.id || ''}` : '';
  if (dirEl.dataset.key === key) return;
  dirEl.dataset.key = key;
  dirEl.classList.toggle('one', !other);
  if (!other) { dirEl.replaceChildren(...(stop?.direction ? [h('span', {}, stop.direction)] : [])); return; }
  dirEl.replaceChildren(...[stop, other].sort((a, b) => a.direction.localeCompare(b.direction)).map((s) => h('button', {
    class: s.id === stop.id ? 'on' : '',
    'aria-pressed': String(s.id === stop.id),
    onclick: () => { if (s.id !== settings.transit.stop) setTransit({ stop: s.id }); },
  }, s.direction)));
}

function renderFoot(agency, now) {
  const { reply, lastOk, error, blocked } = board;
  const old = agency?.id === 'agent' && reply && now - reply.at > OLD;
  const text = !ready() || blocked ? ''
    : !lastOk ? (error ? '' : 'Connecting')
      : error ? `Offline · times from ${ago(lastOk, now)}`
        : reply.source ? (reply.at ? `From ${reply.source} · ${ago(reply.at, now)}` : '')
          : reply.trouble ? 'Timetable only · live times aren’t answering'
            : reply.live ? `Live · updated ${ago(lastOk, now)}` : 'From the timetable';
  footEl.hidden = !text;
  footEl.classList.toggle('stale', !lastOk || !!error || !reply?.live || old);
  setText(footEl.querySelector('span'), text);
  const link = currentProvider()?.link || '';
  if ((footEl.getAttribute('href') || '') !== link) { if (link) footEl.href = link; else footEl.removeAttribute('href'); }
  footEl.title = link ? 'Open the agency’s live map' : '';
}

function skeleton() {
  return Array.from({ length: rowCount() }, (_, i) => h('li', { class: 'tr-row tr-ghost', 'aria-hidden': 'true', style: { '--i': i } },
    h('span', { class: 'tr-badge' }), h('div', { class: 'tr-mid' }, h('i', {}), h('i', {})), h('i', { class: 'tr-eta' })));
}

function render() {
  if (!panel || !enabled()) return;
  const now = Date.now();
  const agency = currentAgency();
  const { reply, error, blocked, progress } = board;
  renderHeader(agency);
  renderFoot(agency, now);
  noteEl.hidden = true;
  if (!agency) message('agency', () => say('See when your next bus leaves, wherever you live.', button('Choose your agency', () => togglePicker(true))));
  else if (!ready()) message('stop', () => say(`Which ${agency.name} stop do you use?`, button('Find your stop', () => togglePicker(true))));
  else if (blocked) message('blocked', () => h('li', { class: 'gp-empty tr-say' }, allow(agency, startOver)));
  else if (!reply && error) message(`error:${error.kind}`, () => say(error.message, error.kind === 'stop' ? button('Pick a stop', () => togglePicker(true)) : button('Try again', startOver)));
  else if (!reply) {
    message('loading', () => [...skeleton(), h('li', { class: 'tr-loading', role: 'status' })]);
    const line = listEl.querySelector('.tr-loading');
    if (line) { setText(line, progress ? `Reading the timetable for the first time, ${Math.round(progress * 100)}%` : ''); line.style.setProperty('--p', progress); }
  } else {
    const n = rowCount();
    const list = nextUp(reply.list, now, n);
    if (list.length) {
      reconcile(list, now);
      noteEl.hidden = list.length >= n;
    } else if (agency.id !== 'agent') message('none', () => say('No more buses from this stop for now.'));
    else if (reply.list.length) message('gone', () => say(`Every bus ${reply.source} sent has left. Ask it for new times.`));
    else message('empty', () => say(reply.at ? 'No buses coming up, says your agent.' : 'Nothing from your agent yet. Ask it to send your bus times.'));
  }
}

function togglePicker(open = !pickEl.classList.contains('open')) {
  pickEl.classList.toggle('open', open);
  pickEl.inert = !open;
  stopEl.setAttribute('aria-expanded', String(open));
  if (!open) return;
  picker.home();
  picker.focusFirst();
  setTimeout(place, 440);   // keep a panel near the bottom on screen once it has unfolded
}

export function initTransit() {
  labelEl = h('div', { class: 'gp-label tr-label' });
  stopEl = h('button', { class: 'gp-title tr-stop', title: 'Change stop or agency', 'aria-expanded': 'false', onclick: () => togglePicker() }, h('span', {}), iconEl('edit'));
  picker = stopPicker({ onPick: () => { togglePicker(false); stopEl.focus({ preventScroll: true }); } });
  pickEl = h('div', { class: 'tr-pick', inert: '' }, h('div', {}, picker));
  pickEl.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.stopPropagation(); togglePicker(false); stopEl.focus(); } });
  dirEl = h('div', { class: 'tr-dir', role: 'group', 'aria-label': 'Direction' });
  listEl = h('ol', { class: 'tr-list' });
  noteEl = h('div', { class: 'tr-note', hidden: true }, 'No more buses listed yet');
  footEl = h('a', { class: 'gp-foot tr-foot', target: '_blank', rel: 'noopener' }, h('i', { class: 'tr-live', 'aria-hidden': 'true' }), h('span', {}), iconEl('external'));
  const head = h('header', {}, labelEl, dirEl, stopEl);
  ({ panel, place, rowCount } = glassPanel('transit', {
    label: 'Bus times', head, body: [pickEl, h('div', { class: 'tr-body' }, listEl, noteEl), footEl], rows: { ...ROWS, changed: render },
  }));
  // Close the stop search when clicking elsewhere.
  document.addEventListener('pointerdown', (e) => { if (pickEl.classList.contains('open') && !panel.contains(e.target)) togglePicker(false); });

  setInterval(() => { if (!document.hidden) render(); }, 1000);
  const again = () => { if (!document.hidden && enabled()) poll(); };
  document.addEventListener('visibilitychange', again);
  addEventListener('online', again);
  let last = chosen();
  on('settings', () => {
    if (chosen() !== last) { last = chosen(); startOver(); } else if (enabled() && !polling) poll(); else render();
  });
  let sent = data.transit?.updatedAt;
  on('data', () => { if (settings.transit.agency === 'agent' && data.transit?.updatedAt !== sent) { sent = data.transit?.updatedAt; again(); } });
  render();
  if (enabled()) poll();
}
