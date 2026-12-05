import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createState, ops } from '../../core/dashboard.mjs';
import { handleSyncMessage } from '../../cloud/src/sync.mjs';
import { mergeFirstSignIn } from '../../cloud/src/merge.mjs';
import { createLimiter } from '../../cloud/src/limits.mjs';

const ctx = { timeZone: 'UTC' };
const task = (id, title, extra = {}) => ({ id, title, done: false, list: 'today', createdAt: 1, doneAt: null, source: 'me', ...extra });

test('sync: queued ops from a second browser apply on top', () => {
  const state = createState();
  ops.addTask(state, { title: 'From the agent', source: 'ai', id: 'agent-1' });
  const msg = {
    t: 'ops',
    ops: [
      { opId: 'b-1', at: 1000, type: 'task.add', task: task('b-task', 'Offline task') },
      { opId: 'b-2', at: 2000, type: 'task.update', id: 'b-task', patch: { done: true } },
    ],
  };
  const out = handleSyncMessage(state, msg, ctx);
  assert.equal(out.changed, true);
  assert.equal(out.broadcastState, true);
  assert.deepEqual(state.tasks.map((t) => t.id), ['agent-1', 'b-task']);
  assert.equal(state.tasks[1].done, true);
  assert.deepEqual(out.reply.map((r) => r.t), ['ack', 'state']);
  assert.deepEqual(out.reply[0].opIds, ['b-1', 'b-2']);
  assert.deepEqual(out.reply[1].state.tasks.map((t) => t.id), ['agent-1', 'b-task']);
  assert.equal(out.reply[1].state.seenOps, undefined, 'state reply is the public state');
});

test('sync: the same op batch twice gives the same state and still acks', () => {
  const state = createState();
  const msg = { t: 'ops', ops: [{ opId: 'f-1', at: 1, type: 'focus.log', day: '2026-12-04', seconds: 600 }] };
  handleSyncMessage(state, msg, ctx);
  const after = structuredClone(state.focusLog);
  const again = handleSyncMessage(state, structuredClone(msg), ctx);
  assert.deepEqual(state.focusLog, after);
  assert.equal(again.changed, false);
  assert.equal(again.broadcastState, false);
  assert.deepEqual(again.reply[0], { t: 'ack', opIds: ['f-1'] });
  assert.equal(again.reply[1].t, 'state');
});

test('sync: an unknown op type is skipped but still acked', () => {
  const state = createState();
  const out = handleSyncMessage(state, { t: 'ops', ops: [
    { opId: 'x-1', at: 1, type: 'mystery.op' },
    { opId: 'x-2', at: 1, type: 'note.add', note: { id: 'n1', text: 'hi', updatedAt: 5 } },
  ] }, ctx);
  assert.deepEqual(out.reply[0].opIds, ['x-1', 'x-2']);
  assert.deepEqual(state.notes.map((n) => n.id), ['n1']);
  assert.equal(out.changed, true);
});

test('sync: ops with a bad shape are skipped but still acked', () => {
  const state = createState();
  const out = handleSyncMessage(state, { t: 'ops', ops: [
    { opId: 'b-1', at: 1, type: 'widgets.set', kind: 'metrics', items: 'nope' },
    { opId: 'b-2', at: 1, type: 'task.add', task: { id: 't1', title: null } },
    { opId: 'b-3', at: 1, type: 'task.add', task: task('t2', 'Fine') },
  ] }, ctx);
  assert.deepEqual(out.reply[0].opIds, ['b-1', 'b-2', 'b-3']);
  assert.deepEqual(state.tasks.map((t) => t.id), ['t2']);
  assert.deepEqual(state.widgets.metrics, []);
});

