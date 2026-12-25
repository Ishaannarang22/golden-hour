// State, dashboard ops, the overview and timed work, without a bridge.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { applyClientOp, commit, createState, ensure, mergeOffline, notePresence, ops, publicState, runDue, save, sendCommand, summary } from '../../core/dashboard.mjs';
import { callTool } from '../../core/tools.mjs';
import { localDate } from '../../core/time.mjs';
import { uid } from '../../core/ids.mjs';
import { host } from './core-harness.mjs';

const titles = (...list) => list.map((title) => ({ title }));
const read = (file) => fs.readFileSync(new URL(`../../${file}`, import.meta.url), 'utf8');

test('core stays portable: no Node modules, files, environment or requests, and the extension never imports it', () => {
  for (const f of fs.readdirSync(new URL('../../core/', import.meta.url), { recursive: true }).filter((x) => x.endsWith('.mjs'))) {
    assert.doesNotMatch(read(`core/${f}`), /from '(?!\.)|import\(|\bprocess\.|\bBuffer\b|\brequire\(|\bfetch\(/, f);
  }
  for (const f of fs.readdirSync(new URL('../../extension/js/', import.meta.url), { recursive: true }).filter((x) => x.endsWith('.js'))) assert.doesNotMatch(read(`extension/js/${f}`), /(from |import\(|import )'[^']*core\//, f);
});

test('everything that ships the bridge ships core with it', () => {
  assert.match(read('Dockerfile'), /^COPY core /m);
  assert.match(read('scripts/mac-setup.mjs'), /'bridge', 'core', 'extension'/);
  assert.match(read('setup/Setup.command'), /for d in bridge core extension;/);
});

test('createState and ensure: a new state is complete and shares nothing; an old one keeps its data', () => {
  const s = createState();
  assert.deepEqual(s.top, { items: [], at: 0, source: '', finished: [] });
  assert.deepEqual([s.cards, s.events, s.schedules, s.layout, s.view, s.timeZone], [[], [], [], [], null, '']);
  assert.deepEqual(s.wishes, { text: '', updatedAt: 0 });
  assert.deepEqual(s.routine.items, []);
  const other = createState();
  for (const k of Object.keys(s)) if (s[k] && typeof s[k] === 'object') assert.notEqual(s[k], other[k], k);
  assert.notEqual(s.widgets.metrics, other.widgets.metrics);
  // Saved before views, routines and the top three existed.
  const old = ensure({ tasks: [{ id: 't', title: 'Keep' }], updatedAt: 7, routine: { owner: 'Dot' } });
  assert.equal(old.tasks[0].title, 'Keep');
  assert.equal(old.updatedAt, 7);
  assert.equal(old.routine.owner, 'Dot');
  assert.deepEqual(old.routine.paused, []);
  assert.deepEqual(ensure(JSON.parse(JSON.stringify(old))), old, 'running it again changes nothing');
});

test('publicState leaves out what stays with the server', () => {
  const s = createState();
  s.top.finished.push({ title: 'Done', at: 1 });
  s.calendarSources.push({ name: 'Work', url: 'https://example.com/secret.ics' });
  const p = publicState(s);
  assert.deepEqual(Object.keys(p).sort(), ['cards', 'designs', 'focusLog', 'focusSessions', 'goal', 'notes', 'routine', 'schedules', 'spots', 'tasks', 'timeZone', 'top', 'transit', 'updatedAt', 'view', 'widgets', 'wishes']);
  assert.deepEqual(p.top, { items: [], at: 0, source: '' });
  assert.deepEqual(p.routine, { owner: '', items: [], lastCheckIn: 0, staleSince: 0 });
  assert.doesNotMatch(JSON.stringify(p), /secret/);
});

test('commit marks the person\'s data as changed, save does not; both end a view whose cards are gone', async () => {
  const c = host();
  await callTool('put_card', { card: { id: 'a' } }, c);
  await callTool('show_view', { layout: 'single', cards: ['a'] }, c);
  c.state.cards = [];
  c.state.updatedAt = 1;
  await save(c);
  assert.equal(c.state.view, null);
  assert.equal(c.state.updatedAt, 1);
  await commit(c);
  assert.ok(c.state.updatedAt > 1);
  assert.equal(c.commits, 4);
});

test('client ops: tasks, notes, widgets, focus, cards, views, wishes and the routine', async () => {
  const c = host({ client: 'Dot' });
  const s = c.state;
  const op = (o) => applyClientOp(s, o);
  op({ type: 'task.add', task: { id: 't1', title: 'A', done: false, list: 'today' } });
  op({ type: 'task.add', task: { id: 't1', title: 'Again', done: false, list: 'today' } });
  op({ type: 'task.add', task: { id: 't2', title: 'B', done: false, list: 'today' } });
  op({ type: 'task.order', ids: ['t2', 't1'] });
  op({ type: 'task.update', id: 't1', patch: { done: true } });
  op({ type: 'task.update', id: 'gone', patch: { done: true } });   // already deleted elsewhere
  assert.deepEqual(s.tasks.map((t) => [t.id, t.title, t.done]), [['t2', 'B', false], ['t1', 'A', true]]);
  op({ type: 'note.add', note: { id: 'n1', text: 'x' } });
  op({ type: 'note.update', id: 'n1', text: 'y' });
  assert.equal(s.notes[0].text, 'y');
  op({ type: 'widgets.set', kind: 'metrics', items: [{ id: 'm', label: 'MRR', value: '1' }] });
  op({ type: 'widgets.set', kind: 'other', items: [1] });
  assert.equal(s.widgets.metrics[0].label, 'MRR');
  assert.equal(s.widgets.other, undefined);
  op({ type: 'focus.log', day: '2026-12-01', seconds: 600 });
  op({ type: 'focus.session', day: '2026-12-01' });
  assert.deepEqual([s.focusLog['2026-12-01'], s.focusSessions['2026-12-01']], [600, 1]);

  await callTool('put_card', { card: { id: 'b', kind: 'board', columns: [{ id: 'todo', title: 'To do', items: [{ id: 'i', text: 'x' }] }] } }, c);
  await callTool('show_view', { id: 'v', layout: 'single', cards: ['b'] }, c);
  op({ type: 'card.event', cardId: 'b', eventType: 'click', columnId: 'todo', itemId: 'i' });
  op({ type: 'view.end', viewId: 'v' });
  op({ type: 'card.dismiss', cardId: 'b' });
  assert.equal(s.view, null);
  assert.deepEqual(JSON.parse(await callTool('get_events', {}, c)).map((e) => e.type), ['click', 'view-ended', 'dismiss']);

  op({ type: 'wishes.set', text: 'Mornings' });
  await callTool('set_routine', { items: [{ id: 'm', when: '0 8 * * *', what: 'Up' }, { id: 'n', when: '0 9 * * *', what: 'Next' }] }, c);
  op({ type: 'routine.pause', id: 'm', enabled: false });
  op({ type: 'routine.delete', id: 'n' });
  assert.equal(s.wishes.text, 'Mornings');
  assert.deepEqual(s.routine.items.map((x) => [x.id, x.enabled]), [['m', false]]);
  assert.throws(() => op({ type: 'bogus' }), /Unknown op bogus/);
});

test('the main goal and the overview use the person\'s today, and a host zone only until they report one', async () => {
  const tz = 'Pacific/Kiritimati';   // UTC+14
  const far = 'Pacific/Pago_Pago';   // UTC-11, so never the same date as Kiritimati
  const c = host({ timeZone: tz, tabs: 0 });
  await callTool('set_main_goal', { text: 'Ship it' }, c);
  assert.equal(c.state.goal.date, localDate(Date.now(), tz));
  assert.equal(await callTool('complete_main_goal', {}, c), 'Main goal "Ship it" marked done.');
  c.state.focusLog[localDate(Date.now(), tz)] = 3900;
  const dash = JSON.parse(await callTool('get_dashboard', {}, c));
  assert.equal(dash.date, localDate(Date.now(), tz));
  assert.deepEqual(dash.mainGoal, { text: 'Ship it', done: true });
  assert.equal(dash.focusedToday, '1h 5m');
  assert.deepEqual(dash.dashboard, { open: false });
  c.state.timeZone = far;
  assert.equal((await summary(c)).date, localDate(Date.now(), far));
  const s = createState();
  applyClientOp(s, { type: 'goal.set', text: 'x' }, { timeZone: tz });
  assert.equal(s.goal.date, localDate(Date.now(), tz));
  applyClientOp(createState(), { type: 'goal.set', text: 'x' }, { timeZone: 'Not/AZone' });
});

test('presence: fresh for 90 seconds, the layout kept from the last dashboard that sent one', async () => {
  let p = notePresence(null, { focusMode: true, sound: 'rain', photo: 'Big Sur', layout: { clock24: true } });
  assert.deepEqual((await summary(host({ presence: p, tabs: 0 }))).dashboard, { open: true, focusMode: true, timer: undefined, sound: 'rain', photo: 'Big Sur' });
  p = notePresence(p, { focusMode: false, layout: 'junk' });
  assert.deepEqual(p.layout.values, { clock24: true });
  assert.deepEqual((await summary(host({ presence: { ...p, at: Date.now() - 91_000 }, tabs: 0 }))).dashboard, { open: false });
  assert.deepEqual((await summary(host({ tabs: 1 }))).dashboard, { open: true });
});

test('offline copy: taken only when newer, in place, and only checks for the top three', () => {
  const s = createState();
  const [a] = ops.setTop(s, { tasks: titles('A') });
  s.updatedAt = 100;
  s.cards.push({ id: 'c' });
  assert.equal(mergeOffline(s, { updatedAt: 100, tasks: [{ id: 'x' }] }), false);
  assert.equal(mergeOffline(s, {}), false);
  assert.deepEqual(s.tasks, []);
  assert.equal(mergeOffline(s, { updatedAt: 101, tasks: [{ id: 'x' }], cards: [], top: { items: [{ id: a.id, title: 'Hacked', done: true }] } }), true);
  assert.equal(s.tasks[0].id, 'x');
  assert.equal(s.cards.length, 1, 'cards never come from a dashboard');
  assert.deepEqual([s.top.items[0].title, s.top.items[0].done], ['A', true]);
});

test('commands say how many dashboards got them', async () => {
  assert.equal(await sendCommand(host({ tabs: 2 }), { type: 'x' }), 'Sent to 2 open dashboards.');
  assert.equal(await sendCommand(host({ tabs: 1 }), { type: 'x' }), 'Sent to 1 open dashboard.');
  assert.match(await sendCommand(host({ tabs: 0 }), { type: 'x' }), /No dashboard is open/);
});

// ---------------------------------------------------------------- timed work
const due = (id, action, more = {}) => ({ id, name: '', agent: 'Dot', do: action, nextRun: new Date(Date.now() - 1000).toISOString(), runs: 0, ...more });

test('runDue: cards, tasks and messages, with and without an open dashboard', async () => {
  const c = host({ tabs: 1 });
  c.state.schedules = [due('s1', { type: 'card', card: { id: 'c1', title: 'Hi' } }), due('s2', { type: 'task', title: 'Water plants', list: 'inbox' }), due('s3', { type: 'message', text: 'x'.repeat(200) }), due('s4', { type: 'card', card: { kind: 'nope' } }, { cron: '0 9 * * *' })];
  assert.equal(await runDue(c), true);
  assert.deepEqual([c.state.cards[0].id, c.state.cards[0].agent], ['c1', 'Dot']);
  assert.deepEqual(c.state.tasks.map((t) => [t.title, t.list, t.source]), [['Water plants', 'inbox', 'ai']]);
  assert.deepEqual(c.sent, [{ type: 'notify', text: 'x'.repeat(160) }]);
  assert.deepEqual(c.state.schedules.map((s) => s.id), ['s4'], 'one-off schedules are gone');
  assert.match(c.state.schedules[0].lastError, /kind must be one of/);
  assert.ok(Date.parse(c.state.schedules[0].nextRun) > Date.now());
  assert.equal(c.commits, 1);
  assert.ok(c.state.updatedAt > 0);
  assert.equal(await runDue(c), false);
  assert.equal(c.commits, 1, 'nothing due, nothing saved');

  const closed = host({ tabs: 0 });
  closed.state.schedules = [due('s5', { type: 'message', text: 'Stretch' }, { name: 'Break' }), due('s6', { type: 'message', text: 'No name' })];
  await runDue(closed);
  assert.deepEqual(closed.sent, []);
  assert.deepEqual(closed.state.cards.map((x) => [x.id, x.title, x.text, x.agent]), [['msg-s5', 'Break', 'Stretch', 'Dot'], ['msg-s6', 'Reminder', 'No name', 'Dot']]);
  const left = Date.parse(closed.state.cards[0].expiresAt) - Date.now();
  assert.ok(left > 719 * 60_000 && left <= 720 * 60_000);
});

test('runDue: a message that fails to send is already saved as run, so it never repeats', async () => {
  const c = host({ command: async () => { throw new Error('offline'); } });
  c.state.schedules = [due('s1', { type: 'message', text: 'Hi' })];
  await assert.rejects(runDue(c), /offline/);
  assert.equal(c.commits, 1);
  assert.deepEqual(c.state.schedules, []);
});

test('runDue: expired cards, a finished view and an overdue routine are saved without marking the data changed', async () => {
  const c = host();
  const past = Date.now() - 5 * 3_600_000;
  c.state.cards = [{ id: 'old', agent: 'Dot', expiresAt: new Date(past).toISOString() }];
  c.state.view = { id: 'v', agent: 'Dot', cards: [], until: new Date(past).toISOString() };
  Object.assign(c.state.routine, { owner: 'Dot', items: [{ id: 'a', when: '* * * * *', what: 'x', enabled: true, createdAt: past, handedAt: 0 }] });
  assert.equal(await runDue(c), true);
  assert.deepEqual([c.state.cards, c.state.view], [[], null]);
  assert.ok(c.state.routine.staleSince > past);
  assert.equal(c.state.updatedAt, 0);
  assert.equal(c.commits, 1);
});

// ---------------------------------------------------------------- top three
test('setTop takes one to three titled tasks, trims and caps them', () => {
  const s = createState();
  const error = /^Error: Send one to three tasks, each with a title$/;
  for (const tasks of [[], titles('A', 'B', 'C', 'D'), [{ title: '  ' }, { why: 'no title' }], 'A']) assert.throws(() => ops.setTop(s, { tasks }), error);
  assert.deepEqual(s.top.items, []);
  const items = ops.setTop(s, { tasks: [{ title: ` ${'t'.repeat(200)} `, why: 'w'.repeat(200) }, { title: '' }, { title: 'B' }, { title: 'C' }], source: 'claude' });
  assert.deepEqual([items.length, items[0].title.length, items[0].why.length, items[1].why], [3, 140, 160, '']);
  assert.equal(s.top.source, 'claude');
});

test('setTop keeps the id of a title that repeats, and a check from the last day', () => {
  const s = createState();
  const [a, b] = ops.setTop(s, { tasks: titles('Write the report', 'Call Sam') });
  ops.topDone(s, { id: b.id });
  s.top.finished.push({ title: 'Old', at: Date.now() - 86_400_001 });
  const next = ops.setTop(s, { tasks: titles('call sam ', 'Old', 'WRITE THE REPORT') });
  assert.deepEqual(next.map((t) => [t.title, t.done]), [['call sam', true], ['Old', false], ['WRITE THE REPORT', false]]);
  assert.deepEqual([next[0].id, next[2].id], [b.id, a.id]);
});

test('topDone remembers finished titles, forgets unchecked ones and keeps the last 30', () => {
  const s = createState();
  const [a, b] = ops.setTop(s, { tasks: titles('A', 'B') });
  for (const x of [{ id: a.id }, { id: a.id, done: true }, { id: b.id }, { id: a.id, done: false }, { id: 'missing' }]) ops.topDone(s, x);
  assert.deepEqual(s.top.finished.map((f) => f.title), ['B']);
  for (let i = 0; i < 40; i++) ops.topDone(s, { id: ops.setTop(s, { tasks: titles(`T${i}`) })[0].id });
  assert.deepEqual([s.top.finished.length, s.top.finished[0].title, s.top.finished.at(-1).title], [30, 'T10', 'T39']);
});

test('ids are eight url-safe characters', () => {
  for (let i = 0; i < 2000; i++) assert.match(uid(), /^[A-Za-z0-9_][A-Za-z0-9_-]{7}$/);
  assert.notEqual(uid(), uid());
});
