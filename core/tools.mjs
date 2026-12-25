// The tools agents call: what they are, who may call them and what each does. Used over MCP (mcp.mjs) and plain HTTP.

import { LAYOUT, checkChanges, describe } from '../extension/js/layout.js';
import * as canvas from './canvas.mjs';
import * as designs from './designs.mjs';
import * as routine from './routine.mjs';
import { uid } from './ids.mjs';
import { commit, ops, save, sendCommand, summary, useZone } from './dashboard.mjs';

const SCENES = ['rain', 'thunder', 'ocean', 'creek', 'forest', 'wind', 'fire', 'train', 'binaural', 'white', 'pink', 'brown'];
const str = (description, extra = {}) => ({ type: 'string', description, ...extra });
const cardSchema = {
  type: 'object',
  description: 'A card. Reuse id to update it: fields you leave out stay as they are. get_guide explains every field.',
  properties: {
    id: str('Stable id; reuse it to update the card'),
    title: str('Short heading'),
    place: str('Where it appears', { enum: canvas.PLACES }),
    kind: str('What fills it. Left out, it follows from design or html, otherwise text', { enum: canvas.KINDS }),
    design: str('Id of a saved design (list_designs) that draws this card'),
    data: { type: 'object', description: 'What the design or html shows. Replaces all of it' },
    patch: { type: 'object', description: 'Change only some of the data: paths to new values, e.g. {"items.v2.done": true, "items.+": {"id": "v3", "text": "..."}, "items.v1": null}. A list item is named by its id' },
    box: { type: 'object', properties: { x: { type: 'number' }, y: { type: 'number' }, w: { type: 'number' }, h: { type: 'number' } }, description: 'For place panel: x and y from 0 (left, top) to 1 (right, bottom); w and h in px, or a share of the window up to 1. Leave h out to fit the content' },
    surface: str('glass (default) or clear: drawn straight on the photo, for design and html', { enum: ['glass', 'clear'] }),
    size: str('In the stack: line keeps it to one line until opened, open always shows it', { enum: ['line', 'open'] }),
    text: str('For kind text: short markdown-lite'),
    items: { type: 'array', items: { type: 'object' }, description: 'For kind list: [{id, text, sub?, done?}]' },
    value: { description: 'For stat/progress' }, label: str('For stat/progress'), unit: str('For stat'), delta: str('For stat, e.g. +12%'), max: { type: 'number', description: 'For progress' },
    chart: { type: 'object', description: '{type: bar|line, labels: [], series: [{name, values: []}]}' },
    columns: { type: 'array', description: 'For table: 1 to 8 column names. For board: 1 to 5 columns [{id, title, items: [{id, text, sub?}]}], up to 30 items each' },
    rows: { type: 'array', items: { type: 'array' }, description: 'For table: up to 50 rows, each an array of cells in column order' },
    html: str('An interface of your own for this one card: HTML with <style> and <script>, run in a sandboxed frame. To use it again, save it with save_design'),
    height: { type: 'number', description: 'For html and design: a fixed height in px (otherwise it fits its content)' },
    accent: str('Color', { enum: canvas.ACCENTS }), icon: str('Optional icon name'), priority: str('low | normal | high', { enum: ['low', 'normal', 'high'] }),
    actions: { type: 'array', items: { type: 'object' }, description: 'Up to 4 buttons: [{id, label, style?: primary|danger}]' },
    reply: { type: 'object', description: '{placeholder}: adds a text box; answers arrive as reply events' },
    link: { type: 'object', description: '{url, label}' },
    removeOnAction: { type: 'boolean' }, dismissible: { type: 'boolean' },
    showAt: str('ISO time to appear'), expiresAt: str('ISO time to disappear'), ttlMinutes: { type: 'number', description: 'Minutes until it disappears' },
    agent: str('Display name to show as the sender (defaults to your client name). Its events still come to you'),
  },
};

// Hints for assistants: READ only reads, WRITE changes things, DESTROY removes data.
const READ = { readOnlyHint: true, destructiveHint: false, openWorldHint: false };
const WRITE = { readOnlyHint: false, destructiveHint: false, openWorldHint: false };
const DESTROY = { readOnlyHint: false, destructiveHint: true, openWorldHint: false };
const NONE = { type: 'object', properties: {} };

