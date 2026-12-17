// The person's wishes and the routine their agent keeps: what's due, check-ins and who keeps it.
// Pure logic over the shared `state` object; server.mjs wires it to storage, SSE and the tools.

import { nextCron, wallTime } from './canvas.mjs';

const MAX_WISHES = 2000;
const MAX_ITEMS = 20;
const MAX_WHAT = 200;
const HOUR = 3_600_000;
const LATE_AFTER = HOUR;
const STALE_AFTER = 2 * HOUR;
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

// paused and deleted are the person's choices; wishesSeen is the wishes version the keeper last read.
export function ensure(state) {
  state.wishes ||= { text: '', updatedAt: 0 };
  state.routine = { owner: '', items: [], lastCheckIn: 0, staleSince: 0, paused: [], deleted: [], wishesSeen: 0, ...state.routine };
}

export const publicRoutine = ({ routine: r }) => ({ owner: r.owner, items: r.items, lastCheckIn: r.lastCheckIn, staleSince: r.staleSince });

const same = (a, b) => !!a && !!b && a.toLowerCase() === b.toLowerCase();

export function setWishes(state, text, now = Date.now()) {
  const t = String(text ?? '').trim().slice(0, MAX_WISHES);
  if (t === state.wishes.text) return false;
  state.wishes = { text: t, updatedAt: now };
  state.routine.deleted = [];   // new wishes: the agent may bring back what the person deleted
  prunePaused(state.routine);
  return true;
}

// Replaces the whole routine; the caller keeps it from now on. The person's pauses and deletions win.
export function setRoutine(state, { items } = {}, agent, now = Date.now()) {
  if (!Array.isArray(items)) throw new Error('items must be an array of { id, when, what, enabled? }');
  if (items.length > MAX_ITEMS) throw new Error(`A routine has at most ${MAX_ITEMS} items`);
  const ids = new Set();
  const list = items.map((it, i) => {
    if (!it || typeof it !== 'object') throw new Error(`Item ${i + 1} must be an object { id, when, what, enabled? }`);
    const id = String(it.id ?? '').trim();
    if (!id || id.length > 60) throw new Error(`Item ${i + 1} needs an id of up to 60 characters`);
    if (ids.has(id)) throw new Error(`Item ids must be unique; "${id}" is used twice`);
    ids.add(id);
    const what = String(it.what ?? '').trim();
    if (!what || what.length > MAX_WHAT) throw new Error(`Item "${id}" needs what: up to ${MAX_WHAT} characters`);
    const when = String(it.when ?? '').trim();
    try { nextCron(when, new Date(now), state.timeZone); } catch (e) { throw new Error(`Item "${id}" when: ${e.message}`); }
    return { id, when, what, enabled: it.enabled !== false };
  });
  const r = state.routine;
  const deleted = list.filter((x) => r.deleted.includes(x.id)).map((x) => x.id);
  r.items = list.filter((x) => !deleted.includes(x.id)).map((x) => {
    const was = r.items.find((y) => y.id === x.id);
    const item = { ...x, enabled: x.enabled && !r.paused.includes(x.id), createdAt: was?.createdAt ?? now, handedAt: was?.handedAt ?? 0 };
    // Runs missed while paused don't come due, and a new time counts from now, not from the old one's last run.
    if (was && ((!was.enabled && item.enabled) || was.when !== item.when)) item.handedAt = now;
    return item;
  });
  prunePaused(r);
  r.owner = String(agent || 'Agent').slice(0, 40);
  updateStale(state, now);
  return { items: r.items, paused: r.items.filter((x) => r.paused.includes(x.id)).map((x) => x.id), deleted };
}

// Pauses are kept only for items the routine still has.
const prunePaused = (r) => { r.paused = r.paused.filter((id) => r.items.some((x) => x.id === id)); };

// From the dashboard: the person pauses, resumes or deletes an item.
export function pauseItem(state, id, enabled, now = Date.now()) {
  const r = state.routine;
  const it = r.items.find((x) => x.id === id);
  if (!it) return false;
  if (!it.enabled && enabled) it.handedAt = now;
  it.enabled = !!enabled;
  r.paused = r.paused.filter((x) => x !== id).concat(enabled ? [] : [id]);
  return true;
}
export function deleteItem(state, id) {
  const r = state.routine;
  if (!r.items.some((x) => x.id === id)) return false;
  r.items = r.items.filter((x) => x.id !== id);
  if (!r.deleted.includes(id)) r.deleted.push(id);
  return true;
}

// Enabled items whose next time after they were made or last handed out has come: one entry each, however many runs were missed.
export function dueItems(state, now = Date.now()) {
  const out = [];
  for (const it of state.routine.items) {
    if (!it.enabled) continue;
    let at;
    try { at = nextCron(it.when, new Date(Math.max(it.createdAt, it.handedAt)), state.timeZone).getTime(); } catch { continue; }
    if (at <= now) out.push({ item: it, at });
  }
  return out;
}

// When something has been due for over 2 hours with no check-in: the time the oldest came due, else 0.
export function staleSince(state, now = Date.now()) {
  const oldest = Math.min(...dueItems(state, now).map((d) => d.at));
  return oldest !== Infinity && now - oldest > STALE_AFTER && state.routine.lastCheckIn < oldest ? oldest : 0;
}
export function updateStale(state, now = Date.now()) {
  const s = staleSince(state, now);
  if (s === state.routine.staleSince) return false;
  state.routine.staleSince = s;
  return true;
}

// The routine half of check_in. Only the keeper gets due items, and they are marked handed out.
export function checkIn(state, agent, now = Date.now()) {
  const r = state.routine;
  const owner = same(r.owner, agent);
  const reader = owner || !r.owner;   // whoever keeps the routine, or anyone while nobody does
  const changed = reader && state.wishes.updatedAt > r.wishesSeen;
  if (reader) r.wishesSeen = state.wishes.updatedAt;
  const due = owner ? dueItems(state, now) : [];
  for (const d of due) d.item.handedAt = now;
  if (owner) { r.lastCheckIn = now; updateStale(state, now); }
  const wall = new Date(wallTime(now, state.timeZone));
  const note = r.owner && !owner ? `${r.owner} keeps this routine, so its due items go to ${r.owner}.`
    : !r.items.length ? 'There is no routine yet. Write one from the wishes with set_routine.' : '';
  return {
    now: { iso: new Date(now).toISOString(), local: wall.toISOString().slice(0, 16).replace('T', ' '), weekday: WEEKDAYS[wall.getUTCDay()], timeZone: state.timeZone || Intl.DateTimeFormat().resolvedOptions().timeZone },
    wishes: { text: state.wishes.text, updatedAt: state.wishes.updatedAt, changed },
    routine: r.items.map(({ id, when, what, enabled }) => ({ id, when, what, enabled })),
    owner: r.owner,
    due: due.map(({ item, at }) => ({ id: item.id, when: item.when, what: item.what, dueAt: new Date(at).toISOString(), late: now - at > LATE_AFTER })),
    ...(note ? { note } : {}),
  };
}
