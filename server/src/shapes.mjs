// What a dashboard may send, checked before core sees it. Every op is rebuilt from the keys listed here, so nothing
// unknown, oversized or oddly typed gets into anyone's state. Errors are plain, since the extension may show them.
import { isObject } from './util.mjs';

const no = (message) => { throw new Error(message); };
const quote = (n) => n.toLocaleString('en-US');

// Each check takes (value, name) and gives back the clean value, or throws.
const str = (max, { min = 0 } = {}) => (v, name) => (typeof v !== 'string' ? no(`${name} must be text`) : v.length > max ? no(`${name} is over ${quote(max)} characters`) : v.trim().length < min ? no(`${name} is empty`) : v);
const id = str(200, { min: 1 });
const bool = (v, name) => (typeof v === 'boolean' ? v : no(`${name} must be true or false`));
const num = (min, max) => (v, name) => (Number.isFinite(v) && v >= min && v <= max ? v : no(`${name} must be a number from ${quote(min)} to ${quote(max)}`));
const time = num(0, 8.64e15);
const oneOf = (...all) => (v, name) => (all.includes(v) ? v : no(`${name} must be one of ${all.join(', ')}`));
const day = (v, name) => (typeof v === 'string' && /^\d{4}-\d\d-\d\d$/.test(v) && !Number.isNaN(Date.parse(v)) ? v : no(`${name} must be a date like 2026-01-31`));
const maybe = (check, otherwise) => (v, name) => (v == null ? (typeof otherwise === 'function' ? otherwise() : otherwise) : check(v, name));
const list = (check, max) => (v, name) => (!Array.isArray(v) ? no(`${name} must be a list`) : v.length > max ? no(`${name} has over ${quote(max)} entries`) : v.map((x, i) => check(x, `${name}[${i}]`)));
const shape = (keys) => (v, name) => {
  if (!isObject(v)) no(`${name} must be an object`);
  const out = {};
  for (const [k, check] of Object.entries(keys)) {
    const value = check(Object.hasOwn(v, k) ? v[k] : undefined, `${name}.${k}`);
    if (value !== undefined) out[k] = value;
  }
  return out;
};
const anything = (max) => (v, name) => (JSON.stringify(v).length > max ? no(`${name} is over ${quote(max)} characters`) : v);

const task = shape({ id, title: str(1000, { min: 1 }), done: maybe(bool, false), list: maybe(oneOf('today', 'inbox'), 'today'), createdAt: maybe(time, Date.now), doneAt: maybe(time, null), source: maybe(str(40), 'you') });
const note = shape({ id, text: str(200_000), updatedAt: maybe(time, Date.now), source: maybe(str(40), 'you') });
const words = (max) => (v, name) => str(max)(typeof v === 'number' ? String(v) : v, name);
export const WIDGETS = {
  clocks: shape({ id, label: str(200), tz: str(100) }),
  countdowns: shape({ id, title: str(300), date: str(60) }),
  metrics: shape({ id, label: str(200), value: words(200), unit: maybe(words(40), ''), updatedAt: maybe(time) }),
};
const MAX_TILES = 60;
const goalText = str(1000);
// A change to a design's data: a few paths and any values. And how a card came out on screen (core cuts long messages).
const small = (keys, max) => (v, name) => (!isObject(v) ? no(`${name} must be an object`) : Object.keys(v).length > keys ? no(`${name} has over ${keys} entries`) : anything(max)(v, name));
const seen = (more) => shape({ ...more, width: num(0, 1e6), height: num(0, 1e6), text: maybe(str(1000)), problems: list(shape({ kind: str(20), message: maybe(str(1000), '') }), 6) });

