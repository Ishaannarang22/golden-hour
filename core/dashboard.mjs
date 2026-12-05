// Dashboard core: the synced state, the ops the dashboard sends, and the agent tools.
// Pure logic over a `state` object and the user's time zone. The bridge and the cloud each
// pass a `ctx` that wires it to their storage and open tabs:
//   { state, timeZone, guide, kit, version, defaultClient,
//     commit(), command(cmd), tabsOpen(), presence(), calendar(days) }
// kit, version and defaultClient are for core/mcp.mjs, which adds agent and source (who is
// calling) before each tool call.

import * as canvas from './canvas.mjs';
import { uid } from './ids.mjs';
import { dayIn } from './time.mjs';

// ---------------------------------------------------------------- state
export const SYNCED_KEYS = ['tasks', 'goal', 'top', 'focusLog', 'focusSessions', 'widgets', 'notes', 'cards', 'schedules'];
export const WIDGET_KINDS = ['clocks', 'countdowns', 'metrics'];
const MAX_SEEN_OPS = 500;
const TOP_MEMORY_MS = 86_400_000;   // a finished top task stays checked if an agent sends it again within a day
const MAX_FINISHED_TOP = 30;

export function createState() {
  return {
    tasks: [],
    goal: { text: '', date: '', done: false },
    // The agent owns the list; dashboards only check items off. finished never leaves the server.
    top: { items: [], at: 0, source: '', finished: [] },
    focusLog: {},
    focusSessions: {},
    widgets: { clocks: [], countdowns: [], metrics: [] },
    notes: [],
    updatedAt: 0,
    cards: [],
    events: [],
    schedules: [],
    seenOps: [],
  };
}

export function publicState(state) {
  const out = {};
  for (const k of SYNCED_KEYS) out[k] = state[k];
  out.top = { items: state.top.items, at: state.top.at, source: state.top.source };
  out.updatedAt = state.updatedAt;
  return out;
}

// ---------------------------------------------------------------- operations (shared by REST, dashboard sync and tools)
export function findTask(state, ref) {
  if (!ref) return null;
  const r = String(ref).toLowerCase();
  return state.tasks.find((t) => t.id === ref)
    || state.tasks.find((t) => t.title.toLowerCase() === r)
    || state.tasks.find((t) => !t.done && t.title.toLowerCase().includes(r));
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
  reorder(state, { ids }) {
    const pos = new Map(ids.map((id, i) => [id, i]));
    state.tasks.sort((a, b) => (pos.get(a.id) ?? 1e9) - (pos.get(b.id) ?? 1e9));
  },
  clearCompleted(state) {
    const n = state.tasks.filter((t) => t.done).length;
    state.tasks = state.tasks.filter((t) => !t.done);
    return n;
  },
  // `at` is when the goal was set, so a goal replayed after a day offline keeps its own date.
  setGoal(state, { text, at = Date.now() }, timeZone) {
    state.goal = { text: String(text || '').trim().slice(0, 200), date: text ? dayIn(timeZone, at) : '', done: false };
    return state.goal;
  },
  goalDone(state, { done = true }, timeZone) {
    if (state.goal.date !== dayIn(timeZone) || !state.goal.text) throw new Error('There is no main goal set for today');
    state.goal.done = !!done;
    return state.goal;
  },
  // Replace the top three. A task you already checked off stays checked if it is sent again within a day.
  setTop(state, { tasks, source = 'ai' }) {
    const list = (Array.isArray(tasks) ? tasks : []).map((t) => ({ title: String(t?.title || '').trim().slice(0, 140), why: String(t?.why || '').trim().slice(0, 160) })).filter((t) => t.title);
    if (!list.length || list.length > 3) throw new Error('Send one to three tasks, each with a title');
    const same = (a, b) => a.trim().toLowerCase() === b.trim().toLowerCase();
    const recent = state.top.finished.filter((f) => Date.now() - f.at < TOP_MEMORY_MS);
    state.top = {
      ...state.top, at: Date.now(), source,
      items: list.map((t) => {
        const was = state.top.items.find((x) => same(x.title, t.title));
        return { id: was?.id || uid(), ...t, done: recent.some((f) => same(f.title, t.title)) };
      }),
    };
    return state.top.items;
  },
  topDone(state, { id, done = true }) {
    const t = state.top.items.find((x) => x.id === id);
    if (!t || t.done === !!done) return;
    t.done = !!done;
    const others = state.top.finished.filter((f) => f.title !== t.title);
    state.top.finished = (t.done ? [...others, { title: t.title, at: Date.now() }] : others).slice(-MAX_FINISHED_TOP);
  },
  logFocus(state, { day, seconds }) {
    state.focusLog[day] = (state.focusLog[day] || 0) + Number(seconds || 0);
  },
};

