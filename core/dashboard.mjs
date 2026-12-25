// Dashboard core: one person's state, the ops their dashboards send, the overview and the timed work.
// Shared by the bridge (one person, a file) and a server with many people. Nothing here knows about HTTP,
// files or accounts, and nothing about a person is kept between calls: it all arrives in `state` and `ctx`.
//
// ctx, made by the host for one person (every function may be async):
//   state          the person's state, from ensure(). Changed in place, so keep passing the same object
//   timeZone       optional: their zone, used only until a dashboard reports one (then state.timeZone wins)
//   agent, source  who is calling, from caller(clientName) in tools.mjs. handleMcp fills them in itself
//   commit(change) store the state and send publicState(state) to open dashboards. With change.layout, send
//                  only that entry, as a layout event
//   command(cmd)   send a command to the open dashboards; returns how many got it
//   tabsOpen()     how many dashboards are open
//   presence()     what notePresence last returned for this person, or null
//   calendar(days) their events as { title, start, end, allDay, location, link, calendar } with times in ms,
//                  soonest first, or null when no calendar is connected
//   stops({ agency, query })   optional: transit stops matching query, as { agency, stops: [{ stop, name,
//                  direction? }] }, or a sentence that says why there are none. agency is an id from
//                  extension/js/transit/agencies.js, or undefined when the person hasn't chosen one
//   guide, kit, version   the agent guide, the design kit CSS and the server version, as text
//   wait(check, ms)  optional, for a host that takes dashboards' ops while a tool call runs: resolves with the first
//                  truthy check(state) on the person's latest state, or null after ms. Lets put_card and save_design
//                  answer with how a design came out on screen. Without it that arrives as an event

import * as canvas from './canvas.mjs';
import * as designs from './designs.mjs';
import * as routine from './routine.mjs';
import { uid } from './ids.mjs';
import { isTimeZone, localDate } from './time.mjs';
import { NO_TRANSIT, checkTransit, stillToCome } from '../extension/js/transit/agent.js';

// ---------------------------------------------------------------- state
export const createState = () => ensure({});

// Takes a saved state from any earlier version and fills in what it lacks.
export function ensure(saved) {
  const state = Object.assign({ tasks: [], goal: { text: '', date: '', done: false }, focusLog: {}, focusSessions: {}, widgets: { clocks: [], countdowns: [], metrics: [] }, notes: [], top: { items: [], at: 0, source: '', finished: [] }, layout: [], updatedAt: 0, calendarSources: [], transit: { ...NO_TRANSIT, departures: [] } }, saved);
  canvas.ensure(state);
  routine.ensure(state);
  return state;
}

// What dashboards receive. Events, calendar links, the finished history and the person's routine choices stay behind.
export const publicState = (state) => ({ tasks: state.tasks, goal: state.goal, top: { items: state.top.items, at: state.top.at, source: state.top.source }, focusLog: state.focusLog, focusSessions: state.focusSessions, widgets: state.widgets, notes: state.notes, cards: state.cards, designs: designs.publicDesigns(state), spots: state.spots, schedules: state.schedules, timeZone: state.timeZone, view: state.view, wishes: state.wishes, routine: routine.publicRoutine(state), transit: stillToCome(state.transit), updatedAt: state.updatedAt });

// The host's zone counts only until a dashboard has reported the person's own.
export function useZone(state, timeZone) {
  if (!state.timeZone && isTimeZone(timeZone)) state.timeZone = timeZone;
}
const today = (state) => localDate(Date.now(), state.timeZone);

// Saves and sends a change to the person's data. updatedAt marks it, and a dashboard that was offline only pushes
// its own copy (tasks, goal, notes, widgets) if it is newer, so bookkeeping that isn't the person's data uses save().
export async function commit(ctx) {
  canvas.settleView(ctx.state);   // a view whose cards just went away ends now
  ctx.state.updatedAt = Date.now();
  await ctx.commit();
}
// Check-ins, delivered events, the time zone, card expiry and the overdue flag.
export async function save(ctx) {
  canvas.settleView(ctx.state);
  await ctx.commit();
}

