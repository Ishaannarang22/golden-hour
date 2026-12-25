// The one file that touches core/, where a dashboard's logic lives (tasks, cards, views, routine, tools).
// This server adds people, storage and permissions around it, and never repeats what core does.
import fs from 'node:fs';
import * as canvas from '../../core/canvas.mjs';
import { applyClientOp, commit, createState, ensure, ops, publicState, runDue as runDueNow } from '../../core/dashboard.mjs';
import { handleMcp } from '../../core/mcp.mjs';
import { agentPrompt } from '../../core/prompt.mjs';
import { pauseItem, setRoutine } from '../../core/routine.mjs';
import { isTimeZone, localDate, nextCron } from '../../core/time.mjs';
import { TOOLS, callTool, sourceFor } from '../../core/tools.mjs';
import { allows, refusal } from './permissions.mjs';
import { WIDGETS, cleanImport, cleanOp } from './shapes.mjs';
import { HttpError, isObject, text } from './util.mjs';

export { callTool, createState, ensure, isTimeZone, localDate, sourceFor };

// Each path is written out in full, so Vercel sees which files outside this folder the function needs.
const kit = fs.readFileSync(new URL('../../extension/css/kit.css', import.meta.url), 'utf8');
const { version } = JSON.parse(fs.readFileSync(new URL('../../extension/manifest.json', import.meta.url), 'utf8'));
// The bridge's guide, with the two parts that are about the bridge said for this server.
const guide = fs.readFileSync(new URL('../../bridge/AGENT_GUIDE.md', import.meta.url), 'utf8')
  .replace(/## With the agent key\n[\s\S]*?(?=\n## )/, `## With an agent key

An agent with a key calls \`POST <address>/v1/tools/<name>\` with \`Authorization: Bearer <key>\` and the tool's input as the JSON body. \`GET <address>/v1/tools\` lists the tools your key may call: the person chose how much you may do. If a tool is refused because of that, don't try it again. Keep the key private: never put it on the screen or send it anywhere else.
`)
  .replace('Schedules run wherever the bridge runs, while it is running.', 'Schedules run the next time a dashboard is open or an agent calls after they are due.');
export const context = { guide, kit, version };

export const findTool = (name) => TOOLS.find((t) => t.name === name) || null;
export const toolsFor = (level) => TOOLS.filter((t) => allows(level, t));

// The layout an agent asked for goes along with the rest, as entries { at, changes, source }.
export const forTabs = (state) => ({ state: publicState(state), layout: state.layout });

// Core throws when a schedule's cron has no next time within a year, such as 29 February just after one. Here that would
// fail every request for that person, so such a schedule runs its last time and ends, as one with a date does.
function endCronsWithoutNext(state, which = () => true) {
  for (const s of state.schedules) {
    if (!s.cron || !which(s)) continue;
    try { nextCron(s.cron, new Date(), state.timeZone); } catch { delete s.cron; }
  }
}
export async function runDue(ctx) {
  endCronsWithoutNext(ctx.state, (s) => Date.parse(s.nextRun) <= Date.now());
  return runDueNow(ctx);
}
export function setTimeZone(state, timeZone) {
  endCronsWithoutNext(state);
  return canvas.setTimeZone(state, timeZone);
}

// When this dashboard next needs attention: a schedule, an expiring card, the end of a view, or a routine that is overdue.
const OVERDUE = 2 * 3_600_000 + 1000;   // see STALE_AFTER in core/routine.mjs
export function nextDue(state) {
  const now = Date.now();
  const times = [
    ...state.schedules.map((s) => Date.parse(s.nextRun)),
    ...state.cards.map((c) => Date.parse(c.expiresAt)),
    state.view ? Date.parse(state.view.until) : NaN,
    ...state.routine.items.filter((it) => it.enabled).map((it) => {
      try { return nextCron(it.when, new Date(Math.max(it.createdAt, it.handedAt)), state.timeZone).getTime() + OVERDUE; } catch { return NaN; }
    }).filter((t) => t > now),   // once it is marked overdue, only a check-in changes that
  ].filter(Number.isFinite);
  return times.length ? new Date(Math.min(...times)) : null;
}

// ---------------------------------------------------------------- what a dashboard sends
export const applyOp = (state, op) => applyClientOp(state, cleanOp(op));
export const commitOps = (ctx) => commit(ctx);

// ---------------------------------------------------------------- bringing data from a browser
const byId = (mine, theirs = [], newer = () => false) => {
  const out = new Map(mine.map((x) => [x.id, x]));
  for (const x of theirs) if (!out.has(x.id) || newer(x, out.get(x.id))) out.set(x.id, x);
  return [...out.values()];
};
// The same tile from two browsers has two ids, so tiles are the same when everything else is.
const tileKey = (w) => JSON.stringify(Object.entries(w).filter(([k]) => k !== 'id' && k !== 'updatedAt').sort());
const tiles = (mine, theirs = []) => { const seen = new Set(mine.map(tileKey)); return [...mine, ...theirs.filter((w) => !seen.has(tileKey(w)) && seen.add(tileKey(w)))]; };
const larger = (mine, theirs = {}) => { const out = { ...mine }; for (const [d, n] of Object.entries(theirs)) out[d] = Math.max(Number(out[d]) || 0, n); return out; };