test('merge and import keep only tasks with a title, notes with text and metrics with a label', () => {
  const local = {
    tasks: [{ id: 'a', title: 3 }, task('b', 'Kept')],
    notes: [{ id: 'n', text: null }, { id: 'n2', text: 'kept', updatedAt: 1 }],
    widgets: { metrics: [{ id: 'm1', value: '1' }, { id: 'm2', label: 'Steps', value: '2' }] },
  };
  const merged = mergeFirstSignIn(createState(), local);
  assert.deepEqual(merged.tasks.map((t) => t.id), ['b']);
  assert.deepEqual(merged.notes.map((n) => n.id), ['n2']);
  assert.deepEqual(merged.widgets.metrics.map((m) => m.id), ['m2']);
  const state = createState();
  handleSyncMessage(state, { t: 'import', data: local }, ctx);
  assert.deepEqual([state.tasks.map((t) => t.id), state.notes.map((n) => n.id), state.widgets.metrics.map((m) => m.id)], [['b'], ['n2'], ['m2']]);
});

test('sync: a malformed ops array is treated as empty', () => {
  const state = createState();
  const out = handleSyncMessage(state, { t: 'ops', ops: 'nope' }, ctx);
  assert.equal(out.changed, false);
  assert.deepEqual(out.reply[0], { t: 'ack', opIds: [] });
  assert.equal(out.reply[1].t, 'state');
});

test('sync: ops use the message time zone when present, else the context one', () => {
  const state = createState();
  // 2026-12-04T02:00Z is still Dec 3 in Los Angeles.
  const at = Date.parse('2026-12-04T02:00:00Z');
  handleSyncMessage(state, { t: 'ops', ops: [{ opId: 'g-1', at, type: 'goal.set', text: 'Ship' }] }, { timeZone: 'America/Los_Angeles' });
  assert.equal(state.goal.date, '2026-12-03');
  const out = handleSyncMessage(state, { t: 'ops', timeZone: 'UTC', ops: [{ opId: 'g-2', at, type: 'goal.set', text: 'Ship' }] }, { timeZone: 'America/Los_Angeles' });
  assert.equal(state.goal.date, '2026-12-04');
  assert.equal(out.timeZone, 'UTC');
});

test('sync: hello replay and replace change nothing and reply with the state', () => {
  for (const mode of ['replay', 'replace']) {
    const state = createState();
    ops.addTask(state, { title: 'Cloud', id: 'c1' });
    const before = structuredClone(state);
    const out = handleSyncMessage(state, { t: 'hello', timeZone: 'Europe/London', mode, data: { tasks: [task('l1', 'Local')] } }, ctx);
    assert.deepEqual(state, before);
    assert.equal(out.changed, false);
    assert.equal(out.broadcastState, false);
    assert.equal(out.timeZone, 'Europe/London');
    assert.equal(out.reply.length, 1);
    assert.equal(out.reply[0].t, 'state');
    assert.deepEqual(out.reply[0].state.tasks.map((t) => t.id), ['c1']);
  }
});

test('sync: with no saved dashboard, the reply to a replay or replace hello says the cloud is empty', () => {
  for (const mode of ['replay', 'replace', undefined]) {
    const out = handleSyncMessage(createState(), { t: 'hello', mode, timeZone: 'UTC' }, { ...ctx, empty: true });
    assert.equal(out.reply[0].t, 'state');
    assert.equal(out.reply[0].empty, true, String(mode));
  }
  const saved = handleSyncMessage(createState(), { t: 'hello', mode: 'replay' }, { ...ctx, empty: false });
  assert.equal('empty' in saved.reply[0], false, 'no flag once a dashboard is saved');
  const merged = handleSyncMessage(createState(), { t: 'hello', mode: 'merge', data: { tasks: [task('t1', 'Local')] } }, { ...ctx, empty: true });
  assert.equal('empty' in merged.reply[0], false, 'a merge fills it');
  assert.equal(merged.changed, true);
  const ops = handleSyncMessage(createState(), { t: 'ops', ops: [] }, { ...ctx, empty: true });
  assert.equal('empty' in ops.reply[1], false, 'only hello says so');
});

test('sync: hello with a bad time zone falls back to UTC', () => {
  const out = handleSyncMessage(createState(), { t: 'hello', timeZone: 'Not/AZone', mode: 'replay' }, ctx);
  assert.equal(out.timeZone, 'UTC');
});