// ---------------------------------------------------------------- operations (shared by REST, dashboard sync and tools)
function findTask(state, ref) {
  if (!ref) return null;
  return state.tasks.find((t) => t.id === ref)
    || state.tasks.find((t) => t.title.toLowerCase() === String(ref).toLowerCase())
    || state.tasks.find((t) => !t.done && t.title.toLowerCase().includes(String(ref).toLowerCase()));
}

export const ops = {
  addTask(state, { title, list = 'today', source = 'ai', id }) {
    if (!title || !String(title).trim()) throw new Error('title is required');
    const task = { id: id || uid(), title: String(title).trim().slice(0, 300), done: false, list: list === 'inbox' ? 'inbox' : 'today', createdAt: Date.now(), doneAt: null, source };
    state.tasks.push(task);
    return task;
  },
  updateTask(state, { id, title, done, list }) {
    const t = findTask(state, id);
    if (!t) throw new Error(`No task matching "${id}"`);
    if (title != null) t.title = String(title).trim().slice(0, 300);
    if (list === 'today' || list === 'inbox') t.list = list;
    if (done != null) { t.done = !!done; t.doneAt = t.done ? Date.now() : null; }
    return t;
  },
  deleteTask(state, { id }) {
    const t = findTask(state, id);
    if (!t) throw new Error(`No task matching "${id}"`);
    state.tasks = state.tasks.filter((x) => x !== t);
    return t;
  },
  listTasks: (state, list) => state.tasks.filter((t) => (list === 'all' ? true : list === 'done' ? t.done : t.list === list && !t.done)),
  reorder(state, { ids }) {
    const pos = new Map(ids.map((id, i) => [id, i]));
    state.tasks.sort((a, b) => (pos.get(a.id) ?? 1e9) - (pos.get(b.id) ?? 1e9));
  },
  clearCompleted(state) {
    const n = state.tasks.filter((t) => t.done).length;
    state.tasks = state.tasks.filter((t) => !t.done);
    return n;
  },
  setGoal(state, { text }) {
    state.goal = { text: String(text || '').trim().slice(0, 200), date: text ? today(state) : '', done: false };
    return state.goal;
  },
  goalDone(state, { done = true }) {
    if (state.goal.date !== today(state) || !state.goal.text) throw new Error('There is no main goal set for today');
    state.goal.done = !!done;
    return state.goal;
  },
  // Replace the top three. A task you already checked off stays checked if it is sent again within a day.
  setTop(state, { tasks, source = 'ai' }) {
    const list = (Array.isArray(tasks) ? tasks : []).map((t) => ({ title: String(t?.title || '').trim().slice(0, 140), why: String(t?.why || '').trim().slice(0, 160) })).filter((t) => t.title);
    if (!list.length || list.length > 3) throw new Error('Send one to three tasks, each with a title');
    const same = (a, b) => a.trim().toLowerCase() === b.trim().toLowerCase();
    const recent = state.top.finished.filter((f) => Date.now() - f.at < 86_400_000);
    state.top = {
      ...state.top, at: Date.now(), source,
      items: list.map((t) => {
        const was = state.top.items.find((x) => same(x.title, t.title));
        return { id: was?.id || uid(), ...t, done: recent.some((f) => same(f.title, t.title)) };
      }),
    };
    return state.top.items;
  },
  // Replace the departures an agent keeps for the bus panel. Nothing changes unless at least one can be shown;
  // an empty list clears them. Gives back what was left out, in words.
  setDepartures(state, input, source) {
    const { value, errors } = checkTransit({ ...input, source, updatedAt: undefined });
    if (!value) throw new Error(errors.join('; '));
    const next = stillToCome(value);
    if (input.departures.length && !next.departures.length) throw new Error(errors.join('; ') || 'Every departure you sent has already left');
    state.transit = next.departures.length ? next : { ...NO_TRANSIT, departures: [] };
    return errors;
  },
  topDone(state, { id, done = true }) {
    const t = state.top.items.find((x) => x.id === id);
    if (!t || t.done === !!done) return;
    t.done = !!done;
    const others = state.top.finished.filter((f) => f.title !== t.title);
    state.top.finished = (t.done ? [...others, { title: t.title, at: Date.now() }] : others).slice(-30);
  },
  logFocus(state, { day, seconds }) {
    state.focusLog[day] = (state.focusLog[day] || 0) + Number(seconds || 0);
  },
};

