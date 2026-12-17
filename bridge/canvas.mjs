// Agent canvas: cards agents place on the dashboard, events the user sends back, views, time zones and schedules.
// Pure logic over the shared `state` object; server.mjs wires it to storage, SSE and MCP.

import crypto from 'node:crypto';

// Never starting with '-', so an id reads as a plain word and never looks like a command-line flag.
const uid = () => crypto.randomBytes(6).toString('base64url').replace(/^-/, 'x');
export const PLACES = ['stack', 'center', 'tile', 'overlay'];
export const KINDS = ['text', 'list', 'stat', 'progress', 'chart', 'html', 'table', 'board'];
export const ACCENTS = ['sage', 'sun', 'sky', 'rose', 'sand', 'none'];
const MAX_CARDS = 40;
const MAX_HTML = 120_000;
const MAX_EVENTS = 300;
const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

export function ensure(state) {
  state.cards ||= [];
  state.events ||= [];
  state.schedules ||= [];
  state.timeZone ||= '';
  state.view ||= null;
}

// ---------------------------------------------------------------- cards
const txt = (v) => String(v ?? '');
function uniqueIds(list, what) {
  const seen = new Set();
  for (const x of list) {
    if (seen.has(x.id)) throw new Error(`${what} ids must be unique; "${x.id}" is used twice`);
    seen.add(x.id);
  }
}
function table({ columns, rows = [] }) {
  if (!Array.isArray(columns) || !columns.length || columns.length > 8) throw new Error('A table needs columns: an array of 1 to 8 names');
  if (!Array.isArray(rows) || rows.length > 50) throw new Error('rows must be an array of up to 50');
  rows.forEach((r, i) => {
    if (!Array.isArray(r) || r.length > columns.length) throw new Error(`Row ${i + 1} must be an array of up to ${columns.length} cells, one per column`);
  });
  return { columns: columns.map(txt), rows: rows.map((r) => r.map(txt)) };
}
function board({ columns }) {
  if (!Array.isArray(columns) || !columns.length || columns.length > 5) throw new Error('A board needs columns: an array of 1 to 5, each { id, title, items }');
  const out = columns.map((col, i) => {
    if (!col || typeof col !== 'object') throw new Error(`Board column ${i + 1} must be an object { id, title, items }`);
    const items = col.items ?? [];
    if (!Array.isArray(items) || items.length > 30) throw new Error(`Board column ${i + 1} needs items: an array of up to 30`);
    const list = items.map((it, j) => {
      if (!it || typeof it !== 'object') throw new Error(`Board column ${i + 1}, item ${j + 1} must be an object { id, text, sub? }`);
      return { id: String(it.id ?? j), text: txt(it.text), sub: it.sub ? String(it.sub) : undefined };
    });
    uniqueIds(list, `Board column ${i + 1} item`);
    return { id: String(col.id ?? i), title: txt(col.title), items: list };
  });
  uniqueIds(out, 'Board column');
  return { columns: out, rows: undefined };
}

function clean(card, agent) {
  const c = { ...card };
  if (c.place && !PLACES.includes(c.place)) throw new Error(`place must be one of ${PLACES.join(', ')}`);
  if (c.kind && !KINDS.includes(c.kind)) throw new Error(`kind must be one of ${KINDS.join(', ')}`);
  if (c.accent && !ACCENTS.includes(c.accent)) throw new Error(`accent must be one of ${ACCENTS.join(', ')}`);
  if (c.html && c.html.length > MAX_HTML) throw new Error(`html is over ${MAX_HTML} characters`);
  if (c.items && (!Array.isArray(c.items) || c.items.length > 50)) throw new Error('items must be an array of up to 50');
  if (c.actions && (!Array.isArray(c.actions) || c.actions.length > 4)) throw new Error('actions must be an array of up to 4');
  if (c.chart && !['bar', 'line'].includes(c.chart.type)) throw new Error("chart.type must be 'bar' or 'line'");
  if (c.ttlMinutes) { c.expiresAt = new Date(Date.now() + Number(c.ttlMinutes) * 60_000).toISOString(); delete c.ttlMinutes; }
  for (const k of ['showAt', 'expiresAt']) {
    if (c[k] && Number.isNaN(new Date(c[k]).getTime())) throw new Error(`${k} is not a valid date`);
  }
  c.items = c.items?.map((it, i) => ({ id: String(it.id ?? i), text: String(it.text ?? ''), sub: it.sub ? String(it.sub) : undefined, done: it.done == null ? undefined : !!it.done }));
  c.actions = c.actions?.map((a, i) => ({ id: String(a.id ?? `action${i + 1}`), label: String(a.label ?? a.id ?? 'OK'), style: ['primary', 'danger'].includes(a.style) ? a.style : undefined }));
  // Tables and boards keep columns (and rows); other kinds never carry them.
  const kind = c.kind || 'text';
  Object.assign(c, kind === 'table' ? table(c) : kind === 'board' ? board(c) : { columns: undefined, rows: undefined });
  c.agent = String(card.agent || agent || 'Agent').slice(0, 40);
  c.owner = String(agent || 'Agent').slice(0, 40);   // who really put it: its events go there, whatever name it shows
  return c;
}