test('sync: hello merge merges the local data into the cloud state', () => {
  const state = createState();
  ops.addTask(state, { title: 'Cloud', id: 'c1' });
  const out = handleSyncMessage(state, { t: 'hello', timeZone: 'UTC', mode: 'merge', data: { tasks: [task('l1', 'Local')] } }, ctx);
  assert.equal(out.changed, true);
  assert.equal(out.broadcastState, true);
  assert.deepEqual(state.tasks.map((t) => t.id), ['c1', 'l1']);
  assert.deepEqual(out.reply[0].state.tasks.map((t) => t.id), ['c1', 'l1']);
});

test('sync: import does not touch cards or schedules', () => {
  const state = createState();
  state.cards = [{ id: 'card-1', title: 'Agent card' }];
  state.schedules = [{ id: 's1' }];
  ops.addTask(state, { title: 'Old', id: 'old' });
  const data = {
    tasks: [task('new', 'Imported')],
    notes: [{ id: 'n1', text: 'imported', updatedAt: 1 }],
    focusLog: { '2026-12-01': 60 },
    cards: [], schedules: [],
  };
  const out = handleSyncMessage(state, { t: 'import', data }, ctx);
  assert.equal(out.changed, true);
  assert.equal(out.broadcastState, true);
  assert.deepEqual(state.tasks.map((t) => t.id), ['new']);
  assert.deepEqual(state.notes.map((n) => n.id), ['n1']);
  assert.deepEqual(state.focusLog, { '2026-12-01': 60 });
  assert.deepEqual(state.cards, [{ id: 'card-1', title: 'Agent card' }]);
  assert.deepEqual(state.schedules, [{ id: 's1' }]);
  assert.deepEqual(out.reply.map((r) => r.t), ['state']);
});

test('sync: presence returns the time zone and presence, changing nothing', () => {
  const state = createState();
  const out = handleSyncMessage(state, { t: 'presence', focusMode: true, timer: { left: 60 }, sound: 'rain', photo: 'Big Sur', timeZone: 'Asia/Tokyo' }, ctx);
  assert.equal(out.changed, false);
  assert.equal(out.broadcastState, false);
  assert.deepEqual(out.reply, []);
  assert.equal(out.timeZone, 'Asia/Tokyo');
  assert.equal(out.presence.focusMode, true);
  assert.deepEqual(out.presence.timer, { left: 60 });
  assert.equal(out.presence.sound, 'rain');
  assert.equal(out.presence.photo, 'Big Sur');
});

test('sync: calendar returns the snapshot capped at 200 events', () => {
  const events = Array.from({ length: 250 }, (_, i) => ({ title: `E${i}`, start: 0, end: 1, allDay: false, link: '', calendar: 'Work' }));
  const out = handleSyncMessage(createState(), { t: 'calendar', at: 1234, events }, ctx);
  assert.equal(out.changed, false);
  assert.equal(out.broadcastState, false);
  assert.equal(out.calendar.at, 1234);
  assert.equal(out.calendar.events.length, 200);
  assert.equal(out.calendar.events[0].title, 'E0');
});

test('sync: an unknown message type replies with an error', () => {
  assert.deepEqual(handleSyncMessage(createState(), { t: 'bogus' }, ctx), { changed: false, reply: [{ t: 'error', code: 'bad_message', message: 'Unknown message', re: 'bogus' }], broadcastState: false });
  assert.deepEqual(handleSyncMessage(createState(), 'x', ctx).reply, [{ t: 'error', code: 'bad_message', message: 'Unknown message' }]);
});