// Applies one op sent by a dashboard as it changes things locally. The caller commits.
export function applyClientOp(state, op, { timeZone } = {}) {
  useZone(state, timeZone);
  switch (op.type) {
    case 'task.add': if (!state.tasks.some((t) => t.id === op.task.id)) state.tasks.push(op.task); break;
    case 'task.update': try { ops.updateTask(state, { id: op.id, ...op.patch }); } catch { /* already gone */ } break;
    case 'task.delete': state.tasks = state.tasks.filter((t) => t.id !== op.id); break;
    case 'task.order': ops.reorder(state, { ids: op.ids }); break;
    case 'goal.set': ops.setGoal(state, { text: op.text }); break;
    case 'goal.done': if (state.goal.text) state.goal.done = !!op.done; break;
    case 'goal.clear': ops.setGoal(state, { text: '' }); break;
    case 'top.done': ops.topDone(state, { id: op.id, done: op.done }); break;
    case 'focus.log': ops.logFocus(state, op); break;
    case 'focus.session': state.focusSessions[op.day] = (state.focusSessions[op.day] || 0) + 1; break;
    case 'card.event': canvas.addEvent(state, { cardId: op.cardId, type: op.eventType, action: op.action, columnId: op.columnId, itemId: op.itemId, value: op.value }); break;
    case 'card.dismiss': canvas.addEvent(state, { cardId: op.cardId, type: 'dismiss' }); canvas.removeCard(state, op.cardId); break;
    // Data changed in a design, a panel moved, how a card or a tried design came out. What no longer fits is let go.
    case 'card.data': canvas.changeData(state, op.cardId, op.patch); break;
    case 'card.place': canvas.placeCard(state, op.cardId, op.box); break;
    case 'card.report': canvas.noteReport(state, op.cardId, op.report, op.of); break;
    case 'design.report': designs.noteTried(state, op); break;
    case 'design.delete': canvas.dropDesign(state, op.id); break;
    case 'schedule.cancel': canvas.cancelSchedule(state, op.id); break;
    case 'view.end': canvas.endView(state, 'person', op.viewId, op.startedAt); break;
    case 'wishes.set': routine.setWishes(state, op.text); break;
    case 'routine.pause': routine.pauseItem(state, op.id, op.enabled); routine.updateStale(state); break;
    case 'routine.delete': routine.deleteItem(state, op.id); routine.updateStale(state); break;
    case 'note.add': if (!state.notes.some((n) => n.id === op.note.id)) state.notes.push(op.note); break;
    case 'note.update': { const n = state.notes.find((x) => x.id === op.id); if (n) { n.text = op.text; n.updatedAt = Date.now(); } break; }
    case 'note.delete': state.notes = state.notes.filter((n) => n.id !== op.id); break;
    case 'widgets.set': if (['clocks', 'countdowns', 'metrics'].includes(op.kind)) state.widgets[op.kind] = op.items; break;
    default: throw new Error(`Unknown op ${op.type}`);
  }
}

// Takes a dashboard's whole copy after it worked offline, if it is newer. True if it was; the caller commits.
export function mergeOffline(state, copy) {
  if (!((copy.updatedAt || 0) > state.updatedAt)) return false;
  Object.assign(state, { tasks: copy.tasks || [], goal: copy.goal || state.goal, focusLog: copy.focusLog || state.focusLog, focusSessions: copy.focusSessions || state.focusSessions, widgets: copy.widgets || state.widgets, notes: copy.notes || state.notes });
  for (const t of copy.top?.items || []) ops.topDone(state, { id: t.id, done: t.done });   // the agent owns the list; only checks come from the dashboard
  return true;
}

