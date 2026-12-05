// The dashboard sync protocol: one JSON message from a tab in, a descriptor out.
// handleSyncMessage changes `state` in place and says what the caller should do:
//   changed         save the state
//   reply           messages to send back to this tab, in order
//   broadcastState  also send the state to the other tabs
//   timeZone        the tab's time zone, when the message carried one
//   presence        what the tab is showing (presence messages)
//   calendar        the tab's calendar snapshot (calendar messages), stored apart from state
import { SYNCED_KEYS, applyClientOp, publicState } from '../../core/dashboard.mjs';
import { safeZone } from '../../core/time.mjs';
import { mergeFirstSignIn } from './merge.mjs';

const MAX_CALENDAR_EVENTS = 200;
const IMPORT_KEYS = SYNCED_KEYS.filter((k) => k !== 'cards' && k !== 'schedules');

const stateMessage = (state) => ({ t: 'state', state: publicState(state) });
const isObject = (v) => v != null && typeof v === 'object' && !Array.isArray(v);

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
  if (!isObject(msg)) return { ...out, reply: [{ t: 'error', message: 'Unknown message' }] };
  if (msg.timeZone) out.timeZone = safeZone(msg.timeZone);
  const timeZone = out.timeZone || ctx.timeZone;

  switch (msg.t) {
    case 'hello': {
      if (msg.mode === 'merge' && isObject(msg.data)) {
        Object.assign(state, mergeFirstSignIn(state, msg.data));
        Object.assign(out, touched(state));
      }
      // replay and replace change nothing here: the tab sends its queue or takes the cloud copy.
      out.reply.push(stateMessage(state));
      return out;
    }
    case 'ops': {
      const { opIds, changed } = applyOps(state, msg.ops, timeZone);
      if (changed) Object.assign(out, touched(state));
      out.reply.push({ t: 'ack', opIds }, stateMessage(state));
      return out;
    }
    case 'import': {
      if (!isObject(msg.data)) return { ...out, reply: [{ t: 'error', message: 'Nothing to import' }] };
      for (const k of IMPORT_KEYS) if (msg.data[k] !== undefined) state[k] = msg.data[k];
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
      const events = Array.isArray(msg.events) ? msg.events.filter(isObject).slice(0, MAX_CALENDAR_EVENTS) : [];
      out.calendar = { at: Number.isFinite(msg.at) ? msg.at : Date.now(), events };
      return out;
    }
    default:
      return { changed: false, reply: [{ t: 'error', message: 'Unknown message' }], broadcastState: false };
  }
}