test('merge: keeps both sides, the larger focus per day and the cloud cards', () => {
  const cloud = createState();
  cloud.tasks = [task('shared', 'Cloud title'), task('c1', 'Cloud only')];
  cloud.notes = [{ id: 'n1', text: 'cloud old', updatedAt: 1 }, { id: 'n2', text: 'cloud new', updatedAt: 9 }];
  cloud.widgets = { clocks: [{ id: 'k1', zone: 'UTC' }], countdowns: [], metrics: [{ id: 'm1', value: '1' }] };
  cloud.goal = { text: 'Cloud goal', date: '2026-12-03', done: false };
  cloud.focusLog = { '2026-12-01': 100, '2026-12-02': 50 };
  cloud.focusSessions = { '2026-12-01': 1 };
  cloud.cards = [{ id: 'card-1' }];
  cloud.schedules = [{ id: 's1' }];
  cloud.events = [{ id: 'e1' }];

  const local = {
    tasks: [task('shared', 'Local title'), task('l1', 'Local only')],
    notes: [{ id: 'n1', text: 'local new', updatedAt: 5 }, { id: 'n2', text: 'local old', updatedAt: 2 }, { id: 'n3', text: 'local', updatedAt: 1 }],
    widgets: { clocks: [{ id: 'k1', zone: 'Asia/Tokyo' }, { id: 'k2', zone: 'Europe/Paris' }], countdowns: [{ id: 'cd1' }], metrics: [] },
    goal: { text: 'Local goal', date: '2026-12-04', done: false },
    focusLog: { '2026-12-01': 40, '2026-12-02': 80, '2026-12-03': 10 },
    focusSessions: { '2026-12-01': 3 },
    cards: [{ id: 'local-card' }],
    schedules: [{ id: 'local-s' }],
  };

  const merged = mergeFirstSignIn(cloud, local);
  assert.deepEqual(merged.tasks.map((t) => [t.id, t.title]), [['shared', 'Cloud title'], ['c1', 'Cloud only'], ['l1', 'Local only']]);
  assert.deepEqual(merged.notes.map((n) => n.text), ['local new', 'cloud new', 'local']);
  assert.deepEqual(merged.widgets.clocks, [{ id: 'k1', zone: 'UTC' }, { id: 'k2', zone: 'Europe/Paris' }]);
  assert.deepEqual(merged.widgets.countdowns, [{ id: 'cd1' }]);
  assert.deepEqual(merged.widgets.metrics, [{ id: 'm1', value: '1' }]);
  assert.equal(merged.goal.text, 'Local goal');
  assert.deepEqual(merged.focusLog, { '2026-12-01': 100, '2026-12-02': 80, '2026-12-03': 10 });
  assert.deepEqual(merged.focusSessions, { '2026-12-01': 3 });
  assert.deepEqual(merged.cards, [{ id: 'card-1' }]);
  assert.deepEqual(merged.schedules, [{ id: 's1' }]);
  assert.deepEqual(merged.events, [{ id: 'e1' }]);
});

test('merge: the cloud goal wins a tie, and a missing local side keeps the cloud', () => {
  const cloud = createState();
  cloud.goal = { text: 'Cloud', date: '2026-12-04', done: false };
  assert.equal(mergeFirstSignIn(cloud, { goal: { text: 'Local', date: '2026-12-04', done: true } }).goal.text, 'Cloud');
  const merged = mergeFirstSignIn(cloud, {});
  assert.deepEqual(merged.goal, cloud.goal);
  assert.deepEqual(merged.tasks, []);
  assert.deepEqual(merged.widgets, { clocks: [], countdowns: [], metrics: [] });
});

test('limits: allows 120 calls, refuses the 121st, and allows again after 60 s', () => {
  const limiter = createLimiter(120);
  for (let i = 0; i < 120; i++) assert.equal(limiter.take(1000 + i), true, `call ${i + 1}`);
  assert.equal(limiter.take(1500), false);
  assert.equal(limiter.take(1000 + 59_999), false);
  assert.equal(limiter.take(1000 + 60_000), true);
});

test('sync: calendar keeps only the allowed event fields', () => {
  const out = handleSyncMessage(createState(), { t: 'calendar', at: 1, events: [
    { title: 'Standup', start: 1000, end: '2026-12-04T10:00:00Z', allDay: 0, location: 'Room 1', link: 'https://meet.example/x', calendar: 'Work',
      url: 'https://calendar.example/private.ics', source: 'webcal://secret', description: 'notes' },
    { title: 'No times' },
    { title: 'x'.repeat(500), start: 1, end: 2, link: 'y'.repeat(3000) },
  ] }, ctx);
  assert.deepEqual(out.calendar.events[0], {
    title: 'Standup', start: 1000, end: '2026-12-04T10:00:00Z', allDay: false, location: 'Room 1', link: 'https://meet.example/x', calendar: 'Work',
  });
  assert.equal(out.calendar.events.length, 2, 'an event without start and end is dropped');
  assert.equal(out.calendar.events[1].title.length, 300);
  assert.equal(out.calendar.events[1].link.length, 2000);
  assert.equal(out.calendar.events[1].location, '');
});

