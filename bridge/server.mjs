#!/usr/bin/env node
// Golden Hour bridge: REST + live updates + MCP, so AI assistants can read and update the dashboard.
//
//   node bridge/server.mjs            REST + MCP over HTTP on http://localhost:7788
//   node bridge/server.mjs --tunnel   also opens a public HTTPS URL via cloudflared (for ChatGPT)
//   node bridge/server.mjs --stdio    MCP over stdio (for the ChatGPT app, Claude Desktop, Claude Code, Friday)
//   node bridge/server.mjs --install  keep the bridge running in the background on this Mac (--uninstall to stop)
//                                     add --public when it has a public address: every request then needs the token
//   node bridge/server.mjs --dot URL  print the prompt that hands your screen to a cloud agent (your Dot) at that public address
//
// No dependencies. Data lives in ~/.golden-hour/.

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import readline from 'node:readline';
import { spawn, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parseICS } from '../extension/js/ics.js';
import { LAYOUT, checkChanges, describe } from '../extension/js/layout.js';
import { fetchStops, matchStops } from '../extension/js/cata.js';
import * as canvas from './canvas.mjs';
import * as routine from './routine.mjs';
import { agentPrompt, FORMS } from './prompt.mjs';
import { tailscaleStatus, startFunnel } from './tailscale.mjs';

const args = new Set(process.argv.slice(2));
const STDIO = args.has('--stdio');
const TUNNEL = args.has('--tunnel');
const PORT = Number(process.env.PORT || process.env.GOLDEN_HOUR_PORT || 7788);
// 127.0.0.1 on your Mac. Set GOLDEN_HOUR_HOST=0.0.0.0 when hosting; then every request needs the token.
const HOST = process.env.GOLDEN_HOUR_HOST || '127.0.0.1';
const HERE = path.dirname(fileURLToPath(import.meta.url));
const STATIC_ROOT = path.resolve(HERE, '../extension');
const DIR = process.env.GOLDEN_HOUR_HOME || path.join(os.homedir(), '.golden-hour');
const STATE_FILE = path.join(DIR, 'state.json');
const CONFIG_FILE = path.join(DIR, 'config.json');
const VERSION = '0.1.0';

// In stdio mode stdout carries JSON-RPC only, so all logging goes to stderr.
const log = (...m) => console.error('[golden-hour]', ...m);

// ---------------------------------------------------------------- storage
fs.mkdirSync(DIR, { recursive: true });
function readJSON(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; }
}
function writeJSON(file, value, mode) {
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2), mode ? { mode } : undefined);
  fs.renameSync(tmp, file);
}
// It holds the token and the agent key: only this user may read it.
function saveConfig(value) {
  writeJSON(CONFIG_FILE, value, 0o600);
  fs.chmodSync(CONFIG_FILE, 0o600);
}

const config = readJSON(CONFIG_FILE, {});
// token: full access. agentKey: can only call AGENT_TOOLS, for a cloud agent. public: no exception for local requests.
// publicUrl: the address a cloud agent uses to reach this bridge.
if (!config.token || !config.agentKey || (args.has('--public') && !config.public)) {
  config.token ||= crypto.randomBytes(18).toString('base64url');
  config.agentKey ||= crypto.randomBytes(18).toString('base64url');
  if (args.has('--public')) config.public = true;
  saveConfig(config);
}
const INSTANCE = crypto.randomBytes(12).toString('base64url');   // tells this run apart, to check a public address reaches it
let state = Object.assign({ tasks: [], goal: { text: '', date: '', done: false }, focusLog: {}, focusSessions: {}, widgets: { clocks: [], countdowns: [], metrics: [] }, notes: [], top: { items: [], at: 0, source: '', finished: [] }, layout: [], updatedAt: 0, calendarSources: [] }, readJSON(STATE_FILE, {}));
canvas.ensure(state);
routine.ensure(state);
const GUIDE = fs.readFileSync(path.join(HERE, 'AGENT_GUIDE.md'), 'utf8');
const KIT = fs.readFileSync(path.join(STATIC_ROOT, 'css/kit.css'), 'utf8');
const startedAt = Date.now();
let agentAt = 0;                    // last call with agentKey
let presence = { at: 0 };           // latest status reported by an open dashboard
let seenLayout = null;              // { values, at }: the layout the last dashboard reported, kept after it closes
let busStops = { at: 0, list: [] }; // CATA stops, fetched for find_bus_stops

const today = () => canvas.localDate(Date.now(), state.timeZone);   // in the person's zone once a dashboard reports it
const uid = () => crypto.randomBytes(6).toString('base64url');

// Saves and sends the state. updatedAt marks a change, and a dashboard that was offline only pushes its own
// copy (tasks, goal, notes, widgets) if it is newer, so bookkeeping that isn't the person's data uses save().
function commit({ bump = true } = {}) {
  canvas.settleView(state);   // a view whose cards just went away ends now
  if (bump) state.updatedAt = Date.now();
  writeJSON(STATE_FILE, state);
  broadcast('state', publicState());
}
// Check-ins, delivered events, the time zone, card expiry and the overdue flag.
const save = () => commit({ bump: false });
const publicState = () => ({ tasks: state.tasks, goal: state.goal, top: { items: state.top.items, at: state.top.at, source: state.top.source }, focusLog: state.focusLog, focusSessions: state.focusSessions, widgets: state.widgets, notes: state.notes, cards: state.cards, schedules: state.schedules, timeZone: state.timeZone, view: state.view, wishes: state.wishes, routine: routine.publicRoutine(state), updatedAt: state.updatedAt });

// ---------------------------------------------------------------- operations (shared by REST, extension sync and MCP)
function findTask(ref) {
  if (!ref) return null;
  return state.tasks.find((t) => t.id === ref)
    || state.tasks.find((t) => t.title.toLowerCase() === String(ref).toLowerCase())
    || state.tasks.find((t) => !t.done && t.title.toLowerCase().includes(String(ref).toLowerCase()));
}