const OPS = {
  'task.add': { task },
  'task.update': { id, patch: shape({ title: maybe(str(1000, { min: 1 })), done: maybe(bool), list: maybe(oneOf('today', 'inbox')) }) },
  'task.delete': { id },
  'task.order': { ids: list(id, 5000) },
  'goal.set': { text: goalText },
  'goal.done': { done: bool },
  'goal.clear': {},
  'top.done': { id, done: bool },
  'focus.log': { day, seconds: num(0, 86_400) },
  'focus.session': { day },
  'card.event': { cardId: id, eventType: str(40, { min: 1 }), action: maybe(str(200)), columnId: maybe(str(200)), itemId: maybe(str(200)), value: maybe(anything(10_000)) },
  'card.dismiss': { cardId: id },
  'card.data': { cardId: id, patch: small(50, 60_000) },
  'card.place': { cardId: id, box: maybe(shape({ x: maybe(num(0, 1)), y: maybe(num(0, 1)), w: maybe(num(0, 4000)), h: maybe(num(0, 4000)), over: maybe(bool) }), null) },
  'card.report': { cardId: id, of: maybe(str(60)), report: seen({}) },
  'design.report': { id, version: num(1, 1e9), tries: list(seen({ with: str(20) }), 6) },
  'design.delete': { id },
  'schedule.cancel': { id },
  'view.end': { viewId: maybe(id), startedAt: maybe(str(60)) },
  'wishes.set': { text: str(10_000) },   // core keeps the first 2,000
  'routine.pause': { id, enabled: bool },
  'routine.delete': { id },
  'note.add': { note },
  'note.update': { id, text: str(200_000) },
  'note.delete': { id },
};

export function cleanOp(op) {
  if (!isObject(op) || typeof op.type !== 'string') no('An op needs a type');
  if (op.type === 'widgets.set') {
    const kind = oneOf(...Object.keys(WIDGETS))(op.kind, 'kind');
    return { type: op.type, kind, items: list(WIDGETS[kind], MAX_TILES)(op.items, 'items') };
  }
  if (!Object.hasOwn(OPS, op.type)) no(`There is no op called ${op.type.slice(0, 60)}`);
  const out = { type: op.type };
  for (const [k, check] of Object.entries(OPS[op.type])) {
    const value = check(Object.hasOwn(op, k) ? op[k] : undefined, k);
    if (value !== undefined) out[k] = value;
  }
  return out;
}

// What a tab says it is doing right now.
const status = shape({ focusMode: maybe(bool), timer: maybe(anything(500)), sound: maybe(str(300)), photo: maybe(str(300)) });
export const cleanPresence = (v) => status(v, 'presence');

// A browser's own copy, on a first sign-in or from a backup. Entries that don't fit are left out, the rest is kept.
const keep = (v, check, max) => (Array.isArray(v) ? v.slice(0, max).flatMap((x) => { try { return [check(x, 'entry')]; } catch { return []; } }) : undefined);
const perDay = (v, max) => (isObject(v) ? Object.fromEntries(Object.entries(v).filter(([d, n]) => /^\d{4}-\d\d-\d\d$/.test(d) && Number.isFinite(n) && n >= 0 && n <= max).slice(-5000)) : undefined);
// What agents made, for someone moving here from a server of their own. Core checks each one again as it goes in.
const made = (v, name) => { id(v?.id, `${name}.id`); return anything(200_000)(v, name); };

export function cleanImport(data) {
  const goal = isObject(data.goal) && typeof data.goal.text === 'string' ? data.goal : null;
  const out = {
    tasks: keep(data.tasks, task, 10_000),
    notes: keep(data.notes, note, 5000),
    focusLog: perDay(data.focusLog, 86_400),
    focusSessions: perDay(data.focusSessions, 1000),
    goal: goal ? { text: goal.text.slice(0, 200), date: /^\d{4}-\d\d-\d\d$/.test(goal.date) ? goal.date : '', done: goal.done === true } : undefined,
    wishes: typeof data.wishes?.text === 'string' ? data.wishes.text : undefined,
    widgets: Object.fromEntries(Object.entries(WIDGETS).flatMap(([kind, check]) => { const items = keep(data.widgets?.[kind], check, MAX_TILES); return items ? [[kind, items]] : []; })),
    checks: keep(data.top?.items, shape({ id, done: bool }), 10) || [],
    agents: {
      top: keep(data.top?.items, shape({ title: str(300, { min: 1 }), why: maybe(str(300)), done: maybe(bool) }), 3) || [],
      cards: keep(data.cards, made, 40) || [],
      designs: keep(data.designs, made, 60) || [],
      spots: isObject(data.spots) ? Object.entries(data.spots).slice(0, 200) : [],
      schedules: keep(data.schedules, made, 100) || [],
      routine: keep(data.routine?.items, made, 20) || [],
      owner: typeof data.routine?.owner === 'string' ? data.routine.owner : '',
      transit: isObject(data.transit) ? anything(100_000)(data.transit, 'transit') : undefined,
      source: typeof data.top?.source === 'string' ? data.top.source.slice(0, 40) : undefined,
    },
  };
  return Object.fromEntries(Object.entries(out).filter(([, v]) => v !== undefined));
}
