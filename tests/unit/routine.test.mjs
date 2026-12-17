// Wishes, routine and check-in, with explicit instants and zones so these pass on any machine and any day.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as canvas from '../../bridge/canvas.mjs';
import { ensure, setWishes, setRoutine, pauseItem, deleteItem, checkIn, staleSince, updateStale, publicRoutine } from '../../bridge/routine.mjs';

const T = (iso) => Date.parse(iso);
const MIN = 60_000;
// Tuesday 1 December 2026, 7:00 in Los Angeles.
const t0 = T('2026-12-01T15:00:00Z');
const ITEMS = [
  { id: 'morning', when: '30 7 * * 1-5', what: 'Morning update' },
  { id: 'wrap', when: '0 18 * * 1-5', what: 'Evening wrap-up' },
];
function fresh(tz = 'America/Los_Angeles') {
  const s = {};
  canvas.ensure(s);
  ensure(s);
  s.timeZone = tz;
  return s;
}
const dueIds = (r) => r.due.map((d) => d.id);

test('check-in: the time in the person zone, due at the right time and only once', () => {
  const s = fresh();
  setRoutine(s, { items: ITEMS }, 'Dot', t0);
  let r = checkIn(s, 'Dot', t0 + 20 * MIN);
  assert.deepEqual(r.now, { iso: '2026-12-01T15:20:00.000Z', local: '2026-12-01 07:20', weekday: 'Tuesday', timeZone: 'America/Los_Angeles' });
  assert.deepEqual(r.due, []);
  assert.equal(r.owner, 'Dot');
  assert.deepEqual(r.routine, ITEMS.map((x) => ({ ...x, enabled: true })));
  r = checkIn(s, 'Dot', t0 + 31 * MIN);
  assert.deepEqual(r.due, [{ id: 'morning', when: '30 7 * * 1-5', what: 'Morning update', dueAt: '2026-12-01T15:30:00.000Z', late: false }]);
  assert.equal(s.routine.items[0].handedAt, t0 + 31 * MIN, 'handing out stamps it');
  assert.equal(s.routine.lastCheckIn, t0 + 31 * MIN);
  assert.deepEqual(checkIn(s, 'Dot', t0 + 45 * MIN).due, [], 'not twice');
  assert.equal(r.note, undefined);
});

test('check-in: missed runs come back once each, marked late after an hour', () => {
  const s = fresh();
  setRoutine(s, { items: ITEMS }, 'Dot', t0);
  // Nobody checked in for two and a half days: Wednesday 7:30, 18:00, Thursday 7:30 ... all missed.
  const r = checkIn(s, 'Dot', T('2026-12-04T03:00:00Z'));
  assert.deepEqual(r.due.map(({ id, dueAt, late }) => ({ id, dueAt, late })), [
    { id: 'morning', dueAt: '2026-12-01T15:30:00.000Z', late: true },
    { id: 'wrap', dueAt: '2026-12-02T02:00:00.000Z', late: true }]);
  assert.deepEqual(checkIn(s, 'Dot', T('2026-12-04T03:05:00Z')).due, []);
  // 40 minutes late is not late yet.
  assert.deepEqual(checkIn(s, 'Dot', T('2026-12-04T16:10:00Z')).due.map((d) => [d.id, d.late]), [['morning', false]]);
});

test('routine: times follow the saved zone', () => {
  const s = fresh('Asia/Kolkata');
  setRoutine(s, { items: [{ id: 'm', when: '0 9 * * *', what: 'Plan the day' }] }, 'Dot', T('2026-12-01T00:00:00Z'));
  assert.deepEqual(dueIds(checkIn(s, 'Dot', T('2026-12-01T03:29:00Z'))), []);
  const r = checkIn(s, 'Dot', T('2026-12-01T03:31:00Z'));
  assert.deepEqual([dueIds(r), r.due[0].dueAt, r.now.local], [['m'], '2026-12-01T03:30:00.000Z', '2026-12-01 09:01']);
});