const ops = {
  addTask({ title, list = 'today', source = 'ai', id }) {
    if (!title || !String(title).trim()) throw new Error('title is required');
    const task = { id: id || uid(), title: String(title).trim().slice(0, 300), done: false, list: list === 'inbox' ? 'inbox' : 'today', createdAt: Date.now(), doneAt: null, source };
    state.tasks.push(task);
    return task;
  },
  updateTask({ id, title, done, list }) {
    const t = findTask(id);
    if (!t) throw new Error(`No task matching "${id}"`);
    if (title != null) t.title = String(title).trim().slice(0, 300);
    if (list === 'today' || list === 'inbox') t.list = list;
    if (done != null) { t.done = !!done; t.doneAt = t.done ? Date.now() : null; }
    return t;
  },
  deleteTask({ id }) {
    const t = findTask(id);
    if (!t) throw new Error(`No task matching "${id}"`);
    state.tasks = state.tasks.filter((x) => x !== t);
    return t;
  },
  reorder({ ids }) {
    const pos = new Map(ids.map((id, i) => [id, i]));
    state.tasks.sort((a, b) => (pos.get(a.id) ?? 1e9) - (pos.get(b.id) ?? 1e9));
  },
  clearCompleted() {
    const n = state.tasks.filter((t) => t.done).length;
    state.tasks = state.tasks.filter((t) => !t.done);
    return n;
  },
  setGoal({ text }) {
    state.goal = { text: String(text || '').trim().slice(0, 200), date: text ? today() : '', done: false };
    return state.goal;
  },
  goalDone({ done = true }) {
    if (state.goal.date !== today() || !state.goal.text) throw new Error('There is no main goal set for today');
    state.goal.done = !!done;
    return state.goal;
  },
  // Replace the top three. A task you already checked off stays checked if it is sent again within a day.
  setTop({ tasks, source = 'ai' }) {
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
  topDone({ id, done = true }) {
    const t = state.top.items.find((x) => x.id === id);
    if (!t || t.done === !!done) return;
    t.done = !!done;
    const others = state.top.finished.filter((f) => f.title !== t.title);
    state.top.finished = (t.done ? [...others, { title: t.title, at: Date.now() }] : others).slice(-30);
  },
  logFocus({ day, seconds }) {
    state.focusLog[day] = (state.focusLog[day] || 0) + Number(seconds || 0);
  },
};

// Ops sent by the dashboard as it changes things locally.
function applyClientOp(op) {
  switch (op.type) {
    case 'task.add': if (!state.tasks.some((t) => t.id === op.task.id)) state.tasks.push(op.task); break;
    case 'task.update': try { ops.updateTask({ id: op.id, ...op.patch }); } catch { /* already gone */ } break;
    case 'task.delete': state.tasks = state.tasks.filter((t) => t.id !== op.id); break;
    case 'task.order': ops.reorder({ ids: op.ids }); break;
    case 'goal.set': ops.setGoal({ text: op.text }); break;
    case 'goal.done': if (state.goal.text) state.goal.done = !!op.done; break;
    case 'goal.clear': ops.setGoal({ text: '' }); break;
    case 'top.done': ops.topDone({ id: op.id, done: op.done }); break;
    case 'focus.log': ops.logFocus(op); break;
    case 'focus.session': state.focusSessions[op.day] = (state.focusSessions[op.day] || 0) + 1; break;
    case 'card.event': canvas.addEvent(state, { cardId: op.cardId, type: op.eventType, action: op.action, columnId: op.columnId, itemId: op.itemId, value: op.value }); break;
    case 'card.dismiss': canvas.addEvent(state, { cardId: op.cardId, type: 'dismiss' }); canvas.removeCard(state, op.cardId); break;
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

// ---------------------------------------------------------------- calendar
let calCache = { at: 0, events: [] };
async function calendarEvents(days = 7, force = false) {
  if (!state.calendarSources.length) return [];
  if (!force && Date.now() - calCache.at < 5 * 60_000 && calCache.days >= days) return calCache.events;
  const fromMs = Date.now() - 86_400_000;
  const toMs = Date.now() + days * 86_400_000;
  const all = await Promise.all(state.calendarSources.map(async (s) => {
    try {
      const r = await fetch(s.url.replace(/^webcal:/, 'https:'), { signal: AbortSignal.timeout(10_000) });
      if (!r.ok) throw new Error(r.status);
      return parseICS(await r.text(), { fromMs, toMs, calendar: s.name });
    } catch (e) {
      log(`calendar "${s.name}" failed: ${e.message}`);
      return [];
    }
  }));
  calCache = { at: Date.now(), days, events: all.flat().sort((a, b) => a.start - b.start) };
  return calCache.events;
}

// ---------------------------------------------------------------- live updates (SSE)
const clients = new Set();
function broadcast(event, payload) {
  const msg = `event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`;
  for (const res of clients) res.write(msg);
}
function command(cmd) {
  if (!clients.size) return 'No dashboard is open right now, so nothing happened on screen. Open a new tab to see it.';
  broadcast('command', cmd);
  return `Sent to ${clients.size} open dashboard${clients.size > 1 ? 's' : ''}.`;
}
setInterval(() => { for (const res of clients) res.write(': ping\n\n'); }, 25_000);

// ---------------------------------------------------------------- dashboard summary
function fmtMin(sec) {
  const m = Math.floor(sec / 60);
  return m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m}m`;
}
async function summary() {
  const goal = state.goal.date === today() && state.goal.text ? state.goal : null;
  const todayTasks = state.tasks.filter((t) => t.list === 'today');
  const events = (await calendarEvents(2)).filter((e) => e.end > Date.now()).slice(0, 5);
  const live = Date.now() - presence.at < 90_000 ? presence : null;
  return {
    date: today(),
    mainGoal: goal ? { text: goal.text, done: goal.done } : null,
    topThree: state.top.items.map(({ title, why, done }) => ({ title, why, done })),
    finishedTopTasks: state.top.finished.map((f) => ({ title: f.title, at: new Date(f.at).toISOString() })),
    today: todayTasks.map(({ id, title, done, source }) => ({ id, title, done, source })),
    inboxCount: state.tasks.filter((t) => t.list === 'inbox' && !t.done).length,
    focusedToday: fmtMin(state.focusLog[today()] || 0),
    upcoming: events.map((e) => ({ title: e.title, start: new Date(e.start).toISOString(), allDay: e.allDay, link: e.link || undefined })),
    cards: state.cards.map(({ id, title, agent, place, kind, expiresAt }) => ({ id, title, agent, place, kind, expiresAt })),
    dashboard: live ? { open: true, focusMode: live.focusMode, timer: live.timer, sound: live.sound, photo: live.photo } : { open: clients.size > 0 },
  };
}

// ---------------------------------------------------------------- MCP
const SCENES = ['rain', 'thunder', 'ocean', 'creek', 'forest', 'wind', 'fire', 'train', 'binaural', 'white', 'pink', 'brown'];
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
    columns: { type: 'array', description: 'For table: 1 to 8 column names. For board: 1 to 5 columns [{id, title, items: [{id, text, sub?}]}], up to 30 items each' },
    rows: { type: 'array', items: { type: 'array' }, description: 'For table: up to 50 rows, each an array of cells in column order' },
    html: str('For kind html: an HTML fragment using the design kit; runs sandboxed'),
    height: { type: 'number', description: 'For html: fixed height in px (optional)' },
    accent: str('Color', { enum: canvas.ACCENTS }), icon: str('Optional icon name'), priority: str('low | normal | high', { enum: ['low', 'normal', 'high'] }),
    actions: { type: 'array', items: { type: 'object' }, description: 'Up to 4 buttons: [{id, label, style?: primary|danger}]' },
    reply: { type: 'object', description: '{placeholder}: adds a text box; answers arrive as reply events' },
    link: { type: 'object', description: '{url, label}' },
    removeOnAction: { type: 'boolean' }, dismissible: { type: 'boolean' },
    showAt: str('ISO time to appear'), expiresAt: str('ISO time to disappear'), ttlMinutes: { type: 'number', description: 'Minutes until it disappears' },
    agent: str('Display name to show as the sender (defaults to your client name). Its events still come to you'),
  },
};
const TOOLS = [
  { name: 'check_in', description: "Your one call each time you wake up: the time in the person's zone, their wishes and whether they changed, your routine and what is due now, the dashboard, the current view and new events. Due items and events are marked handed out.", inputSchema: { type: 'object', properties: {} } },
  { name: 'set_routine', description: "Replace the routine you keep for the person, written from their wishes: up to 20 items, each a 5-field cron in the person's time zone and what to do in plain words. You keep it from now on and get its due items from check_in. Items the person paused stay paused and ones they deleted stay out.", inputSchema: { type: 'object', properties: { items: { type: 'array', maxItems: 20, items: { type: 'object', properties: { id: str('Stable id, e.g. morning'), when: str("5-field cron in the person's time zone, e.g. 30 7 * * 1-5"), what: str('What to do then, in plain words, up to 200 characters'), enabled: { type: 'boolean' } }, required: ['id', 'when', 'what'] } } }, required: ['items'] } },
  { name: 'get_guide', description: 'Read this first: how the Golden Hour dashboard works, the design system, card formats, events and schedules.', inputSchema: { type: 'object', properties: {} }, annotations: { readOnlyHint: true } },
  { name: 'put_card', description: 'Create or update a card on the dashboard: text, list, stat, progress, chart, table, board, or your own HTML UI. Same id updates in place.', inputSchema: { type: 'object', properties: { card: cardSchema }, required: ['card'] } },
  { name: 'remove_card', description: 'Remove a card by id.', inputSchema: { type: 'object', properties: { id: str('Card id') }, required: ['id'] } },
  { name: 'list_cards', description: 'List cards on the dashboard. mine=true for only yours.', inputSchema: { type: 'object', properties: { mine: { type: 'boolean' } } }, annotations: { readOnlyHint: true } },
  { name: 'show_view', description: 'Take over the screen for a while with cards you already put. layout single: one card, large and alone (a morning update). columns: 2 to 4 cards side by side (a work board next to the top three). normal: the usual dashboard with only the keep pieces showing, plus up to 4 cards. One view at a time; a new one replaces the old. It ends at until (at most 12 hours), with clear_view, or when the person goes back to their dashboard.', inputSchema: { type: 'object', properties: { id: str('Stable id for this view'), title: str('Short title'), layout: str('How the cards fill the screen', { enum: ['single', 'columns', 'normal'] }), cards: { type: 'array', items: { type: 'string' }, description: 'Ids of cards you already put' }, keep: { type: 'array', items: { type: 'string', enum: canvas.KEEPABLE }, description: 'Dashboard pieces that stay visible (default ["clock"]). The photo always stays.' }, until: str('ISO time it ends, at most 12 hours away'), minutes: { type: 'number', description: 'Or how many minutes it lasts (default 60)' } }, required: ['layout'] } },
  { name: 'clear_view', description: 'End the view now and give the person their usual dashboard back.', inputSchema: { type: 'object', properties: {} } },
  { name: 'get_events', description: 'What the user did with cards since you last asked (button presses, checks, board clicks, replies, dismissals). peek=true to not mark them read.', inputSchema: { type: 'object', properties: { peek: { type: 'boolean' }, all: { type: 'boolean', description: 'Include events for other agents' } } } },
  { name: 'schedule', description: "Do something later: once at an ISO time (at) or repeating (cron, user's local time). do = {type: card, card} | {type: message, text} | {type: task, title, list}.", inputSchema: { type: 'object', properties: { name: str('Label for the user'), at: str('ISO date-time, runs once'), cron: str('5-field cron, e.g. 0 9 * * 1-5'), do: { type: 'object', description: '{type: card|message|task, ...}' } }, required: ['do'] } },
  { name: 'list_schedules', description: 'List schedules.', inputSchema: { type: 'object', properties: {} }, annotations: { readOnlyHint: true } },
  { name: 'cancel_schedule', description: 'Cancel a schedule by id.', inputSchema: { type: 'object', properties: { id: str('Schedule id') }, required: ['id'] } },
  { name: 'get_dashboard', description: "Get today's overview: main goal, today's tasks, inbox count, minutes focused, upcoming calendar events and what the dashboard is showing.", inputSchema: { type: 'object', properties: {} }, annotations: { readOnlyHint: true } },
  { name: 'list_tasks', description: 'List tasks. list = today | inbox | done | all (default today).', inputSchema: { type: 'object', properties: { list: str('Which list', { enum: ['today', 'inbox', 'done', 'all'] }) } }, annotations: { readOnlyHint: true } },
  { name: 'add_tasks', description: "Add one or more tasks. They appear on the dashboard immediately. Use list 'today' for things to do today, 'inbox' for later.", inputSchema: { type: 'object', properties: { tasks: { type: 'array', items: { type: 'object', properties: { title: str('Task text'), list: str('today or inbox', { enum: ['today', 'inbox'] }) }, required: ['title'] } } }, required: ['tasks'] } },
  { name: 'update_task', description: 'Edit a task: rename it, move it between today and inbox, or mark it done/undone. `task` is the task id or its title.', inputSchema: { type: 'object', properties: { task: str('Task id or title'), title: str('New title'), list: str('today or inbox', { enum: ['today', 'inbox'] }), done: { type: 'boolean' } }, required: ['task'] } },
  { name: 'complete_task', description: 'Mark a task done. `task` is the task id or its title.', inputSchema: { type: 'object', properties: { task: str('Task id or title') }, required: ['task'] } },
  { name: 'delete_task', description: 'Delete a task. `task` is the task id or its title.', inputSchema: { type: 'object', properties: { task: str('Task id or title') }, required: ['task'] }, annotations: { destructiveHint: true } },
  { name: 'clear_completed', description: 'Remove all completed tasks.', inputSchema: { type: 'object', properties: {} }, annotations: { destructiveHint: true } },
  { name: 'set_main_goal', description: "Set today's main goal (the big line under the greeting).", inputSchema: { type: 'object', properties: { text: str('The goal') }, required: ['text'] } },
  { name: 'complete_main_goal', description: "Mark today's main goal done (or not done with done=false).", inputSchema: { type: 'object', properties: { done: { type: 'boolean' } } } },
  { name: 'set_top_tasks', description: "Replace the user's top three tasks in the center of the dashboard. Send up to three, most important first. Call get_dashboard first: finishedTopTasks lists what they already checked off.", inputSchema: { type: 'object', properties: { tasks: { type: 'array', minItems: 1, maxItems: 3, items: { type: 'object', properties: { title: str('The task, under 60 characters, starting with a verb'), why: str('Optional: the deadline or reason, under 80 characters') }, required: ['title'] } } }, required: ['tasks'] }, annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false } },
  { name: 'get_calendar', description: 'Upcoming calendar events from the connected calendars.', inputSchema: { type: 'object', properties: { days: { type: 'number', description: 'How many days ahead (default 7)' } } }, annotations: { readOnlyHint: true } },
  { name: 'start_focus', description: 'Start a focus session on the dashboard: switches to focus mode and starts the timer.', inputSchema: { type: 'object', properties: { minutes: { type: 'number', description: 'Session length (default from settings, usually 25)' }, intent: str('What the user will focus on'), sound: str('Optional soundscape', { enum: SCENES }) } } },
  { name: 'stop_focus', description: 'End focus mode on the dashboard.', inputSchema: { type: 'object', properties: {} } },
  { name: 'play_sound', description: 'Play a soundscape on the dashboard.', inputSchema: { type: 'object', properties: { scene: str('Soundscape', { enum: SCENES }) }, required: ['scene'] } },
  { name: 'stop_sound', description: 'Stop the soundscape.', inputSchema: { type: 'object', properties: {} } },
  { name: 'play_spotify', description: "Play music from the user's Spotify on the dashboard: one of their playlists by name, 'liked songs', or anything to search for (e.g. 'lofi focus').", inputSchema: { type: 'object', properties: { query: str('Playlist name, album or search terms') }, required: ['query'] } },
  { name: 'stop_spotify', description: 'Stop or pause Spotify on the dashboard.', inputSchema: { type: 'object', properties: {} } },
  { name: 'set_metric', description: 'Create or update a metric tile on the dashboard (top right), e.g. MRR, weight, steps, open PRs. Matched by label.', inputSchema: { type: 'object', properties: { label: str('Metric name'), value: str('Current value'), unit: str('Optional unit, e.g. %, k, kg') }, required: ['label', 'value'] } },
  { name: 'add_countdown', description: 'Add a countdown tile to an important date.', inputSchema: { type: 'object', properties: { title: str('What it is'), date: str('ISO date or date-time') }, required: ['title', 'date'] } },
  { name: 'add_note', description: 'Save a note to the dashboard Notes (top left). The first line is its title.', inputSchema: { type: 'object', properties: { text: str('Note text') }, required: ['text'] } },
  { name: 'list_notes', description: "Read the user's dashboard notes.", inputSchema: { type: 'object', properties: {} }, annotations: { readOnlyHint: true } },
  { name: 'next_photo', description: 'Switch the background to the next photo.', inputSchema: { type: 'object', properties: {} } },
  { name: 'show_message', description: 'Show a short, calm message at the top of the dashboard (a nudge, reminder or encouragement).', inputSchema: { type: 'object', properties: { text: str('Message, under 120 characters') }, required: ['text'] } },
  { name: 'show_today_board', description: "Open (or close) the full-screen board of today's tasks.", inputSchema: { type: 'object', properties: { open: { type: 'boolean' } } } },
  { name: 'get_layout', description: "See what you can change on the user's screen with customize, and how it is set now: which pieces show, where the glass panels sit, the look and the clock.", inputSchema: { type: 'object', properties: {} }, annotations: { readOnlyHint: true } },
  { name: 'customize', description: "Change the user's screen. Send only the settings to change, by name from get_layout, e.g. {\"show.agenda\": true, \"appearance.theme\": \"light\"}. Every dashboard applies it, now if open, otherwise the next time it opens. The user can change it back in Settings.", inputSchema: { type: 'object', properties: { changes: { type: 'object', description: 'Setting name to new value' } }, required: ['changes'] }, annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false } },
  { name: 'find_bus_stops', description: 'Find CATA bus stops (State College, PA) by street or place name, to set transit.stop with customize.', inputSchema: { type: 'object', properties: { query: str('Street or place, e.g. "College Allen" or "Pattee"') }, required: ['query'] }, annotations: { readOnlyHint: true, openWorldHint: true } },
];

function displayAgent(clientName = '') {
  const s = sourceFor(clientName);
  if (/^(openai|chatgpt|claude)/i.test(clientName) || /mcp/i.test(clientName)) return { chatgpt: 'ChatGPT', claude: 'Claude', friday: 'Friday' }[s] || clientName;
  return clientName || 'Agent';
}

function sourceFor(clientName = '') {
  const n = clientName.toLowerCase();
  if (n.includes('openai') || n.includes('chatgpt') || n.includes('codex')) return 'chatgpt';
  if (n.includes('friday')) return 'friday';
  if (n.includes('claude')) return 'claude';
  return 'ai';
}

async function callTool(name, a = {}, source = 'ai', client = '') {
  const agent = displayAgent(client);
  const text = (v) => (typeof v === 'string' ? v : JSON.stringify(v, null, 2));
  switch (name) {
    case 'get_dashboard': return text(await summary());
    case 'get_guide': return GUIDE;
    case 'check_in': {
      // Settle first, so a view past its time is gone and its view-ended event is in this reply.
      canvas.pruneExpired(state);
      canvas.settleView(state);
      const dashboard = await summary();
      const out = { ...routine.checkIn(state, agent), dashboard, view: state.view, events: canvas.takeEvents(state, { agent }) };
      save();
      return text(out);
    }
    case 'set_routine': {
      const { items, paused, deleted } = routine.setRoutine(state, a, agent);
      commit();
      const kept = [paused.length ? ` Still paused by the person: ${paused.join(', ')}.` : '', deleted.length ? ` Left out because the person deleted them: ${deleted.join(', ')}.` : ''].join('');
      return `Routine saved with ${items.length} item${items.length === 1 ? '' : 's'}. You keep it now; check_in hands you what is due.${kept}`;
    }
    case 'put_card': {
      const { card, created } = canvas.putCard(state, a.card, agent);
      commit();
      const shown = clients.size ? 'It is on screen now.' : 'No tab is open; the user will see it on their next new tab.';
      return `${created ? 'Placed' : 'Updated'} card "${card.title || card.id}" (id ${card.id}, ${card.place}). ${shown}`;
    }
    case 'remove_card': { const ok = canvas.removeCard(state, a.id); if (ok) commit(); return ok ? `Removed card ${a.id}.` : `No card with id ${a.id}.`; }
    case 'show_view': {
      const v = canvas.showView(state, a, agent);
      commit();
      const until = new Date(v.until).toLocaleTimeString('en-US', { timeZone: state.timeZone || undefined, hour: 'numeric', minute: '2-digit' });
      return `Showing view "${v.title || v.id}" (${v.layout}, ${v.cards.length} card${v.cards.length === 1 ? '' : 's'}) until ${until}. ${clients.size ? 'It is on screen now.' : 'No tab is open; the user will see it on their next new tab.'}`;
    }
    case 'clear_view': { const ok = canvas.endView(state); if (ok) commit(); return ok ? 'The view ended. The usual dashboard is back.' : 'No view is showing.'; }
    case 'list_cards': return text(state.cards.filter((c) => !a.mine || (c.owner || c.agent).toLowerCase() === agent.toLowerCase()));
    case 'get_events': { const ev = canvas.takeEvents(state, { agent: a.all ? undefined : agent, peek: !!a.peek }); if (!a.peek && ev.length) save(); return ev.length ? text(ev) : 'No new events.'; }
    case 'schedule': { const s = canvas.addSchedule(state, { at: a.at, cron: a.cron, do: a.do, name: a.name }, agent); commit(); return `Scheduled ${s.name || s.do.type} (id ${s.id}). Next run ${new Date(s.nextRun).toLocaleString('en-US', { timeZone: state.timeZone || undefined })}.`; }
    case 'list_schedules': return text(state.schedules);
    case 'cancel_schedule': { const ok = canvas.cancelSchedule(state, a.id); if (ok) commit(); return ok ? 'Cancelled.' : `No schedule with id ${a.id}.`; }
    case 'list_tasks': {
      const list = a.list || 'today';
      const tasks = state.tasks.filter((t) => (list === 'all' ? true : list === 'done' ? t.done : t.list === list && !t.done));
      return text(tasks.map(({ id, title, done, list: l, source: s }) => ({ id, title, done, list: l, source: s })));
    }
    case 'add_tasks': {
      const added = (a.tasks || []).map((t) => ops.addTask({ title: t.title, list: t.list, source }));
      commit();
      return `Added ${added.length} task${added.length === 1 ? '' : 's'}: ${added.map((t) => `"${t.title}"`).join(', ')}.`;
    }
    case 'update_task': { const t = ops.updateTask({ id: a.task, title: a.title, list: a.list, done: a.done }); commit(); return `Updated "${t.title}".`; }
    case 'complete_task': { const t = ops.updateTask({ id: a.task, done: true }); commit(); return `Marked "${t.title}" done.`; }
    case 'delete_task': { const t = ops.deleteTask({ id: a.task }); commit(); return `Deleted "${t.title}".`; }
    case 'clear_completed': { const n = ops.clearCompleted(); commit(); return `Cleared ${n} completed task${n === 1 ? '' : 's'}.`; }
    case 'set_main_goal': { ops.setGoal({ text: a.text }); commit(); return `Today's main goal is now "${a.text}".`; }
    case 'complete_main_goal': { const g = ops.goalDone({ done: a.done ?? true }); commit(); return g.done ? `Main goal "${g.text}" marked done.` : `Main goal "${g.text}" marked not done.`; }
    case 'set_top_tasks': {
      const items = ops.setTop({ tasks: a.tasks, source });
      commit();
      const done = items.filter((t) => t.done);
      return `Top three set: ${items.map((t) => `"${t.title}"`).join(', ')}.${done.length ? ` Already checked off, so send replacements: ${done.map((t) => `"${t.title}"`).join(', ')}.` : ''}`;
    }
    case 'get_calendar': {
      const events = (await calendarEvents(a.days || 7)).filter((e) => e.end > Date.now());
      if (!state.calendarSources.length) return 'No calendar is connected. Add an iCal link in the dashboard: Settings > Calendar.';
      return text(events.map((e) => ({ title: e.title, start: new Date(e.start).toISOString(), end: new Date(e.end).toISOString(), allDay: e.allDay, location: e.location || undefined, link: e.link || undefined, calendar: e.calendar })));
    }
    case 'start_focus': return command({ type: 'focus.start', minutes: a.minutes, intent: a.intent, sound: a.sound });
    case 'stop_focus': return command({ type: 'focus.stop' });
    case 'play_sound': return command({ type: 'sound.play', scene: a.scene });
    case 'stop_sound': return command({ type: 'sound.stop' });
    case 'play_spotify': return command({ type: 'spotify.play', query: a.query });
    case 'stop_spotify': return command({ type: 'spotify.stop' });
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
    case 'next_photo': return command({ type: 'photo.next' });
    case 'show_message': return command({ type: 'notify', text: String(a.text || '').slice(0, 160), source });
    case 'show_today_board': return command({ type: 'board', open: a.open ?? true });
    case 'get_layout': return text({
      canChange: Object.fromEntries(Object.entries(LAYOUT).map(([k, spec]) => [k, `${spec.about} (${describe(spec)})`])),
      now: seenLayout ? seenLayout.values : null,
      nowReportedAt: seenLayout ? new Date(seenLayout.at).toISOString() : 'No dashboard has reported yet. Open a new tab with the bridge connected.',
    });
    case 'customize': {
      const { ok, errors } = checkChanges(a.changes);
      if (!Object.keys(ok).length) throw new Error(errors.join('; ') || 'Nothing to change');
      const at = Math.max(Date.now(), (state.layout.at(-1)?.at || 0) + 1);
      state.layout = [...state.layout, { at, changes: ok, source: agent }].slice(-50);
      writeJSON(STATE_FILE, state);
      broadcast('layout', state.layout.slice(-1));
      const done = `Changed ${Object.keys(ok).join(', ')}${clients.size ? ` on ${clients.size} open dashboard${clients.size > 1 ? 's' : ''}` : '. No dashboard is open, so it applies the next time one opens'}.`;
      return errors.length ? `${done} Skipped: ${errors.join('; ')}.` : done;
    }
    case 'find_bus_stops': {
      if (Date.now() - busStops.at > 86_400_000) busStops = { at: Date.now(), list: await fetchStops() };
      const hits = matchStops(busStops.list, String(a.query || ''), 8);
      return hits.length ? text(hits.map((x) => ({ stop: x.StopId, name: x.Name }))) : `No CATA stops match "${a.query}".`;
    }
    default: throw new Error(`Unknown tool ${name}`);
  }
}

const sessions = new Map(); // Mcp-Session-Id -> client name

async function handleRpc(msg, session) {
  const { id, method, params = {} } = msg;
  const reply = (result) => ({ jsonrpc: '2.0', id, result });
  const fail = (code, message) => ({ jsonrpc: '2.0', id, error: { code, message } });
  if (method?.startsWith('notifications/')) return null;
  try {
    switch (method) {
      case 'initialize': {
        session.client = params.clientInfo?.name || '';
        return reply({
          protocolVersion: params.protocolVersion || '2025-06-18',
          capabilities: { tools: { listChanged: false }, resources: {} },
          serverInfo: { name: 'golden-hour', title: 'Golden Hour dashboard', version: VERSION },
          instructions: "Golden Hour is the user's new-tab dashboard, and you can put anything they need on it: cards (text, lists, stats, charts, or your own HTML UI using its design kit), questions with buttons, tasks, a main goal and schedules. Call get_guide once to learn the formats and design system, and get_dashboard to see what's there. Keep it calm: few cards, short words, and clean up what you add.",
        });
      }
      case 'ping': return reply({});
      case 'tools/list': return reply({ tools: TOOLS });
      case 'tools/call': {
        try {
          const out = await callTool(params.name, params.arguments || {}, sourceFor(session.client), session.client);
          return reply({ content: [{ type: 'text', text: out }] });
        } catch (e) {
          return reply({ content: [{ type: 'text', text: e.message }], isError: true });
        }
      }
      case 'resources/list': return reply({ resources: [
        { uri: 'golden-hour://guide', name: 'Agent guide', mimeType: 'text/markdown', description: 'How to use the dashboard, card formats, events, schedules' },
        { uri: 'golden-hour://design-kit.css', name: 'Design kit', mimeType: 'text/css', description: 'CSS tokens and classes for HTML cards' },
      ] });
      case 'resources/read': {
        const body = { 'golden-hour://guide': ['text/markdown', GUIDE], 'golden-hour://design-kit.css': ['text/css', KIT] }[params.uri];
        if (!body) return fail(-32602, `Unknown resource ${params.uri}`);
        return reply({ contents: [{ uri: params.uri, mimeType: body[0], text: body[1] }] });
      }
      case 'prompts/list': return reply({ prompts: [] });
      default: return fail(-32601, `Method not found: ${method}`);
    }
  } catch (e) {
    return fail(-32603, e.message);
  }
}

async function handleRpcBody(body, session) {
  if (Array.isArray(body)) {
    const out = (await Promise.all(body.map((m) => handleRpc(m, session)))).filter(Boolean);
    return out.length ? out : null;
  }
  return handleRpc(body, session);
}

// ---------------------------------------------------------------- HTTP
const ALLOWED_ORIGIN = /^(chrome-extension:\/\/[a-p]{32}|https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?)$/;

function isLoopback(req) {
  const a = req.socket.remoteAddress || '';
  const proxied = req.headers['x-forwarded-for'] || req.headers['cf-connecting-ip'] || req.headers['cf-ray'];
  return !proxied && (a === '127.0.0.1' || a === '::1' || a === '::ffff:127.0.0.1');
}
function tokenOf(req, url) {
  const auth = req.headers.authorization || '';
  if (auth.startsWith('Bearer ')) return auth.slice(7);
  return url.searchParams.get('token') || '';
}
function safeEqual(a, b) {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}
// Local requests need no token until the bridge goes public (--public, or the dashboard's Tailscale setup).
const localOnly = () => !config.public && (HOST === '127.0.0.1' || HOST === 'localhost');
// Everything a cloud agent needs to keep the screen; never notes, deleting, schedules, focus, sound or Spotify.
const AGENT_TOOLS = new Set(['get_guide', 'get_dashboard', 'check_in', 'set_routine', 'put_card', 'remove_card', 'list_cards', 'get_events', 'show_view', 'clear_view', 'set_top_tasks', 'get_layout', 'customize', 'find_bus_stops', 'list_tasks', 'add_tasks', 'update_task', 'complete_task', 'set_main_goal', 'set_metric', 'add_countdown', 'get_calendar', 'show_message']);
const LOCAL_NAMES = ['localhost', '127.0.0.1', '[::1]'];
const hostname = (host) => { try { return new URL(`http://${host}`).hostname; } catch { return ''; } };
// Sent from this computer, not through a proxy, and addressed to it by a local name: a page whose own name was
// pointed at 127.0.0.1 (DNS rebinding) sends its name as Host, so it doesn't count.
const trustedLocal = (req) => localOnly() && isLoopback(req) && LOCAL_NAMES.includes(hostname(req.headers.host || ''));
function authorized(req, url, pathToken) {
  const origin = req.headers.origin;
  if (origin && !ALLOWED_ORIGIN.test(origin)) return false;        // web pages can't poke the bridge
  if (trustedLocal(req)) return true;
  return safeEqual(pathToken || tokenOf(req, url), config.token);   // remote (tunnel) needs the token
}
const usesAgentKey = (req) => !req.headers.origin && safeEqual(req.headers.authorization || '', `Bearer ${config.agentKey}`);
// The commands prompt holds the agent key: only the extension and the bridge's own pages, never another page on localhost.
// What an agent on this computer needs to connect: the address, and the exact command for a stdio MCP server.
function localConnect() {
  const env = {};
  if (PORT !== 7788) env.GOLDEN_HOUR_PORT = String(PORT);
  if (process.env.GOLDEN_HOUR_HOME) env.GOLDEN_HOUR_HOME = DIR;
  const host = HOST === '0.0.0.0' || HOST === '::' ? '127.0.0.1' : HOST;
  return { url: `http://${host}:${PORT}`, node: process.execPath, server: path.join(HERE, 'server.mjs'), env, shell: localOnly() };
}
function ownOrigin(req) {
  const origin = req.headers.origin;
  if (!origin || /^chrome-extension:\/\/[a-p]{32}$/.test(origin)) return true;
  try { return new URL(origin).host === req.headers.host; } catch { return false; }
}

// Checking a public address: fetch <address>/api/health with a one-time value and no credentials, since the
// address may be wrong or hostile. This bridge answers a health request carrying its own pending value with its
// instance, so a matching instance proves the address reaches this bridge. It also notes whether the probe
// arrived looking like a local request, which would let anyone use that address without the token.
const PUBLIC_URL = /^(https:\/\/[\w.-]+|http:\/\/(localhost|127\.0\.0\.1))(:\d+)?$/;
const probes = new Map();   // pending value -> { until, local }; local is set once it arrives
function takeProbe(value, req) {
  for (const [p, entry] of probes) {
    if (entry.until < Date.now()) probes.delete(p);
    else if (entry.local == null && safeEqual(value, p)) { entry.local = trustedLocal(req); return true; }
  }
  return false;
}
// { local } when the address reaches this bridge, else null.
async function reachesThisBridge(base) {
  const probe = crypto.randomBytes(18).toString('base64url');
  const entry = { until: Date.now() + 10_000, local: null };
  probes.set(probe, entry);
  try {
    const r = await fetch(`${base}/api/health?probe=${probe}`, { redirect: 'manual', signal: AbortSignal.timeout(4000) });
    return r.ok && safeEqual((await r.json()).instance || '', INSTANCE) ? { local: entry.local } : null;
  } catch { return null; } finally { probes.delete(probe); }
}

function cors(req, res) {
  const origin = req.headers.origin;
  if (origin && ALLOWED_ORIGIN.test(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, Mcp-Session-Id, Mcp-Protocol-Version');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
    res.setHeader('Access-Control-Expose-Headers', 'Mcp-Session-Id');
  }
}
function send(res, status, body, headers = {}) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', ...headers });
  res.end(body == null ? '' : JSON.stringify(body));
}
function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > 1_000_000) { reject(new Error('Body too large')); req.destroy(); }
      chunks.push(c);
    });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); } catch { reject(new Error('Invalid JSON')); }
    });
  });
}

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png' };
function serveStatic(req, res, pathname) {
  const page = pathname === '/' || pathname === '/spotify' ? '/index.html' : decodeURIComponent(pathname);   // /spotify = sign-in return
  const file = path.resolve(STATIC_ROOT, `.${page}`);
  if (!file.startsWith(STATIC_ROOT + path.sep) && file !== STATIC_ROOT) return send(res, 403, { error: 'Forbidden' });
  return sendFile(res, file);
}
function sendFile(res, file) {
  fs.readFile(file, (err, buf) => {
    if (err) return send(res, 404, { error: 'Not found' });
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    res.end(buf);
  });
}

