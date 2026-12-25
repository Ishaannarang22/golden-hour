// What each change (an op from store.mutate) does to the dashboard's data, the same way the server does it.
// Changes still waiting to be sent are laid over what the server says with this, and other open tabs follow along.
import { applyPatch } from './patch.js';

const patch = (list, id, fn) => (list || []).map((x) => (x.id === id ? { ...x, ...fn(x) } : x));
const without = (list, id) => (list || []).filter((x) => x.id !== id);
const withNew = (list, item) => ((list || []).some((x) => x.id === item.id) ? list : [...(list || []), item]);
const day = (at) => { const d = new Date(at); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

const APPLY = {
  'task.add': (d, { task }) => ({ tasks: withNew(d.tasks, task) }),
  'task.update': (d, { id, patch: p }, at) => ({ tasks: patch(d.tasks, id, () => ({ ...p, ...('done' in p ? { doneAt: p.done ? at : null } : {}) })) }),
  'task.delete': (d, { id }) => ({ tasks: without(d.tasks, id) }),
  'task.order': (d, { ids }) => { const pos = new Map(ids.map((id, i) => [id, i])); return { tasks: [...d.tasks].sort((a, b) => (pos.get(a.id) ?? 1e9) - (pos.get(b.id) ?? 1e9)) }; },
  'goal.set': (d, { text }, at) => ({ goal: { text, date: day(at), done: false } }),
  'goal.done': (d, { done }) => (d.goal.text ? { goal: { ...d.goal, done } } : {}),
  'goal.clear': () => ({ goal: { text: '', date: '', done: false } }),
  'top.done': (d, { id, done }) => ({ top: { ...d.top, items: patch(d.top.items, id, () => ({ done })) } }),
  'focus.log': (d, { day: on, seconds }) => ({ focusLog: { ...d.focusLog, [on]: (d.focusLog[on] || 0) + seconds } }),
  'focus.session': (d, { day: on }) => ({ focusSessions: { ...d.focusSessions, [on]: (d.focusSessions[on] || 0) + 1 } }),
  'card.event': (d, { cardId, eventType, itemId, value }) => {
    const card = d.cards.find((c) => c.id === cardId);
    if (eventType === 'action' && card?.removeOnAction) return { cards: without(d.cards, cardId) };
    return eventType === 'check' ? { cards: patch(d.cards, cardId, (c) => ({ items: patch(c.items, itemId, () => ({ done: !!value })) })) } : {};
  },
  'card.dismiss': (d, { cardId }) => ({ cards: without(d.cards, cardId) }),
  // A change that no longer fits, since the agent sent new data meanwhile, is let go.
  'card.data': (d, { cardId, patch: p }) => ({ cards: patch(d.cards, cardId, (c) => { try { return ['design', 'html'].includes(c.kind) ? { data: applyPatch(c.data, p) } : {}; } catch { return {}; } }) }),
  'card.place': (d, { cardId, box }) => { const { [cardId]: was, ...rest } = d.spots || {}; return { spots: box ? { ...rest, [cardId]: box } : rest }; },
  // With the cards that use it. If one that ships takes over again, the server's answer brings them back.
  'design.delete': (d, { id }) => ({ designs: without(d.designs, id), cards: d.cards.filter((c) => c.design !== id) }),
  'schedule.cancel': (d, { id }) => ({ schedules: without(d.schedules, id) }),
  'view.end': (d, { viewId, startedAt }) => (d.view && (!viewId || viewId === d.view.id) && (!startedAt || startedAt === d.view.startedAt) ? { view: null } : {}),
  'wishes.set': (d, { text }, at) => ({ wishes: { text: text.trim().slice(0, 2000), updatedAt: at } }),
  'routine.pause': (d, { id, enabled }) => ({ routine: { ...d.routine, items: patch(d.routine.items, id, () => ({ enabled: !!enabled })) } }),
  'routine.delete': (d, { id }) => ({ routine: { ...d.routine, items: without(d.routine.items, id) } }),
  'note.add': (d, { note }) => ({ notes: withNew(d.notes, note) }),
  'note.update': (d, { id, text }, at) => ({ notes: patch(d.notes, id, () => ({ text, updatedAt: at })) }),
  'note.delete': (d, { id }) => ({ notes: without(d.notes, id) }),
  'widgets.set': (d, { kind, items }) => ({ widgets: { ...d.widgets, [kind]: items } }),
};

export function applyOp(data, op, at = Date.now()) {
  return APPLY[op.type] ? { ...data, ...APPLY[op.type](data, op, at) } : data;
}

// Changes that only take something away. They always fit, even when the account is full.
export const SHRINKS = new Set(['task.delete', 'note.delete', 'card.dismiss', 'design.delete', 'schedule.cancel', 'routine.delete', 'view.end']);
// What the dashboard tells agents by itself, about how something came out. Nothing the person did, so nothing to tell them.
export const REPORTS = new Set(['card.report', 'design.report']);

// The thing a change is about, so two changes to the same thing keep their order.
export const about = (op) => op.id || op.cardId || op.task?.id || op.note?.id || op.kind || op.type.split('.')[0];

// Whether `next` makes a change still waiting needless: a later version of the same thing, or it is gone altogether.
const LATEST = new Set(['note.update', 'widgets.set', 'wishes.set', 'task.order', 'card.place', ...REPORTS]);
const GONE = { 'task.delete': ['task.add', 'task.update'], 'note.delete': ['note.add', 'note.update'] };
export const replaces = (next, waiting) => about(next) === about(waiting)
  && ((LATEST.has(next.type) && next.type === waiting.type) || !!GONE[next.type]?.includes(waiting.type));