export const TOOLS = [
  { name: 'check_in', title: 'Check in', description: "Your one call each time you wake up: the time in the person's zone, their wishes and whether they changed, your routine and what is due now, the dashboard, the current view and new events. Due items and events are marked handed out.", inputSchema: NONE, annotations: WRITE },
  { name: 'set_routine', title: 'Write the routine', description: "Replace the routine you keep for the person, written from their wishes: up to 20 items, each a 5-field cron in the person's time zone and what to do in plain words. You keep it from now on and get its due items from check_in. Items the person paused stay paused and ones they deleted stay out.", inputSchema: { type: 'object', properties: { items: { type: 'array', maxItems: 20, items: { type: 'object', properties: { id: str('Stable id, e.g. morning'), when: str("5-field cron in the person's time zone, e.g. 30 7 * * 1-5"), what: str('What to do then, in plain words, up to 200 characters'), enabled: { type: 'boolean' } }, required: ['id', 'when', 'what'] } } }, required: ['items'] }, annotations: WRITE },
  { name: 'get_guide', title: 'Read the guide', description: 'Read this first: how the Golden Hour dashboard works, the design system, card formats, events and schedules.', inputSchema: NONE, annotations: READ },
  { name: 'put_card', title: 'Place a card', description: 'Put something on the screen, or update it (same id). Show it any way you like: quick kinds for plain things (text, list, stat, progress, chart, table, board), or an interface you invent, as html for one card or a saved design you fill with data. If a dashboard is open, the answer says how it came out: its size and anything wrong.', inputSchema: { type: 'object', properties: { card: cardSchema }, required: ['card'] }, annotations: WRITE },
  { name: 'remove_card', title: 'Remove a card', description: 'Remove a card by id.', inputSchema: { type: 'object', properties: { id: str('Card id') }, required: ['id'] }, annotations: DESTROY },
  { name: 'list_cards', title: 'List cards', description: 'List cards on the dashboard. mine=true for only yours.', inputSchema: { type: 'object', properties: { mine: { type: 'boolean' } } }, annotations: READ },
  { name: 'save_design', title: 'Save a design', description: "Keep an interface you wrote so you can show it again by sending only data (put_card with design and data). Send all of it once; later send the id and only what you improve, and every card using it follows. Any agent the person connected can use it. If a dashboard is open, it is tried out of sight with your sample, with long text and with no data, and the answer says what came of it.", inputSchema: { type: 'object', properties: { id: str('Short lower-case words joined by dashes, e.g. reading-list'), description: str('What it shows and when to use it, in a sentence or two'), shape: { description: 'The data it takes, field by field, in words or as an object: {"items": "[{id, title, minutes?}] in reading order"}' }, sample: { type: 'object', description: 'Realistic example data in that shape' }, html: str('The interface: markup, <style> and <script> in one string. get_guide shows how') }, required: ['id'] }, annotations: WRITE },
  { name: 'list_designs', title: 'List designs', description: "Every saved design, the person's and the ones that come with Golden Hour: what it is for, the data it takes and which cards use it.", inputSchema: NONE, annotations: READ },
  { name: 'get_design', title: 'Read a design', description: 'One design in full, with its html and sample data: to fill it, learn from it, or copy it into one of your own.', inputSchema: { type: 'object', properties: { id: str('Design id') }, required: ['id'] }, annotations: READ },
  { name: 'delete_design', title: 'Delete a design', description: 'Delete a saved design no card uses.', inputSchema: { type: 'object', properties: { id: str('Design id') }, required: ['id'] }, annotations: DESTROY },
  { name: 'show_view', title: 'Show a view', description: 'Take over the screen for a while with cards you already put. layout single: one card, large and alone (a morning update). columns: 2 to 4 cards side by side (a work board next to the top three). normal: the usual dashboard with only the keep pieces showing, plus up to 4 cards. full: one card fills the screen. grid: up to 8 cards arranged as you draw them in areas. One view at a time; a new one replaces the old. It ends at until (at most 12 hours), with clear_view, or when the person goes back to their dashboard.', inputSchema: { type: 'object', properties: { id: str('Stable id for this view'), title: str('Short title'), layout: str('How the cards fill the screen', { enum: ['single', 'columns', 'normal', 'full', 'grid'] }), cards: { type: 'array', items: { type: 'string' }, description: 'Ids of cards you already put' }, areas: { type: 'array', items: { type: 'string' }, description: 'For grid, instead of cards: rows of card ids, one per cell, "." for empty, e.g. ["plan plan next", "plan plan replies"]' }, keep: { type: 'array', items: { type: 'string', enum: canvas.KEEPABLE }, description: 'Dashboard pieces that stay visible (default ["clock"], or none for full). The photo always stays.' }, until: str('ISO time it ends, at most 12 hours away'), minutes: { type: 'number', description: 'Or how many minutes it lasts (default 60)' } }, required: ['layout'] }, annotations: WRITE },
  { name: 'clear_view', title: 'End the view', description: 'End the view now and give the person their usual dashboard back.', inputSchema: NONE, annotations: WRITE },
  // Not read-only: reading events, like checking in, marks them handed out.
  { name: 'get_events', title: 'Get card events', description: 'What the user did with cards since you last asked (button presses, checks, board clicks, replies, dismissals, changes to a design\'s data), and problem events: a design that broke, came out empty or did not fit. peek=true to not mark them read.', inputSchema: { type: 'object', properties: { peek: { type: 'boolean' }, all: { type: 'boolean', description: 'Include events for other agents' } } }, annotations: WRITE },
  { name: 'schedule', title: 'Schedule something', description: "Do something later: once at an ISO time (at) or repeating (cron, user's local time). do = {type: card, card} | {type: message, text} | {type: task, title, list}.", inputSchema: { type: 'object', properties: { name: str('Label for the user'), at: str('ISO date-time, runs once'), cron: str('5-field cron, e.g. 0 9 * * 1-5'), do: { type: 'object', description: '{type: card|message|task, ...}' } }, required: ['do'] }, annotations: WRITE },
  { name: 'list_schedules', title: 'List schedules', description: 'List schedules.', inputSchema: NONE, annotations: READ },
  { name: 'cancel_schedule', title: 'Cancel a schedule', description: 'Cancel a schedule by id.', inputSchema: { type: 'object', properties: { id: str('Schedule id') }, required: ['id'] }, annotations: DESTROY },
  { name: 'get_dashboard', title: "Get today's overview", description: "Get today's overview: main goal, today's tasks, inbox count, minutes focused, upcoming calendar events and what the dashboard is showing.", inputSchema: NONE, annotations: READ },
  { name: 'list_tasks', title: 'List tasks', description: 'List tasks. list = today | inbox | done | all (default today).', inputSchema: { type: 'object', properties: { list: str('Which list', { enum: ['today', 'inbox', 'done', 'all'] }) } }, annotations: READ },
  { name: 'add_tasks', title: 'Add tasks', description: "Add one or more tasks. They appear on the dashboard immediately. Use list 'today' for things to do today, 'inbox' for later.", inputSchema: { type: 'object', properties: { tasks: { type: 'array', items: { type: 'object', properties: { title: str('Task text'), list: str('today or inbox', { enum: ['today', 'inbox'] }) }, required: ['title'] } } }, required: ['tasks'] }, annotations: WRITE },
  { name: 'update_task', title: 'Edit a task', description: 'Edit a task: rename it, move it between today and inbox, or mark it done/undone. `task` is the task id or its title.', inputSchema: { type: 'object', properties: { task: str('Task id or title'), title: str('New title'), list: str('today or inbox', { enum: ['today', 'inbox'] }), done: { type: 'boolean' } }, required: ['task'] }, annotations: WRITE },
  { name: 'complete_task', title: 'Complete a task', description: 'Mark a task done. `task` is the task id or its title.', inputSchema: { type: 'object', properties: { task: str('Task id or title') }, required: ['task'] }, annotations: WRITE },
  { name: 'delete_task', title: 'Delete a task', description: 'Delete a task. `task` is the task id or its title.', inputSchema: { type: 'object', properties: { task: str('Task id or title') }, required: ['task'] }, annotations: DESTROY },
  { name: 'clear_completed', title: 'Clear completed tasks', description: 'Remove all completed tasks.', inputSchema: NONE, annotations: DESTROY },
  { name: 'set_main_goal', title: 'Set the main goal', description: "Set today's main goal (the big line under the greeting).", inputSchema: { type: 'object', properties: { text: str('The goal') }, required: ['text'] }, annotations: WRITE },
  { name: 'complete_main_goal', title: 'Complete the main goal', description: "Mark today's main goal done (or not done with done=false).", inputSchema: { type: 'object', properties: { done: { type: 'boolean' } } }, annotations: WRITE },
  { name: 'set_top_tasks', title: 'Set the top three', description: "Replace the user's top three tasks in the center of the dashboard. Send up to three, most important first. Call get_dashboard first: finishedTopTasks lists what they already checked off.", inputSchema: { type: 'object', properties: { tasks: { type: 'array', minItems: 1, maxItems: 3, items: { type: 'object', properties: { title: str('The task, under 60 characters, starting with a verb'), why: str('Optional: the deadline or reason, under 80 characters') }, required: ['title'] } } }, required: ['tasks'] }, annotations: { ...WRITE, idempotentHint: true } },
  { name: 'get_calendar', title: 'Get calendar events', description: 'Upcoming calendar events from the connected calendars.', inputSchema: { type: 'object', properties: { days: { type: 'number', description: 'How many days ahead (default 7)' } } }, annotations: READ },
  { name: 'start_focus', title: 'Start a focus session', description: 'Start a focus session on the dashboard: switches to focus mode and starts the timer.', inputSchema: { type: 'object', properties: { minutes: { type: 'number', description: 'Session length (default from settings, usually 25)' }, intent: str('What the user will focus on'), sound: str('Optional soundscape', { enum: SCENES }) } }, annotations: WRITE },
  { name: 'stop_focus', title: 'Stop focus mode', description: 'End focus mode on the dashboard.', inputSchema: NONE, annotations: WRITE },
  { name: 'play_sound', title: 'Play a soundscape', description: 'Play a soundscape on the dashboard.', inputSchema: { type: 'object', properties: { scene: str('Soundscape', { enum: SCENES }) }, required: ['scene'] }, annotations: WRITE },
  { name: 'stop_sound', title: 'Stop the soundscape', description: 'Stop the soundscape.', inputSchema: NONE, annotations: WRITE },
  { name: 'play_spotify', title: 'Play Spotify', description: "Play music from the user's Spotify on the dashboard: one of their playlists by name, 'liked songs', or anything to search for (e.g. 'lofi focus').", inputSchema: { type: 'object', properties: { query: str('Playlist name, album or search terms') }, required: ['query'] }, annotations: { ...WRITE, openWorldHint: true } },
  { name: 'stop_spotify', title: 'Stop Spotify', description: 'Stop or pause Spotify on the dashboard.', inputSchema: NONE, annotations: WRITE },
  { name: 'set_metric', title: 'Set a metric', description: 'Create or update a metric tile on the dashboard (top right), e.g. MRR, weight, steps, open PRs. Matched by label.', inputSchema: { type: 'object', properties: { label: str('Metric name'), value: str('Current value'), unit: str('Optional unit, e.g. %, k, kg') }, required: ['label', 'value'] }, annotations: WRITE },
  { name: 'add_countdown', title: 'Add a countdown', description: 'Add a countdown tile to an important date.', inputSchema: { type: 'object', properties: { title: str('What it is'), date: str('ISO date or date-time') }, required: ['title', 'date'] }, annotations: WRITE },
  { name: 'add_note', title: 'Add a note', description: 'Save a note to the dashboard Notes (top left). The first line is its title.', inputSchema: { type: 'object', properties: { text: str('Note text') }, required: ['text'] }, annotations: WRITE },
  { name: 'list_notes', title: 'Read notes', description: "Read the user's dashboard notes.", inputSchema: NONE, annotations: READ },
  { name: 'next_photo', title: 'Next photo', description: 'Switch the background to the next photo.', inputSchema: NONE, annotations: WRITE },
  { name: 'show_message', title: 'Show a message', description: 'Show a short, calm message at the top of the dashboard (a nudge, reminder or encouragement).', inputSchema: { type: 'object', properties: { text: str('Message, under 120 characters') }, required: ['text'] }, annotations: WRITE },
  { name: 'show_today_board', title: "Show today's board", description: "Open (or close) the full-screen board of today's tasks.", inputSchema: { type: 'object', properties: { open: { type: 'boolean' } } }, annotations: WRITE },
  { name: 'get_layout', title: 'See the screen settings', description: "See what you can change on the user's screen with customize, and how it is set now: which pieces show, where the glass panels sit, the look and the clock.", inputSchema: NONE, annotations: READ },
  { name: 'customize', title: 'Change the screen', description: "Change the user's screen. Send only the settings to change, by name from get_layout, e.g. {\"show.agenda\": true, \"appearance.theme\": \"light\"}. Every dashboard applies it, now if open, otherwise the next time it opens. The user can change it back in Settings.", inputSchema: { type: 'object', properties: { changes: { type: 'object', description: 'Setting name to new value' } }, required: ['changes'] }, annotations: { ...WRITE, idempotentHint: true } },
  { name: 'find_bus_stops', title: 'Find bus stops', description: "Find stops by street or place name at the user's transit agency, to set transit.agency and transit.stop with customize.", inputSchema: { type: 'object', properties: { query: str('Street or place, e.g. "Main and 5th"'), agency: str('Agency id from transit.agency in get_layout. Default: the one the user chose') }, required: ['query'] }, annotations: { ...READ, openWorldHint: true } },
  { name: 'set_departures', title: 'Send bus times', description: 'Send the next departures from the user\'s stop, for an agency Golden Hour can\'t read itself. They show in the bus panel when its agency is "My AI agent" (transit.agency "agent"). Only send times you looked up from the agency or a live source, never guesses. Each call replaces the last one, departures leave the panel as they pass, and an empty list clears it. The panel shows how old they are, so send new ones before the last has left.', inputSchema: { type: 'object', properties: { title: str('Agency or line, a few words'), stop: str('Name of the stop'), departures: { type: 'array', maxItems: 60, description: 'Up to 60, soonest first', items: { type: 'object', properties: { id: str('Stable id for this departure, e.g. its trip number'), route: str('Route number or short name, up to 12 characters'), headsign: str('Where it goes'), at: str('When it leaves, ISO with a zone: 2027-01-05T08:15:00-05:00'), scheduled: str('The timetable time, if at is a live estimate. Shows how late it is'), live: { type: 'boolean', description: 'true if at comes from live tracking' }, color: str('Route color, #rrggbb') }, required: ['at'] } } }, required: ['departures'] }, annotations: { ...WRITE, idempotentHint: true } },
];