export function putCard(state, card, agent) {
  if (!card || typeof card !== 'object') throw new Error('card is required');
  const id = String(card.id || uid());
  const existing = state.cards.find((x) => x.id === id);
  const now = new Date().toISOString();
  if (existing) {
    // A new kind starts without the old kind's columns and rows.
    const base = card.kind && card.kind !== existing.kind ? { ...existing, columns: undefined, rows: undefined } : existing;
    Object.assign(existing, clean({ ...base, ...card, id }, agent), { updatedAt: now });
    return { card: existing, created: false };
  }
  if (state.cards.length >= MAX_CARDS) throw new Error(`The dashboard already has ${MAX_CARDS} cards. Remove some first.`);
  const c = { place: 'stack', kind: 'text', dismissible: true, priority: 'normal', ...clean({ ...card, id }, agent), createdAt: now, updatedAt: now };
  state.cards.push(c);
  return { card: c, created: true };
}

export function removeCard(state, id) {
  const before = state.cards.length;
  state.cards = state.cards.filter((c) => c.id !== id);
  return before !== state.cards.length;
}

export function pruneExpired(state) {
  const now = Date.now();
  const before = state.cards.length;
  state.cards = state.cards.filter((c) => !c.expiresAt || new Date(c.expiresAt).getTime() > now);
  return before !== state.cards.length;
}

// ---------------------------------------------------------------- events (user -> agent)
export function addEvent(state, ev) {
  const card = state.cards.find((c) => c.id === ev.cardId);
  const e = { id: uid(), at: new Date().toISOString(), agent: card?.owner || card?.agent || ev.agent || '', cardTitle: card?.title || '', delivered: false, ...ev };
  state.events.push(e);
  if (state.events.length > MAX_EVENTS) state.events = state.events.slice(-MAX_EVENTS);
  // Optional behaviors the card asked for.
  if (card && ev.type === 'action' && card.removeOnAction) removeCard(state, card.id);
  if (card && ev.type === 'check' && card.items) {
    const it = card.items.find((x) => x.id === ev.itemId);
    if (it) it.done = !!ev.value;
  }
  return e;
}

export function takeEvents(state, { agent, peek = false } = {}) {
  const match = (e) => !e.delivered && (!agent || !e.agent || e.agent.toLowerCase() === agent.toLowerCase());
  const out = state.events.filter(match);
  if (!peek) out.forEach((e) => { e.delivered = true; });
  return out.map(({ delivered, ...e }) => e);
}

// ---------------------------------------------------------------- views
// A view takes over the screen for a while with cards already put. It always ends by itself.
export const KEEPABLE = ['clock', 'greeting', 'weather', 'calendar', 'goal', 'quote', 'todo', 'links', 'search', 'sounds', 'notes', 'widgets', 'focusButton', 'focusStat', 'transit', 'agenda'];
const LAYOUTS = {
  single: [1, 1, 'A single view needs exactly 1 card'],
  columns: [2, 4, 'A columns view needs 2 to 4 cards'],
  normal: [0, 4, 'A normal view takes up to 4 cards'],
};
const MAX_VIEW_HOURS = 12;
const MAX_VIEW_ID = 60;
const MAX_VIEW_TITLE = 120;

