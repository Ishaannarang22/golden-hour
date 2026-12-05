// The dashboard sync protocol: one JSON message from a tab in, a descriptor out.
// handleSyncMessage changes `state` in place and says what the caller should do:
//   changed         save the state
//   reply           messages to send back to this tab, in order
//   broadcastState  also send the state to the other tabs
//   timeZone        the tab's time zone, when the message carried one
//   presence        what the tab is showing (presence messages)
//   calendar        the tab's calendar snapshot (calendar messages), stored apart from state
// ctx.empty says the cloud has no saved dashboard yet (a new account, or one deleted elsewhere). The
// state sent on connect and the reply to a replay or replace hello then carry empty: true, so a tab
// about to replay merges its local data instead of taking the empty copy.
// Errors are {t:'error', code, message, re}: `re` is the type of the message being answered, and
// `code` is one of rate_limited, over_cap, save_failed, bad_message and nothing_to_import (the
// first three come from user-dash.mjs). Tabs act on the code, never on the message text.
import { applyClientOp, publicState } from '../../core/dashboard.mjs';
import { safeZone } from '../../core/time.mjs';
import { applyTopChecks, cleanSynced, mergeFirstSignIn, topChecks } from './merge.mjs';

const MAX_CALENDAR_EVENTS = 200;

export const stateMessage = (state, { empty = false } = {}) => ({ t: 'state', state: publicState(state), ...(empty ? { empty: true } : {}) });
export const syncError = (code, message, re) => ({ t: 'error', code, message, ...(re ? { re } : {}) });
// The type of a tab's message, for `re`: a short string or nothing.
export const messageType = (msg) => (typeof msg?.t === 'string' ? msg.t.slice(0, 20) : undefined);
export const isObject = (v) => v != null && typeof v === 'object' && !Array.isArray(v);
const text = (v, max) => (v == null ? '' : String(v).slice(0, max));
const time = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' && v ? v.slice(0, 40) : null);

// Keep only the fields the server may hold, so nothing else a tab sends (an ICS link, say) is stored.
function calendarEvent(e) {
  const start = time(e.start);
  const end = time(e.end);
  if (start == null || end == null) return null;
  return {
    title: text(e.title, 300),
    start,
    end,
    allDay: !!e.allDay,
    location: text(e.location, 300),
    link: text(e.link, 2000),
    calendar: text(e.calendar, 300),
  };
}

function touched(state) {
  state.updatedAt = Date.now();
  return { changed: true, broadcastState: true };
}

function applyOps(state, list, timeZone) {
  const opIds = [];
  let changed = false;
  for (const op of Array.isArray(list) ? list : []) {
    if (!isObject(op)) continue;
    if (op.opId) opIds.push(op.opId);
    try {
      if (applyClientOp(state, op, { timeZone })) changed = true;
    } catch {
      // Unknown or malformed op: skip it, but ack it so the tab drops it from its queue.
    }
  }
  return { opIds, changed };
}

export function handleSyncMessage(state, msg, ctx) {
  const out = { changed: false, reply: [], broadcastState: false };
  if (!isObject(msg)) return { ...out, reply: [syncError('bad_message', 'Unknown message')] };
  if (msg.timeZone) out.timeZone = safeZone(msg.timeZone);
  const timeZone = out.timeZone || ctx.timeZone;

  switch (msg.t) {
    case 'hello': {
      if (msg.mode === 'merge' && isObject(msg.data)) {
        Object.assign(state, mergeFirstSignIn(state, msg.data));
        Object.assign(out, touched(state));
        out.reply.push(stateMessage(state));
        return out;
      }
      // replay and replace change nothing here: the tab sends its queue or takes the cloud copy.
      out.reply.push(stateMessage(state, { empty: !!ctx.empty }));
      return out;
    }
    case 'ops': {
      const { opIds, changed } = applyOps(state, msg.ops, timeZone);
      if (changed) Object.assign(out, touched(state));
      out.reply.push({ t: 'ack', opIds }, stateMessage(state));
      return out;
    }
    case 'import': {
      // Replaces the synced keys except cards and schedules. A key with a bad shape keeps its value.
      // The top three keeps the server list: only the tab's checks are applied.
      const { widgets, ...rest } = cleanSynced(msg.data);
      const checked = applyTopChecks(state, topChecks(msg.data));
      if (!widgets && !Object.keys(rest).length && !checked) return { ...out, reply: [syncError('nothing_to_import', 'Nothing to import', 'import')] };
      Object.assign(state, rest);
      if (widgets) state.widgets = { ...state.widgets, ...widgets };
      Object.assign(out, touched(state));
      out.reply.push(stateMessage(state));
      return out;
    }
    case 'presence': {
      const { focusMode, timer, sound, photo } = msg;
      out.presence = { focusMode, timer, sound, photo, at: Date.now() };
      return out;
    }
    case 'calendar': {
      const events = (Array.isArray(msg.events) ? msg.events : [])
        .filter(isObject).map(calendarEvent).filter(Boolean).slice(0, MAX_CALENDAR_EVENTS);
      out.calendar = { at: Number.isFinite(msg.at) ? msg.at : Date.now(), events };
      return out;
    }
    default:
      return { changed: false, reply: [syncError('bad_message', 'Unknown message', messageType(msg))], broadcastState: false };
  }
}