test('sync: a malformed import keeps the current value for each bad key', () => {
  const state = createState();
  ops.addTask(state, { title: 'Keep me', id: 'keep' });
  state.notes = [{ id: 'n0', text: 'old', updatedAt: 1 }];
  state.focusLog = { '2026-12-01': 5 };
  state.widgets.clocks = [{ id: 'k0' }];
  state.goal = { text: 'Old goal', date: '2026-12-01', done: false };
  const before = structuredClone(state);

  const bad = handleSyncMessage(state, { t: 'import', data: { tasks: 'x', notes: null, widgets: null, focusLog: [1, 2], goal: 'nope' } }, ctx);
  assert.equal(bad.changed, false);
  assert.deepEqual(bad.reply[0], { t: 'error', code: 'nothing_to_import', message: 'Nothing to import', re: 'import' });
  assert.deepEqual(state, before);

  const data = {
    tasks: [task('t1', 'Good'), 'junk', { title: 'no id' }, null],
    notes: { not: 'an array' },
    focusLog: { '2026-12-02': 30, '2026-12-03': 'lots', '2026-12-04': Infinity },
    widgets: { clocks: 'x', countdowns: [{ id: 'cd1' }, 7], metrics: null },
    goal: { text: 'New goal', date: '2026-12-04', done: 'yes', extra: 1 },
  };
  const out = handleSyncMessage(state, { t: 'import', data }, ctx);
  assert.equal(out.changed, true);
  assert.deepEqual(state.tasks.map((t) => t.id), ['t1']);
  assert.deepEqual(state.notes, before.notes);
  assert.deepEqual(state.focusLog, { '2026-12-02': 30 });
  assert.deepEqual(state.widgets, { clocks: [{ id: 'k0' }], countdowns: [{ id: 'cd1' }], metrics: [] });
  assert.deepEqual(state.goal, { text: 'New goal', date: '2026-12-04', done: true });
  data.tasks[0].title = 'changed after import';
  assert.equal(state.tasks[0].title, 'Good', 'imported values are copied');
});

test('merge: malformed local data is ignored key by key', () => {
  const cloud = createState();
  cloud.tasks = [task('c1', 'Cloud')];
  cloud.notes = [{ id: 'n1', text: 'cloud', updatedAt: 1 }];
  cloud.focusLog = { '2026-12-01': 10 };
  cloud.widgets.clocks = [{ id: 'k1' }];
  cloud.goal = { text: 'Cloud goal', date: '2026-12-01', done: false };
  const local = {
    tasks: 'x',
    notes: [null, 'n', { text: 'no id' }, { id: 'n2', text: 'local', updatedAt: 2 }],
    focusLog: { '2026-12-01': '999', '2026-12-02': 20 },
    focusSessions: null,
    widgets: { clocks: [5, { id: 'k2' }], countdowns: 'bad' },
    goal: ['not', 'a goal'],
  };
  const merged = mergeFirstSignIn(cloud, local);
  assert.deepEqual(merged.tasks.map((t) => t.id), ['c1']);
  assert.deepEqual(merged.notes.map((n) => n.id), ['n1', 'n2']);
  assert.deepEqual(merged.focusLog, { '2026-12-01': 10, '2026-12-02': 20 });
  assert.deepEqual(merged.focusSessions, {});
  assert.deepEqual(merged.widgets, { clocks: [{ id: 'k1' }, { id: 'k2' }], countdowns: [], metrics: [] });
  assert.deepEqual(merged.goal, cloud.goal);
  assert.deepEqual(mergeFirstSignIn(cloud, null).tasks, cloud.tasks);
  local.notes[3].text = 'changed after merge';
  assert.equal(merged.notes[1].text, 'local', 'merged local values are copied');
});