export function showView(state, v, agent, now = Date.now()) {
  if (!v || typeof v !== 'object') throw new Error('view is required');
  const [least, most, count] = Object.hasOwn(LAYOUTS, v.layout) ? LAYOUTS[v.layout] : [];
  if (!count) throw new Error(`layout must be one of ${Object.keys(LAYOUTS).join(', ')}`);
  if (v.id != null && String(v.id).length > MAX_VIEW_ID) throw new Error(`id can be up to ${MAX_VIEW_ID} characters`);
  if (v.cards != null && !Array.isArray(v.cards)) throw new Error('cards must be an array of card ids');
  const cards = [...new Set((v.cards || []).map(String))];
  if (cards.length < least || cards.length > most) throw new Error(count);
  const missing = cards.find((id) => !state.cards.some((c) => c.id === id));
  if (missing) throw new Error(`No card with id ${missing}. Put it first.`);
  const keep = v.keep ?? ['clock'];
  if (!Array.isArray(keep) || keep.some((k) => !KEEPABLE.includes(k))) throw new Error(`keep can list only ${KEEPABLE.join(', ')}`);
  if (v.until == null && v.minutes != null && !(Number(v.minutes) > 0)) throw new Error('minutes must be a positive number');
  const until = v.until != null ? new Date(v.until).getTime() : now + Number(v.minutes ?? 60) * MIN;
  if (Number.isNaN(until)) throw new Error('until is not a valid date-time');
  if (until <= now) throw new Error('until must be in the future');
  if (until - now > MAX_VIEW_HOURS * HOUR) throw new Error(`A view can last at most ${MAX_VIEW_HOURS} hours`);
  state.view = { id: String(v.id || uid()), title: txt(v.title).slice(0, MAX_VIEW_TITLE), layout: v.layout, cards, keep: [...new Set(keep)], until: new Date(until).toISOString(), agent: String(agent || 'Agent').slice(0, 40), startedAt: new Date(now).toISOString() };
  return state.view;
}

// Ends the view. `by` (person, time, empty) tells its agent; ending it yourself or replacing it says nothing.
// With `viewId` (and `startedAt`), only that showing of that view ends: a click on a view that was just replaced,
// or an end that arrives late for an earlier showing of the same id, leaves the current one alone.
export function endView(state, by, viewId, startedAt) {
  const v = state.view;
  if (!v || (viewId != null && viewId !== v.id) || (startedAt != null && startedAt !== v.startedAt)) return false;
  state.view = null;
  if (by) addEvent(state, { type: 'view-ended', viewId: v.id, by, agent: v.agent });
  return true;
}

// Ends a view whose time is up or whose cards are all gone. True if it ended.
export function settleView(state, now = Date.now()) {
  const v = state.view;
  if (!v) return false;
  if (new Date(v.until).getTime() <= now) return endView(state, 'time');
  if (v.cards.length && !v.cards.some((id) => state.cards.some((c) => c.id === id))) return endView(state, 'empty');
  return false;
}