// ---------------------------------------------------------------- open dashboards
// What ctx.presence() should return after a dashboard's status report. The layout is kept from the last
// dashboard that reported one, also after it closes.
export function notePresence(last, body) {
  const at = Date.now();
  return { ...body, at, layout: body.layout && typeof body.layout === 'object' ? { values: body.layout, at } : last?.layout || null };
}

// Sends a command to the open dashboards and says what happened.
export async function sendCommand(ctx, cmd) {
  const n = await ctx.command(cmd);
  if (!n) return 'No dashboard is open right now, so nothing happened on screen. Open a new tab to see it.';
  return `Sent to ${n} open dashboard${n > 1 ? 's' : ''}.`;
}

function fmtMin(sec) {
  const m = Math.floor(sec / 60);
  return m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m}m`;
}
export async function summary(ctx) {
  const { state } = ctx;
  useZone(state, ctx.timeZone);
  const events = (await ctx.calendar(2) || []).filter((e) => e.end > Date.now()).slice(0, 5);
  const presence = await ctx.presence();
  const live = presence && Date.now() - presence.at < 90_000 ? presence : null;
  const open = !!live || await ctx.tabsOpen() > 0;
  const date = today(state);
  const goal = state.goal.date === date && state.goal.text ? state.goal : null;
  return {
    date,
    mainGoal: goal ? { text: goal.text, done: goal.done } : null,
    topThree: state.top.items.map(({ title, why, done }) => ({ title, why, done })),
    finishedTopTasks: state.top.finished.map((f) => ({ title: f.title, at: new Date(f.at).toISOString() })),
    today: state.tasks.filter((t) => t.list === 'today').map(({ id, title, done, source }) => ({ id, title, done, source })),
    inboxCount: ops.listTasks(state, 'inbox').length,
    focusedToday: fmtMin(state.focusLog[date] || 0),
    upcoming: events.map((e) => ({ title: e.title, start: new Date(e.start).toISOString(), allDay: e.allDay, link: e.link || undefined })),
    cards: state.cards.map(({ id, title, agent, place, kind, design, expiresAt }) => ({ id, title, agent, place, kind, design, expiresAt })),
    dashboard: live ? { open, focusMode: live.focusMode, timer: live.timer, sound: live.sound, photo: live.photo } : { open },
  };
}

// ---------------------------------------------------------------- timed work
// Card expiry, the end of a view, the overdue flag and due schedules. The host calls it every so often (the
// bridge every 20 s). Commits by itself and returns true if anything changed.
export async function runDue(ctx) {
  const { state } = ctx;
  useZone(state, ctx.timeZone);
  const tabs = await ctx.tabsOpen();
  const messages = [];
  const expired = canvas.pruneExpired(state);
  const ended = canvas.settleView(state);
  const stale = routine.updateStale(state);   // so open dashboards and the status page see it
  const ran = canvas.runDue(state, (s) => {
    const d = s.do;
    if (d.type === 'card') canvas.putCard(state, d.card, s.agent);
    else if (d.type === 'task') ops.addTask(state, { title: d.title, list: d.list, source: 'ai' });
    else if (d.type === 'message') {
      if (tabs) messages.push({ type: 'notify', text: String(d.text).slice(0, 160) });
      else canvas.putCard(state, { id: `msg-${s.id}`, title: s.name || 'Reminder', kind: 'text', text: String(d.text), ttlMinutes: 720 }, s.agent);
    }
  });
  if (ran) await commit(ctx);   // a schedule may add a task
  else if (expired || ended || stale) await save(ctx);
  for (const m of messages) await ctx.command(m);   // after saving, so a failed send never runs a schedule twice
  return ran || expired || ended || stale;
}