function openapi(base) {
  const ref = (s) => ({ $ref: `#/components/schemas/${s}` });
  const json = (schema) => ({ content: { 'application/json': { schema } } });
  return {
    openapi: '3.1.0',
    info: { title: 'Golden Hour dashboard', version: VERSION, description: "Read and update the user's new-tab dashboard: tasks, main goal, focus sessions and calendar." },
    servers: [{ url: base }],
    components: {
      securitySchemes: { bearer: { type: 'http', scheme: 'bearer' } },
      schemas: {
        Task: { type: 'object', properties: { id: { type: 'string' }, title: { type: 'string' }, done: { type: 'boolean' }, list: { type: 'string', enum: ['today', 'inbox'] } } },
      },
    },
    security: [{ bearer: [] }],
    paths: {
      '/api/summary': { get: { operationId: 'getDashboard', summary: "Today's overview", responses: { 200: { description: 'OK' } } } },
      '/api/tasks': {
        get: { operationId: 'listTasks', summary: 'List tasks', parameters: [{ name: 'list', in: 'query', schema: { type: 'string', enum: ['today', 'inbox', 'done', 'all'] } }], responses: { 200: json({ type: 'array', items: ref('Task') }) } },
        post: { operationId: 'addTask', summary: 'Add a task', requestBody: json({ type: 'object', required: ['title'], properties: { title: { type: 'string' }, list: { type: 'string', enum: ['today', 'inbox'] } } }), responses: { 201: json(ref('Task')) } },
      },
      '/api/tasks/{id}': {
        patch: { operationId: 'updateTask', summary: 'Update a task (id or title)', parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }], requestBody: json({ type: 'object', properties: { title: { type: 'string' }, done: { type: 'boolean' }, list: { type: 'string', enum: ['today', 'inbox'] } } }), responses: { 200: json(ref('Task')) } },
        delete: { operationId: 'deleteTask', summary: 'Delete a task (id or title)', parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }], responses: { 200: { description: 'Deleted' } } },
      },
      '/api/goal': { put: { operationId: 'setMainGoal', summary: "Set or complete today's main goal", requestBody: json({ type: 'object', properties: { text: { type: 'string' }, done: { type: 'boolean' } } }), responses: { 200: { description: 'OK' } } } },
      '/api/calendar/events': { get: { operationId: 'getCalendar', summary: 'Upcoming events', parameters: [{ name: 'days', in: 'query', schema: { type: 'integer' } }], responses: { 200: { description: 'OK' } } } },
      '/api/commands': { post: { operationId: 'sendCommand', summary: 'Control the open dashboard', requestBody: json({ type: 'object', required: ['type'], properties: { type: { type: 'string', enum: ['focus.start', 'focus.stop', 'sound.play', 'sound.stop', 'spotify.play', 'spotify.stop', 'photo.next', 'notify', 'board'] }, minutes: { type: 'number' }, intent: { type: 'string' }, scene: { type: 'string' }, query: { type: 'string' }, text: { type: 'string' }, open: { type: 'boolean' } } }), responses: { 200: { description: 'OK' } } } },
    },
  };
}