// ---------------------------------------------------------------- top three: the agent owns the list, tabs only check items off
function withTop() {
  const state = createState();
  ops.setTop(state, { tasks: [{ title: 'Server A' }, { title: 'Server B' }], source: 'claude' });
  return state;
}
const forgedTop = (state) => ({
  items: [{ ...state.top.items[1], done: true }, { id: 'forged', title: 'Forged', why: '', done: false }],
  at: 1, source: 'me',
  finished: [{ title: 'Server A', at: Date.now() }, { title: 'Injected', at: Date.now() }],
});

test('sync: an import keeps the server top three but applies its checks, and ignores finished', () => {
  const state = withTop();
  const before = structuredClone(state.top);
  const out = handleSyncMessage(state, { t: 'import', data: { tasks: [task('t1', 'Imported')], top: forgedTop(state) } }, ctx);
  assert.equal(out.changed, true);
  assert.deepEqual(state.top.items.map((t) => [t.id, t.title, t.done]), [[before.items[0].id, 'Server A', false], [before.items[1].id, 'Server B', true]]);
  assert.equal(state.top.source, 'claude');
  assert.equal(state.top.at, before.at);
  assert.deepEqual(state.top.finished.map((f) => f.title), ['Server B'], 'only the real check is remembered');
  assert.deepEqual(out.reply[0].state.top, { items: state.top.items, at: before.at, source: 'claude' });
  assert.equal(out.reply[0].state.top.finished, undefined);
  assert.deepEqual(state.tasks.map((t) => t.id), ['t1']);
});

test('sync: an import of only top checks counts, an import of a forged list alone changes nothing', () => {
  const state = withTop();
  const checks = handleSyncMessage(state, { t: 'import', data: { top: { items: [{ id: state.top.items[0].id, done: true }] } } }, ctx);
  assert.equal(checks.changed, true);
  assert.equal(state.top.items[0].done, true);
  const before = structuredClone(state);
  for (const top of [{ items: [{ id: 'forged', title: 'Forged', done: true }], finished: [{ title: 'x', at: 1 }] }, { items: 'x' }, 'x', { items: [null, 5, { id: state.top.items[1].id, done: 'yes' }] }]) {
    const out = handleSyncMessage(state, { t: 'import', data: { top } }, ctx);
    assert.equal(out.changed, false, JSON.stringify(top));
    assert.equal(out.reply[0].t, 'error');
    assert.deepEqual(state, before);
  }
});

test('merge: first sign-in keeps the cloud top three and applies the local checks only', () => {
  const cloud = withTop();
  const before = structuredClone(cloud.top);
  const merged = mergeFirstSignIn(cloud, { top: forgedTop(cloud) });
  assert.deepEqual(merged.top.items.map((t) => [t.title, t.done]), [['Server A', false], ['Server B', true]]);
  assert.deepEqual(merged.top.finished.map((f) => f.title), ['Server B']);
  assert.equal(merged.top.source, 'claude');
  assert.deepEqual(cloud.top, before, 'the cloud copy passed in is not changed');
  assert.deepEqual(mergeFirstSignIn(cloud, {}).top, before);
  const viaHello = withTop();
  handleSyncMessage(viaHello, { t: 'hello', mode: 'merge', data: { top: { items: [{ id: viaHello.top.items[0].id, done: true }], finished: [{ title: 'Injected', at: 1 }] } } }, ctx);
  assert.equal(viaHello.top.items[0].done, true);
  assert.deepEqual(viaHello.top.finished.map((f) => f.title), ['Server A']);
});

test('sync: a top.done op checks a top task off', () => {
  const state = withTop();
  const out = handleSyncMessage(state, { t: 'ops', ops: [{ opId: 'td-1', at: 1, type: 'top.done', id: state.top.items[0].id, done: true }] }, ctx);
  assert.equal(out.changed, true);
  assert.equal(state.top.items[0].done, true);
  assert.deepEqual(state.top.finished.map((f) => f.title), ['Server A']);
});