// Everything a cloud agent needs to keep the screen; never notes, deleting, schedules, focus, sound or Spotify.
export const AGENT_TOOLS = new Set(['get_guide', 'get_dashboard', 'check_in', 'set_routine', 'put_card', 'remove_card', 'list_cards', 'save_design', 'list_designs', 'get_design', 'delete_design', 'get_events', 'show_view', 'clear_view', 'set_top_tasks', 'get_layout', 'customize', 'find_bus_stops', 'set_departures', 'list_tasks', 'add_tasks', 'update_task', 'complete_task', 'set_main_goal', 'set_metric', 'add_countdown', 'get_calendar', 'show_message']);

// ---------------------------------------------------------------- who is calling
export function displayAgent(clientName = '') {
  const s = sourceFor(clientName);
  if (/^(openai|chatgpt|claude)/i.test(clientName) || /mcp/i.test(clientName)) return { chatgpt: 'ChatGPT', claude: 'Claude', friday: 'Friday' }[s] || clientName;
  return clientName || 'Agent';
}

export function sourceFor(clientName = '') {
  const n = clientName.toLowerCase();
  if (n.includes('openai') || n.includes('chatgpt') || n.includes('codex')) return 'chatgpt';
  if (n.includes('friday')) return 'friday';
  if (n.includes('claude')) return 'claude';
  return 'ai';
}