// merge: a browser signing in with data of its own; nothing on either side is lost, and doing it twice changes nothing.
// replace: a backup being restored; each kind of data it holds takes the place of what is here.
export function importData(state, mode, data) {
  if (!isObject(data)) throw new HttpError(400, 'data must be an object');
  const { wishes, checks, widgets, agents, ...d } = cleanImport(data);
  if (mode === 'replace') {
    Object.assign(state, d, { widgets: { ...state.widgets, ...widgets } });
  } else if (mode === 'merge') {
    Object.assign(state, {
      tasks: byId(state.tasks, d.tasks),
      notes: byId(state.notes, d.notes, (a, b) => (Number(a.updatedAt) || 0) > (Number(b.updatedAt) || 0)),
      goal: d.goal && d.goal.date > (state.goal.date || '') ? d.goal : state.goal,
      focusLog: larger(state.focusLog, d.focusLog),
      focusSessions: larger(state.focusSessions, d.focusSessions),
      widgets: Object.fromEntries(Object.keys(WIDGETS).map((k) => [k, tiles(state.widgets[k] || [], widgets[k])])),
    });
  } else throw new HttpError(400, 'mode must be merge or replace');
  for (const t of checks) ops.topDone(state, { id: t.id, done: t.done });
  if (wishes !== undefined && (mode === 'replace' || !state.wishes.text)) applyClientOp(state, { type: 'wishes.set', text: wishes });
  if (mode === 'merge') bringAgentWork(state, agents);
}

// The cards, schedules, routine, top three and bus times from someone's own server. What this account already has stays as it is,
// and one that core won't take is left out.
const CARD_KEYS = Object.keys(TOOLS.find((t) => t.name === 'put_card').inputSchema.properties.card.properties);
function bringAgentWork(state, { top, source, cards, schedules, routine, owner, transit }) {
  const each = (list, add) => { for (const x of list) try { add(x); } catch { /* not one we can keep */ } };
  if (!state.top.items.length && top.length) {
    ops.setTop(state, { tasks: top, source });
    top.forEach((t, i) => { if (t.done) ops.topDone(state, { id: state.top.items[i].id }); });
  }
  if (!state.transit.departures.length) each(transit ? [transit] : [], (t) => ops.setDepartures(state, t, t.source));
  each(cards.filter((c) => !state.cards.some((x) => x.id === c.id)), (c) => canvas.putCard(state, Object.fromEntries(Object.entries(c).filter(([k]) => CARD_KEYS.includes(k))), text(c.owner || c.agent, 40)));
  each(schedules.filter((s) => !state.schedules.some((x) => x.id === s.id)), (s) => { canvas.addSchedule(state, s, text(s.agent, 40)).id = s.id; });
  if (state.routine.items.length || !routine.length) return;
  const items = [];
  each(routine, (it) => { nextCron(it.when, new Date(), state.timeZone); items.push(it); });
  each([items], (all) => setRoutine(state, { items: all }, text(owner, 40)));
  for (const it of items) if (it.enabled === false) pauseItem(state, it.id, false);
}

// ---------------------------------------------------------------- agents
export const promptWithKey = ({ origin, key, level }) => agentPrompt({ form: 'commands', base: origin, path: '/v1/tools/', agentKey: key, tools: toolsFor(level).map((t) => t.name) });
export const promptForTools = () => agentPrompt({ form: 'tools' });

// Answers MCP messages. Tools are listed and called here, by this agent's level; everything else is core's.
// call(name, args) runs a tool this agent may use and gives back its text.
export async function answerMcp(body, { level, call }) {
  const one = async (msg) => {
    if (!isObject(msg)) return { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Not a JSON-RPC message' } };
    const { id, method, params } = msg;
    if (method === 'tools/list') return { jsonrpc: '2.0', id, result: { tools: toolsFor(level) } };
    if (method !== 'tools/call') return isObject(params ?? {}) ? handleMcp(msg, {}, context) : { jsonrpc: '2.0', id, error: { code: -32602, message: 'params must be an object' } };
    const say = (words, isError) => ({ jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: words }], ...(isError ? { isError } : {}) } });
    try { return say(await call(String(params?.name ?? ''), params?.arguments)); } catch (e) {
      if (e instanceof HttpError && e.status >= 500) throw e;
      if (e?.code && !(e instanceof HttpError)) throw e;   // the database, not the agent
      return say(e.message, true);
    }
  };
  if (!Array.isArray(body)) return one(body);
  const out = [];
  for (const msg of body) { const answer = await one(msg); if (answer) out.push(answer); }
  return out.length ? out : null;
}

// The tool, if this agent may call it with these arguments.
export function allowedTool(name, args, { level, origin }) {
  const tool = findTool(name);
  if (!tool) throw new HttpError(404, `There is no tool called ${text(name, 60) || '(nothing)'}. Tools you can call: ${toolsFor(level).map((t) => t.name).join(', ')}.`);
  const no = refusal(level, tool, args, origin);
  if (no) throw new HttpError(403, no, 'level');
  return tool;
}