const isRecord = (v) => v != null && typeof v === 'object' && !Array.isArray(v);
const hasId = (v) => isRecord(v) && (typeof v.id === 'string' ? v.id !== '' : Number.isFinite(v.id));
const isDay = (v) => typeof v === 'string' && v !== '' && v.length <= 20;

// A widget the tools can work with: it has an id, and a metric has a label (set_metric matches on it).
export function validWidget(kind, item) {
  return hasId(item) && (kind !== 'metrics' || typeof item.label === 'string');
}

// The shape each op from a tab needs, so a bad one never reaches the state (or breaks a tool later).
const OP_SHAPES = {
  'task.add': (op) => hasId(op.task) && typeof op.task.title === 'string',
  'task.update': (op) => isRecord(op.patch),
  'task.order': (op) => Array.isArray(op.ids),
  'note.add': (op) => hasId(op.note) && typeof op.note.text === 'string',
  'note.update': (op) => typeof op.text === 'string',
  'widgets.set': (op) => WIDGET_KINDS.includes(op.kind) && Array.isArray(op.items) && op.items.every((item) => validWidget(op.kind, item)),
  'focus.log': (op) => isDay(op.day) && Number.isFinite(Number(op.seconds)),
  'focus.session': (op) => isDay(op.day),
};

// Ops sent by the dashboard as it changes things locally. Returns false for an op already applied.
// Throws for an unknown op or one with a bad shape, leaving the state as it was.
export function applyClientOp(state, op, { timeZone }) {
  state.seenOps ||= [];
  if (op.opId && state.seenOps.includes(op.opId)) return false;
  if (OP_SHAPES[op.type] && !OP_SHAPES[op.type](op)) throw new Error(`Bad ${op.type} op`);
  switch (op.type) {
    case 'task.add': if (!state.tasks.some((t) => t.id === op.task.id)) state.tasks.push(op.task); break;
    case 'task.update': try { ops.updateTask(state, { id: op.id, ...op.patch }); } catch { /* already gone */ } break;
    case 'task.delete': state.tasks = state.tasks.filter((t) => t.id !== op.id); break;
    case 'task.order': ops.reorder(state, { ids: op.ids }); break;
    case 'goal.set': ops.setGoal(state, { text: op.text, at: op.at ?? Date.now() }, timeZone); break;
    case 'goal.done': if (state.goal.text) state.goal.done = !!op.done; break;
    case 'goal.clear': ops.setGoal(state, { text: '' }, timeZone); break;
    case 'top.done': ops.topDone(state, { id: op.id, done: op.done }); break;
    case 'focus.log': ops.logFocus(state, op); break;
    case 'focus.session': state.focusSessions[op.day] = (state.focusSessions[op.day] || 0) + 1; break;
    case 'card.event': canvas.addEvent(state, { cardId: op.cardId, type: op.eventType, action: op.action, itemId: op.itemId, value: op.value }); break;
    case 'card.dismiss': canvas.addEvent(state, { cardId: op.cardId, type: 'dismiss' }); canvas.removeCard(state, op.cardId); break;
    case 'schedule.cancel': canvas.cancelSchedule(state, op.id); break;
    case 'note.add': if (!state.notes.some((n) => n.id === op.note.id)) state.notes.push(op.note); break;
    case 'note.update': { const n = state.notes.find((x) => x.id === op.id); if (n) { n.text = op.text; n.updatedAt = Date.now(); } break; }
    case 'note.delete': state.notes = state.notes.filter((n) => n.id !== op.id); break;
    case 'widgets.set': state.widgets[op.kind] = op.items; break;
    default: throw new Error(`Unknown op ${op.type}`);
  }
  if (op.opId) {
    state.seenOps.push(op.opId);
    if (state.seenOps.length > MAX_SEEN_OPS) state.seenOps = state.seenOps.slice(-MAX_SEEN_OPS);
  }
  return true;
}