async function route(req, res) {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const p = url.pathname;
  cors(req, res);
  if (req.method === 'OPTIONS') return send(res, 204, null);

  // MCP: POST /mcp (local or bearer token) or POST /mcp/<token> (for connectors that can't set headers)
  const mcp = p.match(/^\/mcp(?:\/([\w-]+))?\/?$/);
  if (mcp) {
    if (!authorized(req, url, mcp[1])) return send(res, 401, { error: 'Unauthorized' });
    if (req.method === 'GET') return send(res, 405, { error: 'This server does not stream; use POST' }, { Allow: 'POST' });
    if (req.method === 'DELETE') { sessions.delete(req.headers['mcp-session-id']); return send(res, 204, null); }
    if (req.method !== 'POST') return send(res, 405, { error: 'Method not allowed' });
    const body = await readBody(req);
    let sid = req.headers['mcp-session-id'];
    // A session this bridge doesn't know (it restarted): 404 tells the client to initialize again, so its name
    // and its routine are not lost to a nameless new session.
    if (sid && !sessions.has(sid) && ![].concat(body).some((m) => m?.method === 'initialize')) {
      return send(res, 404, { jsonrpc: '2.0', id: null, error: { code: -32001, message: 'Session not found. Initialize again.' } });
    }
    if (!sid || !sessions.has(sid)) { sid = crypto.randomUUID(); sessions.set(sid, { client: '' }); }
    const out = await handleRpcBody(body, sessions.get(sid));
    if (!out) return send(res, 202, null, { 'Mcp-Session-Id': sid });
    return send(res, 200, out, { 'Mcp-Session-Id': sid });
  }

  if (p === '/openapi.json') return send(res, 200, openapi(`${url.protocol}//${req.headers.host}`));
  if (p === '/status') return sendFile(res, path.join(HERE, 'status.html'));
  if (!p.startsWith('/api/')) return serveStatic(req, res, p);
  if (p === '/api/health' && req.method === 'GET' && url.searchParams.has('probe') && takeProbe(url.searchParams.get('probe'), req)) return send(res, 200, { ok: true, instance: INSTANCE });
  const toolCall = p.match(/^\/api\/tools\/([a-z_]+)$/);
  const viaKey = usesAgentKey(req);
  if (viaKey) {
    if (req.method !== 'POST' || !AGENT_TOOLS.has(toolCall?.[1])) return send(res, 403, { error: `This key can only call these tools, with POST /api/tools/<name>: ${[...AGENT_TOOLS].join(', ')}` });
    agentAt = Date.now();
  } else if (!authorized(req, url)) return send(res, 401, { error: 'Unauthorized' });

  const body = ['POST', 'PUT', 'PATCH'].includes(req.method) ? await readBody(req) : {};
  const key = `${req.method} ${p}`;
  const src = body.source || 'ai';

  if (key === 'GET /api/health') return send(res, 200, { ok: true, version: VERSION, dashboards: clients.size, instance: INSTANCE });
  if (key === 'GET /api/status') {
    const { owner, lastCheckIn, staleSince } = state.routine;
    return send(res, 200, { startedAt, public: !!config.public, publicUrl: readJSON(CONFIG_FILE, {}).publicUrl || '', dashboards: clients.size, agentAt, top: publicState().top, routine: { owner, lastCheckIn, staleSince } });
  }
  // Plain HTTP access to every agent tool, for agents and scripts that don't speak MCP.
  if (key === 'GET /api/tools') return send(res, 200, { guide: `${url.protocol}//${req.headers.host}/api/guide`, tools: TOOLS });
  if (key === 'GET /api/guide') { res.writeHead(200, { 'Content-Type': 'text/markdown; charset=utf-8' }); return res.end(GUIDE); }
  if (toolCall && req.method === 'POST') {
    if (!TOOLS.some((t) => t.name === toolCall[1])) return send(res, 404, { error: `No tool named ${toolCall[1]}` });
    const agentName = String(req.headers['x-agent'] || body.agent || (viaKey ? 'Your agent' : 'Agent')).slice(0, 40);
    try {
      return send(res, 200, { result: await callTool(toolCall[1], body, sourceFor(agentName), agentName) });
    } catch (e) {
      return send(res, 400, { error: e.message });
    }
  }
  if (['/api/agent-prompt', '/api/public-url', '/api/public-setup'].includes(p) && !ownOrigin(req)) return send(res, 403, { error: 'Only Golden Hour itself can ask for this' });
  if (key === 'GET /api/agent-prompt') {
    const form = url.searchParams.get('form') || 'tools';
    if (!FORMS.includes(form)) return send(res, 400, { error: 'form must be tools or commands' });
    const base = readJSON(CONFIG_FILE, {}).publicUrl || '';   // --dot may have set it from another process
    if (form === 'commands' && !base) return send(res, 409, { error: 'Set the public address first' });
    return send(res, 200, { prompt: agentPrompt({ form, base, agentKey: config.agentKey, tools: [...AGENT_TOOLS], local: localConnect() }) });
  }
  if (key === 'PUT /api/public-url') {
    const base = String(body.url || '').trim().replace(/\/+$/, '');
    if (!PUBLIC_URL.test(base)) return send(res, 400, { error: 'Use the https address that reaches this bridge, like https://your-mac.your-tailnet.ts.net' });
    const reached = await reachesThisBridge(base);
    if (!reached) return send(res, 400, { error: "That address doesn't reach this bridge" });
    if (reached.local && !LOCAL_NAMES.includes(new URL(base).hostname)) {
      return send(res, 400, { error: 'That address reaches this bridge without marking requests as coming from outside, so anyone could use it without the token. Start the bridge with --public first.' });
    }
    config.publicUrl = base;
    saveConfig(config);
    return send(res, 204, null);
  }
  if (key === 'GET /api/public-setup') {
    return send(res, 200, { public: !!config.public, publicUrl: config.publicUrl || '', port: PORT, tailscale: await tailscaleStatus(PORT) });
  }
  // One click from the dashboard: Funnel on, token required from now on, then the address checked and saved.
  // Answers with the token, so the dashboard that asked keeps its access once local requests need it.
  if (key === 'POST /api/public-setup') {
    let ts = await tailscaleStatus(PORT);
    if (!ts.found) return send(res, 400, { error: 'Install Tailscale on this computer and sign in first', step: 'install' });
    if (!ts.running) return send(res, 400, { error: 'Open Tailscale and sign in first', step: 'signin' });
    if (!ts.funnel) {
      const on = await startFunnel(PORT);
      ts = await tailscaleStatus(PORT);
      if (!ts.funnel) return send(res, 400, on.allow ? { error: 'Allow Funnel for your tailnet, then try again', step: 'allow', url: on.allow } : { error: "Tailscale didn't turn on Funnel. Try again in a moment.", step: 'funnel' });
    }
    if (!config.public) { config.public = true; saveConfig(config); }
    if (!(await reachesThisBridge(ts.address))) return send(res, 400, { error: 'Funnel is on, but the address doesn\'t reach this bridge yet. Try again in a minute.', step: 'wait', token: config.token });
    config.publicUrl = ts.address;
    saveConfig(config);
    return send(res, 200, { url: ts.address, token: config.token });
  }
  if (key === 'GET /api/state') return send(res, 200, publicState());
  if (key === 'PUT /api/state') {
    // Dashboard pushes its local copy after working offline; newest wins.
    if ((body.updatedAt || 0) > state.updatedAt) {
      state = { ...state, tasks: body.tasks || [], goal: body.goal || state.goal, focusLog: body.focusLog || state.focusLog, focusSessions: body.focusSessions || state.focusSessions, widgets: body.widgets || state.widgets, notes: body.notes || state.notes };
      for (const t of body.top?.items || []) ops.topDone({ id: t.id, done: t.done });   // the agent owns the list; only checks come from the dashboard
      commit();
    }
    return send(res, 200, publicState());
  }
  if (key === 'POST /api/ops') {
    for (const op of [].concat(body.ops || body.op || [])) applyClientOp(op);
    commit();
    return send(res, 200, { ok: true, updatedAt: state.updatedAt });
  }
  if (key === 'POST /api/presence') {
    presence = { ...body, at: Date.now() };
    if (body.layout && typeof body.layout === 'object') seenLayout = { values: body.layout, at: presence.at };
    if (canvas.setTimeZone(state, body.timeZone)) save();
    return send(res, 204, null);
  }
  if (key === 'GET /api/summary') return send(res, 200, await summary());
  if (key === 'GET /api/tasks') {
    const list = url.searchParams.get('list') || 'all';
    return send(res, 200, state.tasks.filter((t) => (list === 'all' ? true : list === 'done' ? t.done : t.list === list && !t.done)));
  }
  if (key === 'POST /api/tasks') { const t = ops.addTask({ title: body.title, list: body.list, source: src }); commit(); return send(res, 201, t); }
  const tm = p.match(/^\/api\/tasks\/(.+)$/);
  if (tm && req.method === 'PATCH') { const t = ops.updateTask({ id: decodeURIComponent(tm[1]), ...body }); commit(); return send(res, 200, t); }
  if (tm && req.method === 'DELETE') { const t = ops.deleteTask({ id: decodeURIComponent(tm[1]) }); commit(); return send(res, 200, t); }
  if (key === 'PUT /api/goal') {
    if (body.text != null) ops.setGoal({ text: body.text });
    if (body.done != null) ops.goalDone({ done: body.done });
    commit();
    return send(res, 200, state.goal);
  }
  if (key === 'POST /api/commands') return send(res, 200, { result: command(body) });
  if (key === 'GET /api/calendar/sources') return send(res, 200, state.calendarSources.map(({ name }) => ({ name })));
  if (key === 'PUT /api/calendar/sources') {
    state.calendarSources = (body.sources || []).filter((s) => s && /^(https?|webcal):\/\//.test(s.url)).map((s) => ({ name: String(s.name || 'Calendar'), url: s.url }));
    calCache = { at: 0, events: [] };
    commit();
    return send(res, 200, { ok: true, count: state.calendarSources.length });
  }
  if (key === 'GET /api/calendar/events') return send(res, 200, { events: await calendarEvents(Number(url.searchParams.get('days') || 7), url.searchParams.has('refresh')) });
  if (key === 'GET /api/stream') {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
    res.write(`event: state\ndata: ${JSON.stringify(publicState())}\n\n`);
    if (state.layout.length) res.write(`event: layout\ndata: ${JSON.stringify(state.layout)}\n\n`);
    clients.add(res);
    req.on('close', () => clients.delete(res));
    return undefined;
  }
  return send(res, 404, { error: `No route for ${key}` });
}

function startHttp() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      route(req, res).catch((e) => {
        if (!res.headersSent) send(res, 400, { error: e.message });
      });
    });
    server.on('error', (e) => {
      if (e.code === 'EADDRINUSE') resolve(null);
      else throw e;
    });
    server.listen(PORT, HOST, () => resolve(server));
  });
}