test('routine: paused and deleted items survive the agent resending them, until the wishes change', () => {
  const s = fresh();
  setRoutine(s, { items: ITEMS }, 'Dot', t0);
  assert.ok(pauseItem(s, 'morning', false));
  assert.ok(deleteItem(s, 'wrap'));
  assert.equal(deleteItem(s, 'wrap'), false);
  assert.equal(pauseItem(s, 'nope', false), false);
  const out = setRoutine(s, { items: ITEMS }, 'Dot', t0 + MIN);
  assert.deepEqual(out.paused, ['morning']);
  assert.deepEqual(out.deleted, ['wrap']);
  assert.deepEqual(s.routine.items.map((x) => [x.id, x.enabled]), [['morning', false]]);
  assert.deepEqual(checkIn(s, 'Dot', t0 + 40 * MIN).due, [], 'a paused item is not due');
  // The person writes new wishes: the agent may bring deleted items back, paused ones stay paused.
  assert.ok(setWishes(s, 'Mornings and a wrap-up please', t0 + 50 * MIN));
  setRoutine(s, { items: ITEMS }, 'Dot', t0 + 55 * MIN);
  assert.deepEqual(s.routine.items.map((x) => [x.id, x.enabled]), [['morning', false], ['wrap', true]]);
  // Resuming does not bring back the runs missed while paused.
  assert.ok(pauseItem(s, 'morning', true, t0 + 56 * MIN));
  assert.equal(s.routine.items[0].handedAt, t0 + 56 * MIN);
  assert.deepEqual(checkIn(s, 'Dot', t0 + 60 * MIN).due, []);
  setRoutine(s, { items: ITEMS }, 'Dot', t0 + 61 * MIN);
  assert.equal(s.routine.items[0].enabled, true, 'a resumed item is no longer held paused');
});

test('routine: unchanged items keep their times; a second agent takes over', () => {
  const s = fresh();
  setRoutine(s, { items: ITEMS }, 'Dot', t0);
  checkIn(s, 'Dot', t0 + 31 * MIN);
  setRoutine(s, { items: [{ ...ITEMS[0], what: 'Morning update, shorter' }, { id: 'noon', when: '0 12 * * *', what: 'Midday check' }] }, 'Dot', t0 + 32 * MIN);
  assert.deepEqual(s.routine.items.map((x) => [x.id, x.createdAt, x.handedAt]), [['morning', t0, t0 + 31 * MIN], ['noon', t0 + 32 * MIN, 0]]);
  setRoutine(s, { items: ITEMS }, 'ChatGPT', t0 + 33 * MIN);
  assert.equal(s.routine.owner, 'ChatGPT');
  const other = checkIn(s, 'Dot', T('2026-12-02T15:31:00Z'));
  assert.deepEqual(other.due, []);
  assert.equal(other.owner, 'ChatGPT');
  assert.match(other.note, /ChatGPT keeps this routine/);
  assert.equal(s.routine.items[0].handedAt, t0 + 31 * MIN, 'nothing was handed out to the other agent');
  const lastBefore = s.routine.lastCheckIn;
  assert.equal(lastBefore, t0 + 31 * MIN, "another agent's check-in does not count");
  assert.deepEqual(dueIds(checkIn(s, 'chatgpt', T('2026-12-02T15:32:00Z'))), ['morning', 'wrap'], 'owners compare case-insensitively');
});

test('wishes: changed shows once to whoever keeps the routine', () => {
  const s = fresh();
  assert.deepEqual(s.wishes, { text: '', updatedAt: 0 });
  let r = checkIn(s, 'Dot', t0);
  assert.equal(r.wishes.changed, false, 'no wishes yet');
  assert.match(r.note, /no routine yet/);
  assert.ok(setWishes(s, '  A morning update when I start  ', t0 + MIN));
  assert.equal(setWishes(s, 'A morning update when I start', t0 + 2 * MIN), false, 'same text is no change');
  assert.deepEqual(s.wishes, { text: 'A morning update when I start', updatedAt: t0 + MIN });
  r = checkIn(s, 'Dot', t0 + 3 * MIN);
  assert.deepEqual(r.wishes, { text: 'A morning update when I start', updatedAt: t0 + MIN, changed: true });
  assert.equal(checkIn(s, 'Dot', t0 + 4 * MIN).wishes.changed, false);
  setRoutine(s, { items: ITEMS }, 'Dot', t0 + 5 * MIN);
  setWishes(s, 'And a wrap-up at 6', t0 + 6 * MIN);
  assert.equal(checkIn(s, 'Claude', t0 + 7 * MIN).wishes.changed, false, 'not for an agent that does not keep the routine');
  assert.equal(checkIn(s, 'Dot', t0 + 8 * MIN).wishes.changed, true);
  assert.equal(checkIn(s, 'Dot', t0 + 9 * MIN).wishes.changed, false);
  assert.ok(setWishes(s, 'x'.repeat(2500), t0));
  assert.equal(s.wishes.text.length, 2000);
});