// The agent and source for ctx, from the name a client gives.
export const caller = (clientName = '') => ({ agent: displayAgent(clientName), source: sourceFor(clientName) });

// ---------------------------------------------------------------- tool calls
// How the card looked when a dashboard last drew it as it is now.
const seenNow = (state, c) => (state.reports[c.id]?.of === c.updatedAt ? state.reports[c.id] : undefined);
// Waits for an open dashboard to say how a card came out, and puts it in words. What is said here isn't an event again.
// `since`: only a report from after that time counts, unless none comes (a card that looks as it did isn't reported again).
async function seenAs(ctx, card, since = '') {
  const latest = (s) => { const c = s.cards.find((x) => x.id === card.id); return c && seenNow(s, c); };
  const r = await ctx.wait((s) => { const x = latest(s); return x?.at >= since && x; }, since ? 2500 : 4000) || latest(ctx.state);
  if (!r) return 'No dashboard has drawn it yet (its tab may be in the background). A problem would reach you as an event.';
  const told = r.problems.length && ctx.state.events.findLast((e) => e.cardId === card.id && e.type === 'problem');
  if (told) told.delivered = true;
  return `On screen it is ${r.width} px wide and ${r.height} px tall${r.problems.length ? `, but ${designs.problemWords(r.problems)}.` : ', with no problems.'}${r.text ? ` It reads: "${r.text}"` : ''}`;
}
// The lines put_card adds: no data, the person's own spot, and how it came out if an open dashboard says so in time.
async function cameOut(ctx, card, tabs) {
  if (!['design', 'html'].includes(card.kind)) return [];
  const lines = [];
  if (card.kind === 'design' && !card.data) lines.push('It has no data yet, so it shows its empty state. Send data in the shape get_design describes.');
  if (card.place === 'panel' && ctx.state.spots[card.id]) lines.push('The person moved this panel themselves, so it stays where they put it.');
  if (card.place === 'overlay' && !ctx.state.view?.cards.includes(card.id)) lines.push('It opens when the person clicks its pill, so how it came out reaches you later, as an event if something is wrong.');
  else if (tabs && ctx.wait) lines.push(await seenAs(ctx, card));
  return lines;
}