// ---------------------------------------------------------------- time zones
// The person's zone (an IANA name the dashboard reports; '' means this machine's own zone), worked out with Intl.
const formats = new Map();
function format(tz) {
  if (!formats.has(tz)) formats.set(tz, new Intl.DateTimeFormat('en-US', { timeZone: tz || undefined, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' }));
  return formats.get(tz);
}
export function isTimeZone(tz) {
  try { return typeof tz === 'string' && !!tz && !!new Intl.DateTimeFormat('en-US', { timeZone: tz }); } catch { return false; }
}
// The wall clock in `tz` at instant `ms`, to the minute, as a UTC timestamp (read it back with getUTC*).
export function wallTime(ms, tz = '') {
  const p = Object.fromEntries(format(tz).formatToParts(ms).map((x) => [x.type, Number(x.value)]));
  return Date.UTC(p.year, p.month - 1, p.day, p.hour % 24, p.minute);
}
export function localDate(ms, tz = '') {
  return new Date(wallTime(ms, tz)).toISOString().slice(0, 10);
}
// The earliest instant whose wall clock in `tz` reads `wall`. A time a DST night skips moves an hour later.
function fromWall(wall, tz) {
  const offset = (t) => wallTime(t, tz) - Math.floor(t / MIN) * MIN;
  for (let w = wall; w < wall + 3 * HOUR; w += HOUR) {
    const hits = [w - offset(w - DAY), w - offset(w + DAY)].filter((t) => wallTime(t, tz) === w);
    if (hits.length) return Math.min(...hits);
  }
  return wall;
}
export function setTimeZone(state, tz) {
  if (!isTimeZone(tz) || tz === state.timeZone) return false;
  state.timeZone = tz;
  for (const s of state.schedules) if (s.cron) s.nextRun = nextCron(s.cron, new Date(), tz).toISOString();
  return true;
}

// ---------------------------------------------------------------- schedules
// Cron: "min hour day-of-month month day-of-week" in the person's time zone. Supports * , - and /.
// Each comma part is *, n or n-m, with an optional /step. Agents write these, so anything else is refused.
function field(spec, min, max) {
  const out = new Set();
  for (const part of spec.split(',')) {
    const m = part.match(/^(?:(\*)|(\d+)(?:-(\d+))?)(?:\/(\d+))?$/);
    const step = Number(m?.[4] || 1);
    const [a, b] = !m ? [] : m[1] ? [min, max] : [Number(m[2]), Number(m[3] ?? (m[4] ? max : m[2]))];
    if (!m || a < min || b > max || a > b || step < 1) throw new Error(`Bad cron field "${spec}"`);
    for (let v = a; v <= b; v += step) out.add(v);
  }
  return out;
}
export function parseCron(expr) {
  const f = String(expr).trim().split(/\s+/);
  if (f.length !== 5) throw new Error('cron needs 5 fields: minute hour day-of-month month day-of-week');
  const dow = field(f[4], 0, 7);   // 7 is Sunday too, also inside ranges like 1-7
  if (dow.delete(7)) dow.add(0);
  return { min: field(f[0], 0, 59), hour: field(f[1], 0, 23), dom: field(f[2], 1, 31), mon: field(f[3], 1, 12), dow, domAny: f[2] === '*', dowAny: f[4] === '*' };
}
// Steps through wall-clock minutes in `timeZone`, then turns the first match after `from` back into an instant.
export function nextCron(expr, from = new Date(), timeZone = '') {
  const c = parseCron(expr);
  const fromMs = new Date(from).getTime();
  const d = new Date(wallTime(fromMs, timeZone) + MIN);
  for (let i = 0; i < 366 * 24 * 60; i++) {
    const dayOk = c.domAny && c.dowAny ? true
      : c.domAny ? c.dow.has(d.getUTCDay())
        : c.dowAny ? c.dom.has(d.getUTCDate())
          : c.dom.has(d.getUTCDate()) || c.dow.has(d.getUTCDay());
    if (!c.mon.has(d.getUTCMonth() + 1) || !dayOk) { d.setUTCHours(0, 0, 0, 0); d.setUTCDate(d.getUTCDate() + 1); continue; }
    if (!c.hour.has(d.getUTCHours())) { d.setUTCMinutes(0); d.setUTCHours(d.getUTCHours() + 1); continue; }
    if (c.min.has(d.getUTCMinutes())) {
      const t = fromWall(d.getTime(), timeZone);
      if (t > fromMs) return new Date(t);   // the second pass of a repeated hour is skipped
    }
    d.setUTCMinutes(d.getUTCMinutes() + 1);
  }
  throw new Error('That cron expression never runs within a year');
}

const DO_TYPES = ['card', 'message', 'task'];
export function addSchedule(state, { at, cron, do: action, name }, agent) {
  if (!action || !DO_TYPES.includes(action.type)) throw new Error(`do.type must be one of ${DO_TYPES.join(', ')}`);
  if (!at === !cron) throw new Error('Give exactly one of `at` (date-time) or `cron`');
  let nextRun;
  if (at) {
    nextRun = new Date(at);
    if (Number.isNaN(nextRun.getTime())) throw new Error('at is not a valid date-time');
  } else nextRun = nextCron(cron, new Date(), state.timeZone);
  const s = { id: uid(), name: name ? String(name) : '', agent: agent || 'Agent', at: at || undefined, cron: cron || undefined, do: action, nextRun: nextRun.toISOString(), runs: 0 };
  state.schedules.push(s);
  return s;
}

export function cancelSchedule(state, id) {
  const before = state.schedules.length;
  state.schedules = state.schedules.filter((s) => s.id !== id);
  return before !== state.schedules.length;
}

// Runs due schedules. `run(schedule)` performs the action; returns true if anything changed.
export function runDue(state, run) {
  const now = Date.now();
  let changed = false;
  for (const s of [...state.schedules]) {
    if (new Date(s.nextRun).getTime() > now) continue;
    try { run(s); } catch (e) { s.lastError = e.message; }
    s.runs += 1;
    s.lastRun = new Date().toISOString();
    if (s.cron) s.nextRun = nextCron(s.cron, new Date(), state.timeZone).toISOString();
    else cancelSchedule(state, s.id);
    changed = true;
  }
  return changed;
}