// ---------------------------------------------------------------- schedules
// Performs one due schedule's action; pass it to canvas.runDue. A message goes to the open tabs,
// or becomes a card for 12 hours when none is open. The caller commits.
export function runSchedule(state, s, ctx) {
  const d = s.do;
  if (d.type === 'card') canvas.putCard(state, d.card, s.agent);
  else if (d.type === 'task') ops.addTask(state, { title: d.title, list: d.list, source: 'ai' });
  else if (d.type === 'message') {
    if (ctx.tabsOpen()) ctx.command({ type: 'notify', text: String(d.text).slice(0, 160) });
    else canvas.putCard(state, { id: `msg-${s.id}`, title: s.name || 'Reminder', kind: 'text', text: String(d.text), ttlMinutes: 720 }, s.agent);
  }
}

// ---------------------------------------------------------------- dashboard summary
function fmtMin(sec) {
  const m = Math.floor(sec / 60);
  return m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m}m`;
}

export async function summary(ctx) {
  const { state, timeZone } = ctx;
  const today = dayIn(timeZone);
  const goal = state.goal.date === today && state.goal.text ? state.goal : null;
  const todayTasks = state.tasks.filter((t) => t.list === 'today');
  const now = Date.now();
  const events = (await ctx.calendar(2)).events.filter((e) => new Date(e.end).getTime() > now).slice(0, 5);
  const live = ctx.presence();
  return {
    date: today,
    mainGoal: goal ? { text: goal.text, done: goal.done } : null,
    topThree: state.top.items.map(({ title, why, done }) => ({ title, why, done })),
    finishedTopTasks: state.top.finished.map((f) => ({ title: f.title, at: new Date(f.at).toISOString() })),
    today: todayTasks.map(({ id, title, done, source }) => ({ id, title, done, source })),
    inboxCount: state.tasks.filter((t) => t.list === 'inbox' && !t.done).length,
    focusedToday: fmtMin(state.focusLog[today] || 0),
    upcoming: events.map((e) => ({ title: e.title, start: new Date(e.start).toISOString(), allDay: e.allDay, link: e.link || undefined })),
    cards: state.cards.map(({ id, title, agent, place, kind, expiresAt }) => ({ id, title, agent, place, kind, expiresAt })),
    dashboard: live ? { open: true, focusMode: live.focusMode, timer: live.timer, sound: live.sound, photo: live.photo } : { open: ctx.tabsOpen() > 0 },
  };
}

// ---------------------------------------------------------------- tools
export const SCENES = ['rain', 'thunder', 'ocean', 'creek', 'forest', 'wind', 'fire', 'train', 'binaural', 'white', 'pink', 'brown'];
const str = (description, extra = {}) => ({ type: 'string', description, ...extra });
const cardSchema = {
  type: 'object',
  description: 'A card. See get_guide for every field. Reuse id to update.',
  properties: {
    id: str('Stable id; reuse it to update the card'),
    title: str('Short heading'),
    place: str('Where it appears', { enum: canvas.PLACES }),
    kind: str('Content type', { enum: canvas.KINDS }),
    text: str('For kind text: short markdown-lite'),
    items: { type: 'array', items: { type: 'object' }, description: 'For kind list: [{id, text, sub?, done?}]' },
    value: { description: 'For stat/progress' }, label: str('For stat/progress'), unit: str('For stat'), delta: str('For stat, e.g. +12%'), max: { type: 'number', description: 'For progress' },
    chart: { type: 'object', description: '{type: bar|line, labels: [], series: [{name, values: []}]}' },
    html: str('For kind html: an HTML fragment using the design kit; runs sandboxed'),
    height: { type: 'number', description: 'For html: fixed height in px (optional)' },
    accent: str('Color', { enum: canvas.ACCENTS }), icon: str('Optional icon name'), priority: str('low | normal | high', { enum: ['low', 'normal', 'high'] }),
    actions: { type: 'array', items: { type: 'object' }, description: 'Up to 4 buttons: [{id, label, style?: primary|danger}]' },
    reply: { type: 'object', description: '{placeholder}: adds a text box; answers arrive as reply events' },
    link: { type: 'object', description: '{url, label}' },
    removeOnAction: { type: 'boolean' }, dismissible: { type: 'boolean' },
    showAt: str('ISO time to appear'), expiresAt: str('ISO time to disappear'), ttlMinutes: { type: 'number', description: 'Minutes until it disappears' },
    agent: str('Display name to show as the sender (defaults to your client name)'),
  },
};

// Tool hints for assistants: READ only reads, WRITE changes things, DESTROY removes data.
const READ = { readOnlyHint: true, destructiveHint: false, openWorldHint: false };
const WRITE = { readOnlyHint: false, destructiveHint: false, openWorldHint: false };
const DESTROY = { readOnlyHint: false, destructiveHint: true, openWorldHint: false };
const none = { type: 'object', properties: {} };

export const TOOLS = [
  { name: 'get_guide', title: 'Read the guide', description: 'Read this first: how the Golden Hour dashboard works, the design system, card formats, events and schedules.', inputSchema: none, annotations: READ },
  { name: 'put_card', title: 'Place a card', description: 'Create or update a card on the dashboard: text, list, stat, progress, chart, or your own HTML UI. Same id updates in place.', inputSchema: { type: 'object', properties: { card: cardSchema }, required: ['card'] }, annotations: WRITE },
  { name: 'remove_card', title: 'Remove a card', description: 'Remove a card by id.', inputSchema: { type: 'object', properties: { id: str('Card id') }, required: ['id'] }, annotations: DESTROY },
  { name: 'list_cards', title: 'List cards', description: 'List cards on the dashboard. mine=true for only yours.', inputSchema: { type: 'object', properties: { mine: { type: 'boolean' } } }, annotations: READ },
  // Not read-only: reading events marks them as read.
  { name: 'get_events', title: 'Get card events', description: 'What the user did with cards since you last asked (button presses, checks, replies, dismissals). peek=true to not mark them read.', inputSchema: { type: 'object', properties: { peek: { type: 'boolean' }, all: { type: 'boolean', description: 'Include events for other agents' } } }, annotations: WRITE },
  { name: 'schedule', title: 'Schedule something', description: "Do something later: once at an ISO time (at) or repeating (cron, user's local time). do = {type: card, card} | {type: message, text} | {type: task, title, list}.", inputSchema: { type: 'object', properties: { name: str('Label for the user'), at: str('ISO date-time, runs once'), cron: str('5-field cron, e.g. 0 9 * * 1-5'), do: { type: 'object', description: '{type: card|message|task, ...}' } }, required: ['do'] }, annotations: WRITE },
  { name: 'list_schedules', title: 'List schedules', description: 'List schedules.', inputSchema: none, annotations: READ },
  { name: 'cancel_schedule', title: 'Cancel a schedule', description: 'Cancel a schedule by id.', inputSchema: { type: 'object', properties: { id: str('Schedule id') }, required: ['id'] }, annotations: DESTROY },
  { name: 'get_dashboard', title: "Get today's overview", description: "Get today's overview: main goal, today's tasks, inbox count, minutes focused, upcoming calendar events and what the dashboard is showing.", inputSchema: none, annotations: READ },
  { name: 'list_tasks', title: 'List tasks', description: 'List tasks. list = today | inbox | done | all (default today).', inputSchema: { type: 'object', properties: { list: str('Which list', { enum: ['today', 'inbox', 'done', 'all'] }) } }, annotations: READ },
  { name: 'add_tasks', title: 'Add tasks', description: "Add one or more tasks. They appear on the dashboard immediately. Use list 'today' for things to do today, 'inbox' for later.", inputSchema: { type: 'object', properties: { tasks: { type: 'array', items: { type: 'object', properties: { title: str('Task text'), list: str('today or inbox', { enum: ['today', 'inbox'] }) }, required: ['title'] } } }, required: ['tasks'] }, annotations: WRITE },
  { name: 'update_task', title: 'Edit a task', description: 'Edit a task: rename it, move it between today and inbox, or mark it done/undone. `task` is the task id or its title.', inputSchema: { type: 'object', properties: { task: str('Task id or title'), title: str('New title'), list: str('today or inbox', { enum: ['today', 'inbox'] }), done: { type: 'boolean' } }, required: ['task'] }, annotations: WRITE },
  { name: 'complete_task', title: 'Complete a task', description: 'Mark a task done. `task` is the task id or its title.', inputSchema: { type: 'object', properties: { task: str('Task id or title') }, required: ['task'] }, annotations: WRITE },
  { name: 'delete_task', title: 'Delete a task', description: 'Delete a task. `task` is the task id or its title.', inputSchema: { type: 'object', properties: { task: str('Task id or title') }, required: ['task'] }, annotations: DESTROY },
  { name: 'clear_completed', title: 'Clear completed tasks', description: 'Remove all completed tasks.', inputSchema: none, annotations: DESTROY },
  { name: 'set_main_goal', title: 'Set the main goal', description: "Set today's main goal (the big line under the greeting).", inputSchema: { type: 'object', properties: { text: str('The goal') }, required: ['text'] }, annotations: WRITE },
  { name: 'complete_main_goal', title: 'Complete the main goal', description: "Mark today's main goal done (or not done with done=false).", inputSchema: { type: 'object', properties: { done: { type: 'boolean' } } }, annotations: WRITE },
  { name: 'set_top_tasks', title: 'Set the top three', description: "Replace the user's top three tasks in the center of the dashboard. Send up to three, most important first. Call get_dashboard first: finishedTopTasks lists what they already checked off.", inputSchema: { type: 'object', properties: { tasks: { type: 'array', minItems: 1, maxItems: 3, items: { type: 'object', properties: { title: str('The task, under 60 characters, starting with a verb'), why: str('Optional: the deadline or reason, under 80 characters') }, required: ['title'] } } }, required: ['tasks'] }, annotations: { ...WRITE, idempotentHint: true } },
  { name: 'get_calendar', title: 'Get calendar events', description: 'Upcoming calendar events from the connected calendars.', inputSchema: { type: 'object', properties: { days: { type: 'number', description: 'How many days ahead (default 7)' } } }, annotations: READ },
  { name: 'start_focus', title: 'Start a focus session', description: 'Start a focus session on the dashboard: switches to focus mode and starts the timer.', inputSchema: { type: 'object', properties: { minutes: { type: 'number', description: 'Session length (default from settings, usually 25)' }, intent: str('What the user will focus on'), sound: str('Optional soundscape', { enum: SCENES }) } }, annotations: WRITE },
  { name: 'stop_focus', title: 'Stop focus mode', description: 'End focus mode on the dashboard.', inputSchema: none, annotations: WRITE },
  { name: 'play_sound', title: 'Play a soundscape', description: 'Play a soundscape on the dashboard.', inputSchema: { type: 'object', properties: { scene: str('Soundscape', { enum: SCENES }) }, required: ['scene'] }, annotations: WRITE },
  { name: 'stop_sound', title: 'Stop the soundscape', description: 'Stop the soundscape.', inputSchema: none, annotations: WRITE },
  // Open world: it searches the user's Spotify.
  { name: 'play_spotify', title: 'Play Spotify', description: "Play music from the user's Spotify on the dashboard: one of their playlists by name, 'liked songs', or anything to search for (e.g. 'lofi focus').", inputSchema: { type: 'object', properties: { query: str('Playlist name, album or search terms') }, required: ['query'] }, annotations: { ...WRITE, openWorldHint: true } },
  { name: 'stop_spotify', title: 'Stop Spotify', description: 'Stop or pause Spotify on the dashboard.', inputSchema: none, annotations: WRITE },
  { name: 'set_metric', title: 'Set a metric', description: 'Create or update a metric tile on the dashboard (top right), e.g. MRR, weight, steps, open PRs. Matched by label.', inputSchema: { type: 'object', properties: { label: str('Metric name'), value: str('Current value'), unit: str('Optional unit, e.g. %, k, kg') }, required: ['label', 'value'] }, annotations: WRITE },
  { name: 'add_countdown', title: 'Add a countdown', description: 'Add a countdown tile to an important date.', inputSchema: { type: 'object', properties: { title: str('What it is'), date: str('ISO date or date-time') }, required: ['title', 'date'] }, annotations: WRITE },
  { name: 'add_note', title: 'Add a note', description: 'Save a note to the dashboard Notes (top left). The first line is its title.', inputSchema: { type: 'object', properties: { text: str('Note text') }, required: ['text'] }, annotations: WRITE },
  { name: 'list_notes', title: 'Read notes', description: "Read the user's dashboard notes.", inputSchema: none, annotations: READ },
  { name: 'next_photo', title: 'Next photo', description: 'Switch the background to the next photo.', inputSchema: none, annotations: WRITE },
  { name: 'show_message', title: 'Show a message', description: 'Show a short, calm message at the top of the dashboard (a nudge, reminder or encouragement).', inputSchema: { type: 'object', properties: { text: str('Message, under 120 characters') }, required: ['text'] }, annotations: WRITE },
  { name: 'show_today_board', title: "Show today's board", description: "Open (or close) the full-screen board of today's tasks.", inputSchema: { type: 'object', properties: { open: { type: 'boolean' } } }, annotations: WRITE },
];

// ---------------------------------------------------------------- who is calling
export function sourceFor(clientName = '') {
  const n = clientName.toLowerCase();
  if (n.includes('openai') || n.includes('chatgpt') || n.includes('codex')) return 'chatgpt';
  if (n.includes('friday')) return 'friday';
  if (n.includes('claude')) return 'claude';
  return 'ai';
}

export function displayAgent(clientName = '') {
  const s = sourceFor(clientName);
  if (/^(openai|chatgpt|claude)/i.test(clientName) || /mcp/i.test(clientName)) return { chatgpt: 'ChatGPT', claude: 'Claude', friday: 'Friday' }[s] || clientName;
  return clientName || 'Agent';
}

// ---------------------------------------------------------------- tool calls
const NO_CALENDAR = "No calendar has been shared from the dashboard yet. Calendars are added in the dashboard's Settings.";

export async function callTool(name, a = {}, ctx) {
  const { state, timeZone } = ctx;
  const agent = ctx.agent || 'Agent';
  const source = ctx.source || 'ai';
  const text = (v) => (typeof v === 'string' ? v : JSON.stringify(v, null, 2));
  const commit = () => ctx.commit();
  switch (name) {
    case 'get_dashboard': return text(await summary(ctx));
    case 'get_guide': return ctx.guide;
    case 'put_card': {
      const { card, created } = canvas.putCard(state, a.card, agent);
      commit();
      const shown = ctx.tabsOpen() ? 'It is on screen now.' : 'No tab is open; the user will see it on their next new tab.';
      return `${created ? 'Placed' : 'Updated'} card "${card.title || card.id}" (id ${card.id}, ${card.place}). ${shown}`;
    }
    case 'remove_card': { const ok = canvas.removeCard(state, a.id); if (ok) commit(); return ok ? `Removed card ${a.id}.` : `No card with id ${a.id}.`; }
    case 'list_cards': return text(state.cards.filter((c) => !a.mine || c.agent === agent));
    case 'get_events': { const ev = canvas.takeEvents(state, { agent: a.all ? undefined : agent, peek: !!a.peek }); if (!a.peek && ev.length) commit(); return ev.length ? text(ev) : 'No new events.'; }
    case 'schedule': {
      const s = canvas.addSchedule(state, { at: a.at, cron: a.cron, do: a.do, name: a.name }, agent, timeZone);
      commit();
      return `Scheduled ${s.name || s.do.type} (id ${s.id}). Next run ${new Date(s.nextRun).toLocaleString('en-US', { timeZone })}.`;
    }
    case 'list_schedules': return text(state.schedules);
    case 'cancel_schedule': { const ok = canvas.cancelSchedule(state, a.id); if (ok) commit(); return ok ? 'Cancelled.' : `No schedule with id ${a.id}.`; }
    case 'list_tasks': {
      const list = a.list || 'today';
      const tasks = state.tasks.filter((t) => (list === 'all' ? true : list === 'done' ? t.done : t.list === list && !t.done));
      return text(tasks.map(({ id, title, done, list: l, source: s }) => ({ id, title, done, list: l, source: s })));
    }
    case 'add_tasks': {
      const added = (a.tasks || []).map((t) => ops.addTask(state, { title: t.title, list: t.list, source }));
      commit();
      return `Added ${added.length} task${added.length === 1 ? '' : 's'}: ${added.map((t) => `"${t.title}"`).join(', ')}.`;
    }
    case 'update_task': { const t = ops.updateTask(state, { id: a.task, title: a.title, list: a.list, done: a.done }); commit(); return `Updated "${t.title}".`; }
    case 'complete_task': { const t = ops.updateTask(state, { id: a.task, done: true }); commit(); return `Marked "${t.title}" done.`; }
    case 'delete_task': { const t = ops.deleteTask(state, { id: a.task }); commit(); return `Deleted "${t.title}".`; }
    case 'clear_completed': { const n = ops.clearCompleted(state); commit(); return `Cleared ${n} completed task${n === 1 ? '' : 's'}.`; }
    case 'set_main_goal': { ops.setGoal(state, { text: a.text }, timeZone); commit(); return `Today's main goal is now "${a.text}".`; }
    case 'complete_main_goal': { const g = ops.goalDone(state, { done: a.done ?? true }, timeZone); commit(); return g.done ? `Main goal "${g.text}" marked done.` : `Main goal "${g.text}" marked not done.`; }
    case 'set_top_tasks': {
      const items = ops.setTop(state, { tasks: a.tasks, source });
      commit();
      const done = items.filter((t) => t.done);
      return `Top three set: ${items.map((t) => `"${t.title}"`).join(', ')}.${done.length ? ` Already checked off, so send replacements: ${done.map((t) => `"${t.title}"`).join(', ')}.` : ''}`;
    }
    case 'get_calendar': {
      const days = a.days || 7;
      const { events, asOf } = await ctx.calendar(days);
      if (asOf == null) return NO_CALENDAR;
      const now = Date.now();
      const until = now + days * 86_400_000;
      const upcoming = events.filter((e) => new Date(e.end).getTime() > now && new Date(e.start).getTime() < until);
      return text({
        asOf: new Date(asOf).toISOString(),
        events: upcoming.map((e) => ({ title: e.title, start: new Date(e.start).toISOString(), end: new Date(e.end).toISOString(), allDay: e.allDay, location: e.location || undefined, link: e.link || undefined, calendar: e.calendar })),
      });
    }
    case 'start_focus': return ctx.command({ type: 'focus.start', minutes: a.minutes, intent: a.intent, sound: a.sound });
    case 'stop_focus': return ctx.command({ type: 'focus.stop' });
    case 'play_sound': return ctx.command({ type: 'sound.play', scene: a.scene });
    case 'stop_sound': return ctx.command({ type: 'sound.stop' });
    case 'play_spotify': return ctx.command({ type: 'spotify.play', query: a.query });
    case 'stop_spotify': return ctx.command({ type: 'spotify.stop' });
    case 'set_metric': {
      const metrics = state.widgets.metrics;
      const m = metrics.find((x) => x.label.toLowerCase() === String(a.label).toLowerCase());
      if (m) Object.assign(m, { value: String(a.value), unit: a.unit ?? m.unit, updatedAt: Date.now() });
      else metrics.push({ id: uid(), label: String(a.label), value: String(a.value), unit: a.unit || '', updatedAt: Date.now() });
      commit();
      return `${a.label} is now ${a.value}${a.unit || ''}.`;
    }
    case 'add_countdown': {
      if (Number.isNaN(new Date(a.date).getTime())) throw new Error('date is not a valid date');
      state.widgets.countdowns.push({ id: uid(), title: String(a.title), date: a.date });
      commit();
      return `Counting down to ${a.title}.`;
    }
    case 'add_note': { state.notes.push({ id: uid(), text: String(a.text), updatedAt: Date.now(), source }); commit(); return 'Note saved.'; }
    case 'list_notes': return text(state.notes.map(({ text: t, updatedAt }) => ({ text: t, updated: new Date(updatedAt).toISOString() })));
    case 'next_photo': return ctx.command({ type: 'photo.next' });
    case 'show_message': return ctx.command({ type: 'notify', text: String(a.text || '').slice(0, 160), source });
    case 'show_today_board': return ctx.command({ type: 'board', open: a.open ?? true });
    default: throw new Error(`Unknown tool ${name}`);
  }
}