// Runs a tool for ctx (see dashboard.mjs) and returns its answer as text. Throws with a plain message when it can't.
export async function callTool(name, args, ctx) {
  const a = args || {};
  const { state, agent = 'Agent', source = 'ai' } = ctx;
  useZone(state, ctx.timeZone);
  const text = (v) => (typeof v === 'string' ? v : JSON.stringify(v, null, 2));
  switch (name) {
    case 'get_dashboard': return text(await summary(ctx));
    case 'get_guide': return ctx.guide;
    case 'check_in': {
      // Settle first, so a view past its time is gone and its view-ended event is in this reply.
      canvas.pruneExpired(state);
      canvas.settleView(state);
      const dashboard = await summary(ctx);
      const out = { ...routine.checkIn(state, agent), dashboard, view: state.view, events: canvas.takeEvents(state, { agent }) };
      await save(ctx);
      return text(out);
    }
    case 'set_routine': {
      const { items, paused, deleted } = routine.setRoutine(state, a, agent);
      await commit(ctx);
      const kept = [paused.length ? ` Still paused by the person: ${paused.join(', ')}.` : '', deleted.length ? ` Left out because the person deleted them: ${deleted.join(', ')}.` : ''].join('');
      return `Routine saved with ${items.length} item${items.length === 1 ? '' : 's'}. You keep it now; check_in hands you what is due.${kept}`;
    }
    case 'put_card': {
      const { card, created } = canvas.putCard(state, a.card, agent);
      await commit(ctx);
      const tabs = await ctx.tabsOpen();
      const shown = tabs ? 'It is on screen now.' : 'No tab is open; the user will see it on their next new tab.';
      return [`${created ? 'Placed' : 'Updated'} card "${card.title || card.id}" (id ${card.id}, ${card.place}). ${shown}`, ...await cameOut(ctx, card, tabs)].join('\n');
    }
    case 'save_design': {
      const { design: d, created, copied, usedBy } = designs.saveDesign(state, a, agent);
      await commit(ctx);
      const done = `${created ? 'Saved' : copied ? "Saved the person's own copy of" : 'Improved'} design ${d.id} (version ${d.version}).${usedBy.length ? ` In use by ${usedBy.join(', ')}, which follow${usedBy.length > 1 ? '' : 's'} it now.` : ''}`;
      const tabs = await ctx.command({ type: 'design.try', id: d.id, version: d.version, html: d.html, sample: d.sample });
      const tried = tabs && await ctx.wait?.((s) => s.designs.find((x) => x.id === d.id && x.version === d.version)?.tried, 9000);
      return `${done}\n${tried ? designs.triedWords(tried) : tabs ? 'No dashboard has tried it yet. Put a card with it, then read get_events for anything wrong.' : 'No tab is open to try it on. Put a card with it; anything wrong reaches you as a problem event once it is on screen.'}`;
    }
    case 'list_designs': return text(designs.listDesigns(state));
    case 'get_design': { const { createdAt, ...d } = designs.mustFind(state, String(a.id ?? '')); return text(d); }
    case 'delete_design': { const ok = designs.deleteDesign(state, a.id); if (ok) await commit(ctx); return ok ? `Deleted design ${a.id}.` : `No design called ${a.id}.`; }
    case 'remove_card': { const ok = canvas.removeCard(state, a.id); if (ok) await commit(ctx); return ok ? `Removed card ${a.id}.` : `No card with id ${a.id}.`; }
    case 'show_view': {
      const was = state.view;
      const v = canvas.showView(state, a, agent);
      await commit(ctx);
      const until = new Date(v.until).toLocaleTimeString('en-US', { timeZone: state.timeZone || undefined, hour: 'numeric', minute: '2-digit' });
      const tabs = await ctx.tabsOpen();
      const said = `Showing view "${v.title || v.id}" (${v.layout}, ${v.cards.length} card${v.cards.length === 1 ? '' : 's'}) until ${until}. ${tabs ? 'It is on screen now.' : 'No tab is open; the user will see it on their next new tab.'}`;
      const looks = (x) => JSON.stringify([x?.id, x?.layout, x?.cards, x?.areas]);
      const live = tabs && ctx.wait && looks(was) !== looks(v) ? state.cards.filter((c) => v.cards.includes(c.id) && ['design', 'html'].includes(c.kind)) : [];
      const seen = await Promise.all(live.map((c) => seenAs(ctx, c, v.startedAt)));
      return [said, ...live.map((c, i) => `${c.id}: ${seen[i]}`)].join('\n');
    }
    case 'clear_view': { const ok = canvas.endView(state); if (ok) await commit(ctx); return ok ? 'The view ended. The usual dashboard is back.' : 'No view is showing.'; }
    case 'list_cards': return text(state.cards.filter((c) => !a.mine || (c.owner || c.agent).toLowerCase() === agent.toLowerCase())
      .map((c) => ({ ...c, placedByPerson: c.place === 'panel' ? state.spots[c.id] : undefined, onScreen: seenNow(state, c) })));
    case 'get_events': { const ev = canvas.takeEvents(state, { agent: a.all ? undefined : agent, peek: !!a.peek }); if (!a.peek && ev.length) await save(ctx); return ev.length ? text(ev) : 'No new events.'; }
    case 'schedule': { const s = canvas.addSchedule(state, { at: a.at, cron: a.cron, do: a.do, name: a.name }, agent); await commit(ctx); return `Scheduled ${s.name || s.do.type} (id ${s.id}). Next run ${new Date(s.nextRun).toLocaleString('en-US', { timeZone: state.timeZone || undefined })}.`; }
    case 'list_schedules': return text(state.schedules);
    case 'cancel_schedule': { const ok = canvas.cancelSchedule(state, a.id); if (ok) await commit(ctx); return ok ? 'Cancelled.' : `No schedule with id ${a.id}.`; }
    case 'list_tasks': {
      const tasks = ops.listTasks(state, a.list || 'today');
      return text(tasks.map(({ id, title, done, list: l, source: s }) => ({ id, title, done, list: l, source: s })));
    }
    case 'add_tasks': {
      const added = (a.tasks || []).map((t) => ops.addTask(state, { title: t.title, list: t.list, source }));
      await commit(ctx);
      return `Added ${added.length} task${added.length === 1 ? '' : 's'}: ${added.map((t) => `"${t.title}"`).join(', ')}.`;
    }
    case 'update_task': { const t = ops.updateTask(state, { id: a.task, title: a.title, list: a.list, done: a.done }); await commit(ctx); return `Updated "${t.title}".`; }
    case 'complete_task': { const t = ops.updateTask(state, { id: a.task, done: true }); await commit(ctx); return `Marked "${t.title}" done.`; }
    case 'delete_task': { const t = ops.deleteTask(state, { id: a.task }); await commit(ctx); return `Deleted "${t.title}".`; }
    case 'clear_completed': { const n = ops.clearCompleted(state); await commit(ctx); return `Cleared ${n} completed task${n === 1 ? '' : 's'}.`; }
    case 'set_main_goal': { ops.setGoal(state, { text: a.text }); await commit(ctx); return `Today's main goal is now "${a.text}".`; }
    case 'complete_main_goal': { const g = ops.goalDone(state, { done: a.done ?? true }); await commit(ctx); return g.done ? `Main goal "${g.text}" marked done.` : `Main goal "${g.text}" marked not done.`; }
    case 'set_top_tasks': {
      const items = ops.setTop(state, { tasks: a.tasks, source });
      await commit(ctx);
      const done = items.filter((t) => t.done);
      return `Top three set: ${items.map((t) => `"${t.title}"`).join(', ')}.${done.length ? ` Already checked off, so send replacements: ${done.map((t) => `"${t.title}"`).join(', ')}.` : ''}`;
    }
    case 'get_calendar': {
      const events = await ctx.calendar(a.days || 7);
      if (!events) return 'No calendar is connected. Add an iCal link in the dashboard: Settings > Calendar.';
      return text(events.filter((e) => e.end > Date.now()).map((e) => ({ title: e.title, start: new Date(e.start).toISOString(), end: new Date(e.end).toISOString(), allDay: e.allDay, location: e.location || undefined, link: e.link || undefined, calendar: e.calendar })));
    }
    case 'start_focus': return sendCommand(ctx, { type: 'focus.start', minutes: a.minutes, intent: a.intent, sound: a.sound });
    case 'stop_focus': return sendCommand(ctx, { type: 'focus.stop' });
    case 'play_sound': return sendCommand(ctx, { type: 'sound.play', scene: a.scene });
    case 'stop_sound': return sendCommand(ctx, { type: 'sound.stop' });
    case 'play_spotify': return sendCommand(ctx, { type: 'spotify.play', query: a.query });
    case 'stop_spotify': return sendCommand(ctx, { type: 'spotify.stop' });
    case 'set_metric': {
      const metrics = state.widgets.metrics;
      const m = metrics.find((x) => x.label.toLowerCase() === String(a.label).toLowerCase());
      if (m) Object.assign(m, { value: String(a.value), unit: a.unit ?? m.unit, updatedAt: Date.now() });
      else metrics.push({ id: uid(), label: String(a.label), value: String(a.value), unit: a.unit || '', updatedAt: Date.now() });
      await commit(ctx);
      return `${a.label} is now ${a.value}${a.unit || ''}.`;
    }
    case 'add_countdown': {
      if (Number.isNaN(new Date(a.date).getTime())) throw new Error('date is not a valid date');
      state.widgets.countdowns.push({ id: uid(), title: String(a.title), date: a.date });
      await commit(ctx);
      return `Counting down to ${a.title}.`;
    }
    case 'add_note': { state.notes.push({ id: uid(), text: String(a.text), updatedAt: Date.now(), source }); await commit(ctx); return 'Note saved.'; }
    case 'list_notes': return text(state.notes.map(({ text: t, updatedAt }) => ({ text: t, updated: new Date(updatedAt).toISOString() })));
    case 'next_photo': return sendCommand(ctx, { type: 'photo.next' });
    case 'show_message': return sendCommand(ctx, { type: 'notify', text: String(a.text || '').slice(0, 160), source });
    case 'show_today_board': return sendCommand(ctx, { type: 'board', open: a.open ?? true });
    case 'get_layout': {
      const seen = (await ctx.presence())?.layout;
      return text({
        canChange: Object.fromEntries(Object.entries(LAYOUT).map(([k, spec]) => [k, `${spec.about} (${describe(spec)})`])),
        now: seen ? seen.values : null,
        nowReportedAt: seen ? new Date(seen.at).toISOString() : 'No dashboard has reported yet. Open a new tab with the bridge connected.',
      });
    }
    case 'customize': {
      const { ok, errors } = checkChanges(a.changes);
      if (!Object.keys(ok).length) throw new Error(errors.join('; ') || 'Nothing to change');
      const at = Math.max(Date.now(), (state.layout.at(-1)?.at || 0) + 1);
      const layout = { at, changes: ok, source: agent };
      state.layout = [...state.layout, layout].slice(-50);
      await ctx.commit({ layout });
      const tabs = await ctx.tabsOpen();
      const done = `Changed ${Object.keys(ok).join(', ')}${tabs ? ` on ${tabs} open dashboard${tabs > 1 ? 's' : ''}` : '. No dashboard is open, so it applies the next time one opens'}.`;
      return errors.length ? `${done} Skipped: ${errors.join('; ')}.` : done;
    }
    case 'find_bus_stops': {
      if (!ctx.stops) return "Stops can't be searched from here. Ask the user to pick theirs in Settings > Bus.";
      // The agency asked for, else what the last dashboard reported, else what an agent set before one did.
      const seen = (await ctx.presence())?.layout?.values;
      const chosen = seen ? seen['transit.agency'] : state.layout.findLast((e) => e.changes['transit.agency'])?.changes['transit.agency'];
      const found = await ctx.stops({ agency: a.agency || chosen || undefined, query: String(a.query || '') });
      return typeof found === 'string' ? found : text(found);
    }
    case 'set_departures': {
      const errors = ops.setDepartures(state, a, agent);
      await commit(ctx);
      const n = state.transit.departures.length;
      if (!n) return 'Cleared the departures you sent.';
      const seen = (await ctx.presence())?.layout?.values;
      const shown = seen?.['show.transit'] && seen['transit.agency'] === 'agent';
      return `Saved ${n} departure${n === 1 ? '' : 's'}.${shown ? '' : ' The bus panel may not be showing them: it needs show.transit true and transit.agency "agent" (customize), or the user can turn on Bus times and pick "My AI agent" in Settings > Bus.'}${errors.length ? ` Skipped: ${errors.join('; ')}.` : ''}`;
    }
    default: throw new Error(`Unknown tool ${name}`);
  }
}
