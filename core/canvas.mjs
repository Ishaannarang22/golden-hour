// Agent canvas: cards agents place on the dashboard, events the user sends back, views and schedules.
// Pure logic over one person's `state` object.

import { uid } from './ids.mjs';
import { isTimeZone, nextCron } from './time.mjs';
import { applyPatch } from '../extension/js/patch.js';
import * as designs from './designs.mjs';

export const PLACES = ['stack', 'center', 'tile', 'overlay', 'panel'];
export const KINDS = ['text', 'list', 'stat', 'progress', 'chart', 'html', 'table', 'board', 'design'];
export const ACCENTS = ['sage', 'sun', 'sky', 'rose', 'sand', 'none'];
const MAX_CARDS = 40;
// Characters. With designs (600,000) these leave room for notes and tasks in the 2 MB the hosted server keeps per person.
const MAX_CANVAS = 700_000;   // all cards together
const MAX_LOG = 200_000;      // all events together
const MAX_VALUE = 4000;
const MAX_SPOTS = 100;
const MAX_EVENTS = 300;
const MIN = 60_000;
const HOUR = 60 * MIN;

export function ensure(state) {
  state.cards ||= [];
  state.events ||= [];
  state.schedules ||= [];
  state.timeZone ||= '';
  state.view ||= null;
  state.spots ||= {};     // where the person put a panel: card id -> { x, y, w, h, at }. Kept when the card goes, in case it comes back
  state.reports ||= {};   // how a card came out on screen: card id -> { at, width, height, problems, text }
  designs.ensure(state);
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

// Where a panel sits and how big it is. x and y run from 0 (left, top) to 1 (right, bottom) of the room there is, so a
// panel is on screen at any window size. w and h are pixels, or a share of the window up to 1; without h it fits its content.
export function cleanBox(b) {
  if (!b || typeof b !== 'object' || Array.isArray(b)) throw new Error('box must be an object, like { "x": 0, "y": 0.5, "w": 360 }');
  const out = {};
  for (const [k, most] of [['x', 1], ['y', 1], ['w', 4000], ['h', 4000]]) {
    if (b[k] == null) continue;
    const v = Number(b[k]);
    if (!Number.isFinite(v) || v < 0 || v > most || (k > 'g' && k < 'x' && v === 0)) throw new Error(k < 'x' ? `box.${k} must be pixels, or a share of the window up to 1` : `box.${k} must be from 0 to 1`);
    out[k] = Math.round(v * 10_000) / 10_000;
  }
  return out;
}

// What each kind keeps of its own; a card that changes kind drops the rest.
const OWN = { html: ['html', 'data'], design: ['design', 'data'], table: ['columns', 'rows'], board: ['columns'] };
const drop = Object.fromEntries(Object.values(OWN).flat().map((k) => [k, undefined]));
const kindOf = (card) => card.kind || (card.design ? 'design' : card.html ? 'html' : undefined);

function clean(card, agent, state) {
  const c = { ...card };
  if (c.place && !PLACES.includes(c.place)) throw new Error(`place must be one of ${PLACES.join(', ')}`);
  if (c.kind && !KINDS.includes(c.kind)) throw new Error(`kind must be one of ${KINDS.join(', ')}`);
  if (c.accent && !ACCENTS.includes(c.accent)) throw new Error(`accent must be one of ${ACCENTS.join(', ')}`);
  if (c.html && c.html.length > designs.MAX_HTML) throw new Error(`html is over ${designs.MAX_HTML} characters`);
  if (c.size && !['line', 'open'].includes(c.size)) throw new Error('size must be line or open');
  if (c.surface && !['glass', 'clear'].includes(c.surface)) throw new Error('surface must be glass or clear');
  if (c.box) c.box = cleanBox(c.box);
  if (c.kind === 'design') {
    if (!c.design) throw new Error('A design card needs design: the id of a design from list_designs');
    c.design = designs.mustFind(state, String(c.design)).id;
  }
  if (c.data != null) designs.checkData(c.data);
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
  Object.assign(c, drop, Object.fromEntries((OWN[kind] || []).map((k) => [k, c[k]])), kind === 'table' ? table(c) : kind === 'board' ? board(c) : {});
  c.agent = String(card.agent || agent || 'Agent').slice(0, 40);
  c.owner = String(agent || 'Agent').slice(0, 40);   // who really put it: its events go there, whatever name it shows
  return c;
}

// What the card says, without the bookkeeping. The same card sent again is not news: it keeps its time.
const says = ({ updatedAt, createdAt, expiresAt, answered, ...c }) => JSON.stringify(c);

export function putCard(state, sent, agent) {
  if (!sent || typeof sent !== 'object') throw new Error('card is required');
  const { patch, ...card } = sent;
  const id = String(card.id || uid());
  const existing = state.cards.find((x) => x.id === id);
  const kind = kindOf(card) || existing?.kind;
  if (kind) card.kind = kind;
  if (patch != null) {
    if (!existing) throw new Error(`No card with id ${id} to patch. Send it whole first.`);
    if (!['design', 'html'].includes(kind)) throw new Error('patch changes the data of a design or html card. Send this kind of card again with its new fields.');
    card.data = applyPatch(card.data ?? existing.data, patch);
  }
  const now = new Date().toISOString();
  // A new kind starts without what only the old kind had.
  const next = clean({ ...existing, ...(existing && kind !== existing.kind && drop), ...card, id }, agent, state);
  const size = JSON.stringify(next).length;
  const all = state.cards.reduce((n, c) => n + (c.id === id ? 0 : JSON.stringify(c).length), size);
  if (all > MAX_CANVAS && !(existing && size <= JSON.stringify(existing).length)) throw new Error(`The cards on the dashboard hold too much together (the most is ${MAX_CANVAS} characters). Remove some, or save the html as a design.`);
  if (existing) {
    const before = says(existing);
    Object.assign(existing, next);
    if (says(existing) !== before) Object.assign(existing, { updatedAt: now, answered: undefined });
    return { card: existing, created: false };
  }
  if (state.cards.length >= MAX_CARDS) throw new Error(`The dashboard already has ${MAX_CARDS} cards. Remove some first.`);
  const c = { place: 'stack', kind: 'text', dismissible: true, priority: 'normal', ...next, createdAt: now, updatedAt: now };
  state.cards.push(c);
  return { card: c, created: true };
}

export function removeCard(state, id) {
  const before = state.cards.length;
  state.cards = state.cards.filter((c) => c.id !== id);
  delete state.reports[id];
  return before !== state.cards.length;
}

export function pruneExpired(state) {
  const now = Date.now();
  const before = state.cards.length;
  state.cards = state.cards.filter((c) => !c.expiresAt || new Date(c.expiresAt).getTime() > now);
  for (const id of Object.keys(state.reports)) if (!state.cards.some((c) => c.id === id)) delete state.reports[id];
  return before !== state.cards.length;
}

// ---------------------------------------------------------------- events (user -> agent)
export function addEvent(state, ev) {
  const card = state.cards.find((c) => c.id === ev.cardId);
  if (ev.value !== undefined && (JSON.stringify(ev.value) ?? '').length > MAX_VALUE) ev = { ...ev, value: `${(typeof ev.value === 'string' ? ev.value : JSON.stringify(ev.value)).slice(0, MAX_VALUE)}...` };
  const e = { id: uid(), at: new Date().toISOString(), agent: card?.owner || card?.agent || ev.agent || '', cardTitle: card?.title || '', delivered: false, ...ev };
  state.events.push(e);
  if (state.events.length > MAX_EVENTS) state.events = state.events.slice(-MAX_EVENTS);
  for (let left = JSON.stringify(state.events).length; left > MAX_LOG; left -= JSON.stringify(state.events.shift()).length);
  // Optional behaviors the card asked for.
  if (card && ev.type === 'action' && card.removeOnAction) removeCard(state, card.id);
  if (card && ev.type === 'check' && card.items) {
    const it = card.items.find((x) => x.id === ev.itemId);
    if (it) it.done = !!ev.value;
  }
  // Shown on the card until the agent changes it, so the person sees their answer went through.
  if (card && ['reply', 'action'].includes(ev.type)) card.answered = { type: ev.type, say: String(ev.type === 'reply' ? ev.value ?? '' : card.actions?.find((x) => x.id === ev.action)?.label ?? '').slice(0, 200), at: e.at };
  return e;
}

// The person changed something in a design (checked, moved, edited): the data changes at once and the agent hears what.
// Changes in a row become one event. A change that no longer fits (the agent sent new data meanwhile) is let go.
export function changeData(state, id, patch) {
  const card = state.cards.find((c) => c.id === id && ['design', 'html'].includes(c.kind));
  if (!card) return false;
  try { card.data = designs.checkData(applyPatch(card.data, patch)); } catch { return false; }
  const last = state.events.findLast((e) => e.cardId === id);
  if (last?.type === 'change' && !last.delivered && Object.keys({ ...last.patch, ...patch }).length <= 50) {
    for (const k of Object.keys(patch)) delete last.patch[k];   // so the newest change stays last
    Object.assign(last.patch, patch);
    last.at = new Date().toISOString();
  } else addEvent(state, { cardId: id, type: 'change', patch: { ...patch } });
  return true;
}

// The person moved or resized a panel: their box wins over the card's until they put it back (box null).
export function placeCard(state, id, box) {
  if (!box) { delete state.spots[id]; return true; }
  let spot;
  try { spot = cleanBox(box); } catch { return false; }
  state.spots[id] = { ...spot, over: box.over ? true : undefined, at: Date.now() };
  const old = Object.entries(state.spots).sort((a, b) => b[1].at - a[1].at).slice(MAX_SPOTS);
  for (const [k] of old) delete state.spots[k];
  return true;
}

// How a card came out on screen. A new problem reaches its agent once, as an event.
// `of` is the card's updatedAt when it was drawn: a report on what it was before says nothing about now.
export function noteReport(state, id, report, of) {
  const card = state.cards.find((c) => c.id === id);
  if (!card || (of && of !== card.updatedAt)) return false;
  const was = state.reports[id];
  const now = designs.cleanReport(report);
  const key = (r) => JSON.stringify(r?.problems?.map((p) => (p.kind === 'error' ? p.message : p.kind)) || []);
  state.reports[id] = { at: new Date().toISOString(), of: card.updatedAt, ...now };
  if (now.problems.length && key(was) !== key(now)) addEvent(state, { cardId: id, type: 'problem', problem: designs.problemWords(now.problems), width: now.width, height: now.height });
  return true;
}

export function takeEvents(state, { agent, peek = false } = {}) {
  const match = (e) => !e.delivered && (!agent || !e.agent || e.agent.toLowerCase() === agent.toLowerCase());
  const out = state.events.filter(match);
  if (!peek) out.forEach((e) => { e.delivered = true; });
  return out.map(({ delivered, ...e }) => e);
}

// The person deleted a design: its cards go too, unless the one that ships takes over again.
export function dropDesign(state, id) {
  const mine = state.designs.some((d) => d.id === id);
  state.designs = state.designs.filter((d) => d.id !== id);
  if (!mine || designs.findDesign(state, id)) return;
  for (const cardId of designs.usedBy(state, id)) {
    addEvent(state, { cardId, type: 'dismiss' });
    removeCard(state, cardId);
  }
}

// ---------------------------------------------------------------- views
// A view takes over the screen for a while with cards already put. It always ends by itself.
export const KEEPABLE = ['clock', 'greeting', 'weather', 'calendar', 'goal', 'quote', 'todo', 'links', 'search', 'sounds', 'notes', 'widgets', 'focusButton', 'focusStat', 'transit', 'agenda'];
const LAYOUTS = {
  single: [1, 1, 'A single view needs exactly 1 card'],
  columns: [2, 4, 'A columns view needs 2 to 4 cards'],
  normal: [0, 4, 'A normal view takes up to 4 cards'],
  full: [1, 1, 'A full view needs exactly 1 card'],
  grid: [1, 8, 'A grid view needs 1 to 8 cards'],
};
const MAX_VIEW_HOURS = 12;
const MAX_VIEW_ID = 60;
const MAX_VIEW_TITLE = 120;

// A grid is drawn in words: rows of card ids, one per cell, "." for an empty cell: ["plan plan next", "plan plan replies"].
function checkAreas(areas) {
  if (!Array.isArray(areas) || !areas.length || areas.length > 6) throw new Error('A grid view needs areas: 1 to 6 rows of card ids, like ["plan plan next", "plan plan replies"]');
  const rows = areas.map((r) => String(r).trim().split(/\s+/));
  const wide = rows[0].length;
  if (wide > 6 || rows.some((r) => r.length !== wide)) throw new Error('Every row of areas needs the same number of cells, at most 6');
  for (const id of new Set(rows.flat())) {
    if (id === '.') continue;
    const at = rows.flatMap((r, y) => r.flatMap((c, x) => (c === id ? [[x, y]] : [])));
    const [xs, ys] = [at.map((p) => p[0]), at.map((p) => p[1])];
    if ((Math.max(...xs) - Math.min(...xs) + 1) * (Math.max(...ys) - Math.min(...ys) + 1) !== at.length) throw new Error(`${id} has to fill one rectangle in areas`);
  }
  return rows;
}

export function showView(state, v, agent, now = Date.now()) {
  if (!v || typeof v !== 'object') throw new Error('view is required');
  const [least, most, count] = Object.hasOwn(LAYOUTS, v.layout) ? LAYOUTS[v.layout] : [];
  if (!count) throw new Error(`layout must be one of ${Object.keys(LAYOUTS).join(', ')}`);
  if (v.id != null && String(v.id).length > MAX_VIEW_ID) throw new Error(`id can be up to ${MAX_VIEW_ID} characters`);
  if (v.cards != null && !Array.isArray(v.cards)) throw new Error('cards must be an array of card ids');
  const rows = v.layout === 'grid' ? checkAreas(v.areas) : null;
  const cards = [...new Set(rows ? rows.flat().filter((c) => c !== '.') : (v.cards || []).map(String))];
  if (cards.length < least || cards.length > most) throw new Error(count);
  const missing = cards.find((id) => !state.cards.some((c) => c.id === id));
  if (missing) throw new Error(`No card with id ${missing}. Put it first.`);
  const keep = v.keep ?? (v.layout === 'full' ? [] : ['clock']);
  if (!Array.isArray(keep) || keep.some((k) => !KEEPABLE.includes(k))) throw new Error(`keep can list only ${KEEPABLE.join(', ')}`);
  if (v.until == null && v.minutes != null && !(Number(v.minutes) > 0)) throw new Error('minutes must be a positive number');
  const until = v.until != null ? new Date(v.until).getTime() : now + Number(v.minutes ?? 60) * MIN;
  if (Number.isNaN(until)) throw new Error('until is not a valid date-time');
  if (until <= now) throw new Error('until must be in the future');
  if (until - now > MAX_VIEW_HOURS * HOUR) throw new Error(`A view can last at most ${MAX_VIEW_HOURS} hours`);
  state.view = { id: String(v.id || uid()), title: txt(v.title).slice(0, MAX_VIEW_TITLE), layout: v.layout, cards, ...(rows && { areas: rows.map((r) => r.join(' ')) }), keep: [...new Set(keep)], until: new Date(until).toISOString(), agent: String(agent || 'Agent').slice(0, 40), startedAt: new Date(now).toISOString() };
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

// ---------------------------------------------------------------- schedules
// A cron with no next time within a year (29 February, just after one) has no next run: it runs its last time and ends.
const nextRun = (state, s) => { try { return nextCron(s.cron, new Date(), state.timeZone).toISOString(); } catch { return null; } };

// Cron times follow the person's zone, so a new zone moves every cron schedule's next run.
export function setTimeZone(state, tz) {
  if (!isTimeZone(tz) || tz === state.timeZone) return false;
  state.timeZone = tz;
  for (const s of state.schedules) if (s.cron) s.nextRun = nextRun(state, s) || s.nextRun;
  return true;
}

const DO_TYPES = ['card', 'message', 'task'];
export function addSchedule(state, { at, cron, do: action, name }, agent) {
  if (!action || !DO_TYPES.includes(action.type)) throw new Error(`do.type must be one of ${DO_TYPES.join(', ')}`);
  if (!at === !cron) throw new Error('Give exactly one of `at` (date-time) or `cron`');
  let first;
  if (at) {
    first = new Date(at);
    if (Number.isNaN(first.getTime())) throw new Error('at is not a valid date-time');
  } else first = nextCron(cron, new Date(), state.timeZone);
  const s = { id: uid(), name: name ? String(name) : '', agent: agent || 'Agent', at: at || undefined, cron: cron || undefined, do: action, nextRun: first.toISOString(), runs: 0 };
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
    const next = s.cron && nextRun(state, s);
    if (next) s.nextRun = next;
    else cancelSchedule(state, s.id);
    changed = true;
  }
  return changed;
}