function startTunnel() {
  const cf = spawn('cloudflared', ['tunnel', '--no-autoupdate', '--url', `http://127.0.0.1:${PORT}`], { stdio: ['ignore', 'pipe', 'pipe'] });
  let shown = false;
  const scan = (buf) => {
    const m = buf.toString().match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/);
    if (m && !shown) {
      shown = true;
      log('');
      log('Public tunnel is up. For ChatGPT (Settings > Apps & Connectors > Create), use:');
      log(`  MCP server URL:  ${m[0]}/mcp/${config.token}`);
      log(`  OpenAPI (Custom GPT actions): ${m[0]}/openapi.json  (Bearer ${config.token})`);
      log('This URL changes each time the tunnel restarts. Anyone with it can edit your tasks, so keep it private.');
    }
  };
  cf.stdout.on('data', scan);
  cf.stderr.on('data', scan);
  cf.on('error', () => log('cloudflared is not installed. Install it with: brew install cloudflared'));
  process.on('exit', () => cf.kill());
}

// ---------------------------------------------------------------- stdio MCP
function startStdio(server) {
  const rl = readline.createInterface({ input: process.stdin });
  const session = { client: '' };
  let init = null;   // the client's initialize, sent again for a new session if the bridge restarts
  let queue = Promise.resolve();
  // Handle messages in order, and finish pending replies before exiting when stdin closes.
  rl.on('line', (line) => { queue = queue.then(() => handleLine(line)).catch((e) => log(e.message)); });
  rl.on('close', () => queue.then(() => process.exit(0)));
  async function handleLine(line) {
    if (!line.trim()) return;
    let msg;
    try { msg = JSON.parse(line); } catch { return; }
    // Another bridge already owns the port: forward to it so there is one source of truth.
    if (!server) init = [].concat(msg).find((m) => m?.method === 'initialize') || init;
    const out = server ? await handleRpcBody(msg, session) : await forward(msg);
    if (out) process.stdout.write(`${JSON.stringify(out)}\n`);
  }
  async function forward(msg, retry = true) {
    const r = await fetch(`http://127.0.0.1:${PORT}/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${config.token}`, ...(session.sid ? { 'Mcp-Session-Id': session.sid } : {}) },
      body: JSON.stringify(msg),
    });
    if (r.status === 404 && retry) {
      // The bridge restarted and forgot our session: start a new one as the same client, then try once more.
      session.sid = null;
      if (init) await forward(init, false);
      return forward(msg, false);
    }
    session.sid = r.headers.get('mcp-session-id') || session.sid;
    return r.status === 202 ? null : r.json();
  }
}