test('routine: bad input is refused and changes nothing', () => {
  const s = fresh();
  setRoutine(s, { items: ITEMS }, 'Dot', t0);
  const bad = (items, re) => assert.throws(() => setRoutine(s, { items }, 'Eve', t0), re);
  bad(undefined, /items must be an array/);
  bad(Array(21).fill(0).map((_, i) => ({ id: `i${i}`, when: '0 9 * * *', what: 'x' })), /at most 20 items/);
  bad(['morning'], /Item 1 must be an object/);
  bad([{ when: '0 9 * * *', what: 'x' }], /Item 1 needs an id/);
  bad([{ id: 'a', when: '0 9 * * *', what: 'x' }, { id: 'a', when: '0 9 * * *', what: 'y' }], /"a" is used twice/);
  bad([{ id: 'a', when: '0 9 * * *', what: '' }], /"a" needs what/);
  bad([{ id: 'a', when: '0 9 * * *', what: 'x'.repeat(201) }], /up to 200 characters/);
  bad([{ id: 'a', when: 'every morning', what: 'x' }], /"a" when: cron needs 5 fields/);
  bad([{ id: 'a', when: '0 25 * * *', what: 'x' }], /Bad cron field/);
  bad([{ id: 'a', when: '0 0 31 2 *', what: 'x' }], /never runs/);
  assert.equal(s.routine.owner, 'Dot');
  assert.equal(s.routine.items.length, 2);
  assert.equal(setRoutine(s, { items: [{ id: 'a', when: '0 9 * * *', what: 'x'.repeat(200), enabled: false }] }, 'Dot', t0).items[0].enabled, false);
  assert.equal(setRoutine(s, { items: [] }, 'Dot', t0).items.length, 0, 'an empty routine is allowed');
});

test('overdue: reported when something has been due over 2 hours with no check-in', () => {
  const s = fresh();
  setRoutine(s, { items: ITEMS }, 'Dot', t0);
  const due = T('2026-12-01T15:30:00Z');
  assert.equal(staleSince(s, due + 119 * MIN), 0);
  assert.equal(staleSince(s, due + 121 * MIN), due);
  assert.ok(updateStale(s, due + 121 * MIN));
  assert.equal(updateStale(s, due + 122 * MIN), false, 'no flip, no change');
  assert.deepEqual(publicRoutine(s), { owner: 'Dot', items: s.routine.items, lastCheckIn: 0, staleSince: due });
  checkIn(s, 'Dot', due + 130 * MIN);
  assert.equal(s.routine.staleSince, 0, 'a check-in clears it');
  // A paused item is never overdue; nor is anything without a routine.
  pauseItem(s, 'wrap', false);
  assert.equal(staleSince(s, T('2026-12-02T06:00:00Z')), 0);
  assert.equal(staleSince(fresh(), t0), 0);
});

test('routine: a new time for an item counts from now, not from its last run', () => {
  const s = fresh();
  setRoutine(s, { items: [{ id: 'morning', when: '30 7 * * *', what: 'Morning update' }] }, 'Dot', t0);
  checkIn(s, 'Dot', t0 + 31 * MIN);
  // At 14:00 the agent moves it to 9:00: it is not handed out again at once, marked late.
  const two = T('2026-12-01T22:00:00Z');
  setRoutine(s, { items: [{ id: 'morning', when: '0 9 * * *', what: 'Morning update' }] }, 'Dot', two);
  assert.equal(s.routine.items[0].createdAt, t0, 'still the same item');
  assert.deepEqual(checkIn(s, 'Dot', two + 5 * MIN).due, []);
  assert.deepEqual(checkIn(s, 'Dot', T('2026-12-02T17:01:00Z')).due.map((d) => [d.id, d.dueAt, d.late]), [['morning', '2026-12-02T17:00:00.000Z', false]]);
  // The same time sent again keeps its place.
  setRoutine(s, { items: [{ id: 'morning', when: '0 9 * * *', what: 'Shorter' }] }, 'Dot', T('2026-12-02T18:00:00Z'));
  assert.equal(s.routine.items[0].handedAt, T('2026-12-02T17:01:00Z'));
});

test('routine: pauses for items that are gone are let go when the routine or the wishes change', () => {
  const s = fresh();
  setRoutine(s, { items: [...ITEMS, { id: 'gym', when: '0 6 * * 1', what: 'Gym reminder' }] }, 'Dot', t0);
  pauseItem(s, 'morning', false);
  pauseItem(s, 'gym', false);
  setRoutine(s, { items: ITEMS }, 'Dot', t0 + MIN);
  assert.deepEqual(s.routine.paused, ['morning'], 'gym left the routine, so its pause goes too');
  assert.equal(s.routine.items[0].enabled, false, 'a paused item the agent sends again stays paused');
  pauseItem(s, 'wrap', false);
  deleteItem(s, 'wrap');
  setWishes(s, 'Just mornings', t0 + 2 * MIN);
  assert.deepEqual(s.routine.paused, ['morning'], 'new wishes let go of the deleted item too');
  setRoutine(s, { items: ITEMS }, 'Dot', t0 + 3 * MIN);
  assert.deepEqual(s.routine.items.map((x) => [x.id, x.enabled]), [['morning', false], ['wrap', true]]);
});