// Schedules, card expiry and the end of a view. Only in the process that owns the port: a --stdio forwarder
// holds the state as it was when it started, and writing that would undo the real bridge's changes.
const housekeep = () => setInterval(() => {
  const expired = canvas.pruneExpired(state);
  const ended = canvas.settleView(state);
  const stale = routine.updateStale(state);   // so open dashboards and the status page see it
  const ran = canvas.runDue(state, (s) => {
    const d = s.do;
    if (d.type === 'card') canvas.putCard(state, d.card, s.agent);
    else if (d.type === 'task') ops.addTask({ title: d.title, list: d.list, source: 'ai' });
    else if (d.type === 'message') {
      if (clients.size) command({ type: 'notify', text: String(d.text).slice(0, 160) });
      else canvas.putCard(state, { id: `msg-${s.id}`, title: s.name || 'Reminder', kind: 'text', text: String(d.text), ttlMinutes: 720 }, s.agent);
    }
  });
  if (ran) commit();   // a schedule may add a task
  else if (expired || ended || stale) save();
}, 20_000);

// Keep the bridge running at login (macOS launchd).
function setBackground(install) {
  const label = 'com.goldenhour.bridge';
  const plist = path.join(os.homedir(), 'Library/LaunchAgents', `${label}.plist`);
  const domain = `gui/${process.getuid()}`;
  const xml = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  try { execFileSync('launchctl', ['bootout', `${domain}/${label}`], { stdio: 'ignore' }); } catch { /* not running */ }
  if (!install) { fs.rmSync(plist, { force: true }); return log('The bridge no longer starts on its own.'); }
  fs.mkdirSync(path.dirname(plist), { recursive: true });
  fs.writeFileSync(plist, `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>${label}</string>
  <key>ProgramArguments</key><array><string>${xml(process.execPath)}</string><string>${xml(fileURLToPath(import.meta.url))}</string></array>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>Umask</key><integer>63</integer>
  <key>StandardErrorPath</key><string>${xml(path.join(DIR, 'bridge.log'))}</string>
</dict></plist>
`);
  // Right after a bootout, launchd can refuse for a moment while the old bridge exits.
  for (let tries = 5; ; tries--) {
    try { execFileSync('launchctl', ['bootstrap', domain, plist], { stdio: 'ignore' }); break; } catch (e) {
      if (!tries) throw e;
      execFileSync('sleep', ['1']);
    }
  }
  return log('The bridge now runs in the background and starts at login.');
}
if (args.has('--dot')) {
  const base = (process.argv[process.argv.indexOf('--dot') + 1] || '').replace(/\/+$/, '');
  if (!/^https:\/\/[\w.-]+(:\d+)?$/.test(base)) { log('Give the public address, like: node bridge/server.mjs --dot https://your-mac.your-tailnet.ts.net'); process.exit(1); }
  if (config.publicUrl !== base) saveConfig({ ...config, publicUrl: base });   // for the status page and the prompt
  console.log(agentPrompt({ form: 'commands', base, agentKey: config.agentKey, tools: [...AGENT_TOOLS] }));
  process.exit(0);
}

if (args.has('--install') || args.has('--uninstall')) {
  setBackground(args.has('--install'));
  process.exit(0);
}

const server = await startHttp();
if (server) {
  housekeep();
  log(`Bridge running on http://${HOST}:${PORT}  (dashboard, REST at /api, tools at /api/tools, MCP at /mcp)`);
  log(`Access token: ${config.token}`);
  log(`Data: ${STATE_FILE}`);
} else if (!STDIO) {
  log(`Port ${PORT} is already in use. Is another bridge running?`);
  process.exit(1);
}
if (STDIO) startStdio(server);
if (TUNNEL && server) startTunnel();
