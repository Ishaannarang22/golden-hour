import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { op, start, task } from './harness.mjs';

let s, sam;
before(async () => { s = await start(); sam = await s.signIn('sam@example.com'); });
after(() => s.close());

test('sync: the first answer has the whole state, the next says nothing is new', async () => {
  const first = await s.sync(sam, { tab: 'tab-1', tz: 'America/New_York' });
  assert.equal(first.status, 200);
  assert.equal(first.body.changed, true);
  assert.deepEqual(first.body.state.tasks, []);
  assert.equal(first.body.state.timeZone, 'America/New_York');
  assert.deepEqual(first.body.commands, []);
  assert.equal(first.body.poll.hidden, 0);
  const { rev, seq } = first.body;
  const again = await s.sync(sam, { rev, seq, tab: 'tab-1', tz: 'America/New_York' });
  assert.equal(again.body.changed, false);
  assert.ok(!('state' in again.body) && again.text.length < 200, 'nothing-new is small');
  assert.equal(again.body.rev, rev, 'asking changes nothing');
});

test('sync: checks its input', async () => {
  assert.equal((await s.sync(sam, { rev: 'x' })).status, 400);
  assert.equal((await s.sync(sam, { rev: '-1' })).status, 400);
  assert.equal((await s.sync(sam, { rev: '99999999999' })).status, 400);
  assert.equal((await s.sync(sam, { tab: 'a b' })).status, 400);
  assert.equal((await s.sync(sam, { tab: 'tab-1', tz: 'Mars/Base' })).status, 200, 'an unknown zone is ignored');
  assert.equal((await s.sync(sam, {})).body.state.timeZone, 'America/New_York');
});

test('ops: every kind a dashboard sends is applied and comes back in the state', async () => {
  const t = task('Write the plan');
  const res = await s.sendOps(sam, [
    op('task.add', { task: t }), op('goal.set', { text: 'Ship it' }), op('note.add', { note: { id: 'n1', text: 'A note', updatedAt: 1 } }),
    op('widgets.set', { kind: 'metrics', items: [{ id: 'm1', label: 'MRR', value: '3' }] }), op('focus.log', { day: '2026-01-05', seconds: 120 }),
    op('focus.session', { day: '2026-01-05' }), op('wishes.set', { text: 'A calm morning' }), op('task.update', { id: t.id, patch: { done: true } }),
  ], { tab: 'tab-1' });
  assert.equal(res.status, 200, res.text);
  assert.ok(res.body.results.every((r) => r.status === 'applied'), res.text);
  const { state } = res.body;
  assert.equal(state.tasks[0].done, true);
  assert.equal(state.goal.text, 'Ship it');
  assert.equal(state.notes[0].text, 'A note');
  assert.equal(state.focusLog['2026-01-05'], 120);
  assert.equal(state.wishes.text, 'A calm morning');
});

test('ops: what a dashboard sends about designs and panels', async () => {
  const ned = await s.signIn('ned@example.com');
  const { key } = await s.agent(ned, 'full', 'Claude');
  await s.tool(key, 'save_design', { id: 'jar', description: 'A jar', shape: {}, sample: {}, html: '<p>Hi</p>' });
  await s.tool(key, 'put_card', { card: { id: 'bike', design: 'jar', place: 'panel', data: { items: [{ id: 'a', done: false }] } } });
  const card = (await s.sync(ned)).body.state.cards[0];
  const report = { width: 300, height: 90, text: 'Hi', problems: [{ kind: 'tall', message: '900 px of content in 600 px' }] };
  const { body } = await s.sendOps(ned, [
    op('card.data', { cardId: 'bike', patch: { 'items.a.done': true } }), op('card.place', { cardId: 'bike', box: { x: 1, y: 0.2, w: 320, over: true } }),
    op('card.report', { cardId: 'bike', of: card.updatedAt, report }), op('design.report', { id: 'jar', version: 1, tries: [{ with: 'sample', ...report }] }),
  ], { tab: 'a' });
  assert.ok(body.results.every((r) => r.status === 'applied'), JSON.stringify(body.results));
  assert.equal(body.state.cards[0].data.items[0].done, true);
  assert.deepEqual([body.state.spots.bike.x, body.state.spots.bike.w, body.state.spots.bike.over], [1, 320, true]);
  assert.match((await s.tool(key, 'get_events')).body.result, /"change"[\s\S]*taller than its place/);
  const gone = await s.sendOps(ned, [op('card.place', { cardId: 'bike', box: null }), op('design.delete', { id: 'jar' })]);
  assert.deepEqual([gone.body.state.spots, gone.body.state.cards, gone.body.state.designs], [{}, [], []]);
});

test('ops: a replayed op applies once, also inside one batch and in parallel', async () => {
  const add = op('focus.log', { day: '2026-02-02', seconds: 60 }, 'same-op');
  const one = await s.sendOps(sam, [add, add]);
  assert.deepEqual(one.body.results.map((r) => r.status), ['applied', 'duplicate']);
  const many = await Promise.all(Array.from({ length: 5 }, () => s.sendOps(sam, [add])));
  assert.ok(many.every((r) => r.body.results[0].status === 'duplicate'));
  assert.equal(many[0].body.state.focusLog['2026-02-02'], 60);
  const { rev } = many[0].body;
  assert.equal((await s.sendOps(sam, [add], { rev })).body.changed, false, 'a replay does not make a new revision');
});

test('ops: a bad op is refused on its own, and never breaks the dashboard', async () => {
  const res = await s.sendOps(sam, [
    op('task.add', { task: { id: 'x' } }), op('task.add', {}), op('nonsense'), op('widgets.set', { kind: 'metrics', items: [null] }),
    op('focus.log', { day: '__proto__', seconds: 5 }), op('focus.log', { day: '2026-02-03', seconds: 'lots' }), { opId: 'null-op', op: null },
    { ...op('goal.set', { text: 'Too old' }), at: Date.now() - 90 * 86_400_000 }, op('goal.set', { text: 'Good one' }),
  ]);
  assert.equal(res.status, 200);
  assert.deepEqual(res.body.results.map((r) => r.status), [...Array(8).fill('rejected'), 'applied']);
  assert.ok(res.body.results.slice(0, 8).every((r) => r.error));
  assert.equal(res.body.state.goal.text, 'Good one');
  assert.equal((await s.sendOps(sam, [{ op: { type: 'goal.clear' } }])).status, 400, 'every op needs an id');
  assert.equal((await s.sendOps(sam, Array.from({ length: 201 }, () => op('goal.clear')))).status, 400);
});

test('ops: only known keys are kept, and sizes and types are checked', async () => {
  const pat = await s.signIn('pat@example.com');
  const day = '2026-01-05';
  const refused = {
    'title is empty': op('task.add', { task: { id: 'a', title: ' ' } }), 'over 1,000 characters': op('task.add', { task: { id: 'a', title: 'x'.repeat(1001) } }),
    'task.done must be true or false': op('task.add', { task: { id: 'a', title: 'x', done: 'yes' } }), 'patch.list must be one of': op('task.update', { id: 'a', patch: { list: 'other' } }),
    'ids must be a list': op('task.order', { ids: 'a' }), 'ids has over 5,000': op('task.order', { ids: Array(5001).fill('a') }), 'day must be a date': op('focus.session', { day: 'constructor' }),
    'seconds must be a number': op('focus.log', { day, seconds: 1e9 }), 'kind must be one of': op('widgets.set', { kind: '__proto__', items: [] }),
    'over 60 entries': op('widgets.set', { kind: 'clocks', items: Array(61).fill({ id: 'c', label: 'x', tz: 'UTC' }) }), 'items[0].label must be text': op('widgets.set', { kind: 'metrics', items: [{ id: 'm', value: 1 }] }),
    'value is over 10,000': op('card.event', { cardId: 'c', eventType: 'reply', value: 'x'.repeat(10_001) }), 'no op called hasOwnProperty': op('hasOwnProperty'), 'note.text must be text': op('note.add', { note: { id: 'n' } }),
    'patch must be an object': op('card.data', { cardId: 'c', patch: ['x'] }), 'patch has over 50': op('card.data', { cardId: 'c', patch: Object.fromEntries(Array.from({ length: 51 }, (_, i) => [`k${i}`, 1])) }),
    'box.x must be a number': op('card.place', { cardId: 'c', box: { x: 3 } }), 'report.width must be a number': op('card.report', { cardId: 'c', report: { width: 'wide', height: 1, problems: [] } }), 'version must be a number': op('design.report', { id: 'd', version: 0, tries: [] }),
  };
  const res = await s.sendOps(pat, [...Object.values(refused), op('task.add', { task: { ...task('Fine', 'fine'), html: '<b>', __proto__x: 1 }, extra: 1 })]);
  Object.keys(refused).forEach((why, i) => { assert.equal(res.body.results[i].status, 'rejected', why); assert.ok(res.body.results[i].error.includes(why), `${why}: ${res.body.results[i].error}`); });
  assert.deepEqual(Object.keys(res.body.state.tasks[0]).sort(), ['createdAt', 'done', 'doneAt', 'id', 'list', 'source', 'title']);
  assert.equal((await s.sendOps(pat, [], { tab: 't', presence: { sound: 5 } })).status, 400);
});

test('a tool that fails half way saves nothing', async () => {
  const uma = await s.signIn('uma@example.com');
  const { key } = await s.agent(uma);
  const { rev } = (await s.sync(uma)).body;
  assert.equal((await s.tool(key, 'add_tasks', { tasks: [{ title: 'First' }, { title: '' }] })).status, 400);
  const now = (await s.sync(uma)).body;
  assert.equal(now.rev, rev);
  assert.deepEqual(now.state.tasks, []);
});

test('a schedule with no next time within a year runs once more and ends, and never blocks the dashboard', async () => {
  const lea = await s.signIn('lea@example.com');
  const { rows: [{ state }] } = await s.db.query('select state from dashboards where user_id = $1', [lea.id]);
  state.schedules = [{ id: 'leap', cron: '0 0 30 2 *', agent: 'A', do: { type: 'task', title: 'Rare' }, nextRun: new Date(Date.now() - 1000).toISOString(), runs: 0 }];
  await s.db.query('update dashboards set state = $2::jsonb, next_run = now() where user_id = $1', [lea.id, JSON.stringify(state)]);
  const { body } = await s.sync(lea, { tab: 'a', tz: 'Asia/Tokyo' });
  assert.deepEqual(body.state.tasks.map((t) => t.title), ['Rare']);
  assert.deepEqual(body.state.schedules, []);
  assert.equal(body.state.timeZone, 'Asia/Tokyo');
});

test('concurrent tabs and agents: no write is lost', async () => {
  const kim = await s.signIn('kim@example.com');
  const a = await s.agent(kim, 'full', 'One');
  const b = await s.agent(kim, 'full', 'Two');
  const work = [];
  for (let i = 0; i < 12; i++) {
    work.push(s.sendOps(kim, [op('task.add', { task: task(`tab ${i}`) })]));
    work.push(s.tool(a.key, 'add_tasks', { tasks: [{ title: `one ${i}` }] }));
    work.push(s.mcp(b.key, 'tools/call', { name: 'add_tasks', arguments: { tasks: [{ title: `two ${i}` }] } }));
  }
  const done = await Promise.all(work);
  assert.ok(done.every((r) => r.status === 200), done.find((r) => r.status !== 200)?.text);
  const { body } = await s.sync(kim);
  assert.equal(body.state.tasks.length, 36);
  assert.equal(new Set(body.state.tasks.map((t) => t.title)).size, 36);
  assert.equal(body.rev, 1 + 36, 'one revision per change');
});

test('commands: reach open tabs once each, and never run late in a tab that just opened', async () => {
  const kai = await s.signIn('kai@example.com');
  const { key } = await s.agent(kai);
  assert.match((await s.tool(key, 'start_focus', { minutes: 10 })).body.result, /No dashboard is open/);
  const t1 = (await s.sync(kai, { tab: 'one' })).body;
  const t2 = (await s.sync(kai, { tab: 'two' })).body;
  assert.match((await s.tool(key, 'start_focus', { minutes: 25 })).body.result, /Sent to 2 open dashboards/);
  for (const [tab, t] of [['one', t1], ['two', t2]]) {
    const got = (await s.sync(kai, { tab, rev: t.rev, seq: t.seq })).body;
    assert.equal(got.changed, false);
    assert.deepEqual(got.commands, [{ seq: 1, type: 'focus.start', minutes: 25 }]);
    assert.deepEqual((await s.sync(kai, { tab, rev: got.rev, seq: got.seq })).body.commands, []);
  }
  const late = (await s.sync(kai, { tab: 'three' })).body;
  assert.deepEqual(late.commands, []);
  assert.equal(late.seq, 1);
  await s.db.query(`update commands set expires_at = now() - interval '1 second'`);
  assert.deepEqual((await s.sync(kai, { tab: 'one', rev: t1.rev, seq: 0 })).body.commands, [], 'an old command is dropped');
});

test('polling: faster for a while after an agent did something', async () => {
  const lee = await s.signIn('lee@example.com');
  assert.equal((await s.sync(lee)).body.poll.visible, 15_000);
  const { key } = await s.agent(lee, 'read');
  await s.tool(key, 'get_dashboard');
  assert.equal((await s.sync(lee)).body.poll.visible, 3000);
});

test('presence, layout and calendar from a tab are what agents read', async () => {
  const { key } = await s.agent(sam, 'full', 'Reader');
  const soon = Date.now() + 3_600_000;
  assert.match((await s.tool(key, 'get_calendar')).body.result, /No calendar is connected/);
  const res = await s.sendOps(sam, [], {
    tab: 'tab-1', presence: { focusMode: true, timer: { running: true }, sound: 'rain' }, layout: { 'show.clock': true },
    calendar: { events: [{ title: 'Later', start: soon + 1000, end: soon + 5000 }, { title: 'Standup', start: soon, end: soon + 900_000, link: 'javascript:alert(1)' }, { title: 'broken' }, null] },
  });
  assert.equal(res.status, 200, res.text);
  assert.deepEqual(res.body.results, []);
  const d = JSON.parse((await s.tool(key, 'get_dashboard')).body.result);
  assert.deepEqual(d.dashboard, { open: true, focusMode: true, timer: { running: true }, sound: 'rain' });
  assert.deepEqual(d.upcoming.map((e) => e.title), ['Standup', 'Later']);
  assert.ok(!d.upcoming[0].link, 'only https links are kept');
  assert.deepEqual(JSON.parse((await s.tool(key, 'get_layout')).body.result).now, { 'show.clock': true });
  await s.sendOps(sam, [], { calendar: null });
  assert.match((await s.tool(key, 'get_calendar')).body.result, /No calendar is connected/);
});

test('time zone: a tab that moves changes it, a tab that stayed does not change it back', async () => {
  await s.sync(sam, { tab: 'tab-1', tz: 'America/New_York' });
  await s.sync(sam, { tab: 'travel', tz: 'Asia/Tokyo' });
  assert.equal((await s.sync(sam, { tab: 'tab-1', tz: 'America/New_York' })).body.state.timeZone, 'Asia/Tokyo');
  assert.equal((await s.sync(sam, { tab: 'tab-1', tz: 'Europe/Paris' })).body.state.timeZone, 'Europe/Paris');
  assert.equal((await s.db.query('select time_zone from users where id = $1', [sam.id])).rows[0].time_zone, 'Europe/Paris');
});

test('schedules, card expiry and views run when next asked after they are due', async () => {
  const mo = await s.signIn('mo@example.com');
  const { key } = await s.agent(mo);
  assert.equal((await s.tool(key, 'schedule', { at: new Date(Date.now() + 400).toISOString(), do: { type: 'task', title: 'From a schedule' } })).status, 200);
  await s.tool(key, 'put_card', { card: { id: 'brief', text: 'hi', expiresAt: new Date(Date.now() + 400).toISOString() } });
  await s.tool(key, 'show_view', { id: 'v', layout: 'single', cards: ['brief'], minutes: 60 });
  const early = (await s.sync(mo, { tab: 'a' })).body;
  assert.equal(early.state.tasks.length, 0);
  assert.equal(early.state.view.id, 'v');
  await new Promise((r) => { setTimeout(r, 600); });
  const all = await Promise.all([1, 2, 3].map(() => s.sync(mo, { tab: 'a', rev: early.rev, seq: early.seq })));
  for (const { body } of all) {
    assert.deepEqual(body.state.tasks.map((t) => t.title), ['From a schedule'], 'run once, however many ask');
    assert.deepEqual(body.state.cards, []);
    assert.equal(body.state.view, null);
  }
  const { rows: [d] } = await s.db.query('select next_run from dashboards where user_id = $1', [mo.id]);
  assert.equal(d.next_run, null, 'nothing else is due');
});

test('a schedule due while a read-only tool is called runs first', async () => {
  const ana = await s.signIn('ana@example.com');
  const { key } = await s.agent(ana);
  await s.tool(key, 'schedule', { at: new Date(Date.now() - 1000).toISOString(), do: { type: 'task', title: 'Due' } });
  assert.match((await s.tool(key, 'list_tasks')).body.result, /Due/);
});

test('a routine nobody picks up is marked overdue', async () => {
  const bo = await s.signIn('bo@example.com');
  const { key } = await s.agent(bo, 'show');
  await s.tool(key, 'set_routine', { items: [{ id: 'm', when: '*/5 * * * *', what: 'Look' }] });
  const { rows: [d] } = await s.db.query('select next_run, state from dashboards where user_id = $1', [bo.id]);
  const wait = new Date(d.next_run) - Date.now();
  assert.ok(wait > 2 * 3_600_000 && wait < 2.2 * 3_600_000, 'looked at again when it would be overdue');
  const old = Date.now() - 3 * 3_600_000;
  d.state.routine.items[0].createdAt = old; d.state.routine.lastCheckIn = 0;
  await s.db.query('update dashboards set state = $2::jsonb, next_run = now() where user_id = $1', [bo.id, JSON.stringify(d.state)]);
  assert.ok((await s.sync(bo)).body.state.routine.staleSince > 0);
  assert.equal((await s.db.query('select next_run from dashboards where user_id = $1', [bo.id])).rows[0].next_run, null, 'and not asked about again and again');
});

test('size: a full dashboard refuses more, still lets things go, and says so plainly', async () => {
  const big = await s.signIn('big@example.com');
  const notes = Array.from({ length: 5 }, (_, i) => op('note.add', { note: { id: `n${i}`, text: 'x'.repeat(190_000) } }));
  assert.equal((await s.sendOps(big, notes)).status, 200);
  const more = notes.map((o, i) => op('note.add', { note: { id: `m${i}`, text: 'y'.repeat(190_000) } }));
  assert.equal((await s.sendOps(big, more)).status, 200);
  const last = op('note.add', { note: { id: 'z', text: 'z'.repeat(190_000) } });
  const full = await s.sendOps(big, [last]);
  assert.equal(full.status, 413);
  assert.equal(full.body.code, 'dashboard_full');
  assert.match(full.body.error, /full \(2 MB\)/);
  const { key } = await s.agent(big);
  assert.equal((await s.tool(key, 'add_note', { text: 'w'.repeat(120_000) })).status, 413);
  assert.equal((await s.sendOps(big, [op('note.delete', { id: 'n0' })])).status, 200);
  const retry = await s.sendOps(big, [last]);
  assert.equal(retry.body.results[0].status, 'applied', 'a refused batch can be sent again');
  assert.equal((await s.call('POST', '/v1/ops', { token: big.token, raw: `{"x":"${'a'.repeat(1_000_001)}"}` })).status, 413);
});

test('text Postgres cannot store is cleaned, not refused', async () => {
  const { key } = await s.agent(sam, 'full', 'Odd');
  const res = await s.tool(key, 'add_note', { text: 'a\u0000b \ud800 ok' });
  assert.equal(res.status, 200, res.text);
  assert.ok((await s.sync(sam)).body.state.notes.some((n) => /^ab . ok$/u.test(n.text)));
});

test('import: a first sign-in merges without losing or doubling, a backup replaces', async () => {
  const ivy = await s.signIn('ivy@example.com');
  await s.sendOps(ivy, [op('task.add', { task: task('Here', 'h') }), op('widgets.set', { kind: 'clocks', items: [{ id: 'c1', label: 'Tokyo', tz: 'Asia/Tokyo' }] })]);
  const data = {
    tasks: [task('Here, older', 'h'), task('There', 'th'), { bad: 1 }], notes: [{ id: 'n', text: 'Mine', updatedAt: 5 }], goal: { text: 'Go', date: '2026-01-01', done: false },
    focusLog: { '2026-01-01': 60, junk: 4 }, widgets: { clocks: [{ id: 'c9', label: 'Tokyo', tz: 'Asia/Tokyo' }, { id: 'c2', label: 'Rome', tz: 'Europe/Rome' }] },
    wishes: { text: 'Calm' }, cards: [{ kind: 'html' }],
  };
  const send = (body) => s.call('POST', '/v1/import', { token: ivy.token, body });
  await send({ mode: 'merge', data });
  const { body: { state } } = await send({ mode: 'merge', data });
  assert.deepEqual(state.tasks.map((t) => t.title), ['Here', 'There']);
  assert.deepEqual(state.widgets.clocks.map((c) => c.label), ['Tokyo', 'Rome']);
  assert.deepEqual(state.focusLog, { '2026-01-01': 60 });
  assert.equal(state.wishes.text, 'Calm');
  assert.deepEqual(state.cards, []);
  const back = (await send({ mode: 'replace', data: { tasks: [task('Only', 'o')] } })).body.state;
  assert.deepEqual(back.tasks.map((t) => t.title), ['Only']);
  assert.equal(back.notes.length, 1, 'kinds the backup lacks stay');
  assert.equal((await send({ mode: 'other', data })).status, 400);
  assert.equal((await send({ mode: 'merge', data: [] })).status, 400);
});

test('someone who ran their own server brings what their agents made', async () => {
  const mia = await s.signIn('mia@example.com');
  const send = async (data, mode = 'merge') => (await s.call('POST', '/v1/import', { token: mia.token, body: { mode, data } })).body.state;
  const data = {
    top: { items: [{ id: 'x', title: 'Send the brief', why: 'Due today', done: true }, { id: 'y', title: 'Call the bank', done: false }], source: 'claude' },
    cards: [{ id: 'plan', kind: 'text', title: 'Plan', text: 'Slow start', agent: 'Claude', owner: 'claude-code', evil: 1 }, { id: 'odd', kind: 'spaceship' }, { id: 'old', text: 'Gone', expiresAt: '2020-01-01T00:00:00Z' }],
    schedules: [{ id: 's1', name: 'Stretch', cron: '0 15 * * *', do: { type: 'message', text: 'Stretch' }, agent: 'Claude' }, { id: 's2', cron: 'nonsense', do: { type: 'message' } }],
    transit: { title: 'Shuttle', stop: 'Library', source: 'Claude', departures: [{ id: 'd1', route: '4', headsign: 'Depot', at: new Date(Date.now() + 600_000).toISOString() }] },
    routine: { owner: 'Claude', items: [{ id: 'am', when: '30 7 * * 1-5', what: 'Morning update' }, { id: 'pm', when: '0 18 * * *', what: 'Wrap-up', enabled: false }, { id: 'bad', when: 'whenever', what: 'Never' }] },
  };
  await send(data);
  const state = await send(data);
  assert.deepEqual(state.top.items.map((t) => [t.title, t.done]), [['Send the brief', true], ['Call the bank', false]]);
  assert.deepEqual(state.cards.filter((c) => c.id !== 'old').map((c) => [c.id, c.agent, c.owner, c.evil]), [['plan', 'Claude', 'claude-code', undefined]]);
  assert.deepEqual(state.schedules.map((x) => [x.id, x.name]), [['s1', 'Stretch']]);
  assert.deepEqual([state.transit.stop, state.transit.source, state.transit.departures.length], ['Library', 'Claude', 1]);
  assert.equal(state.routine.owner, 'Claude');
  assert.deepEqual(state.routine.items.map((it) => [it.id, it.enabled]), [['am', true], ['pm', false]]);
  const later = await send({ cards: [{ id: 'plan', text: 'Older words' }], routine: { owner: 'Other', items: [{ id: 'z', when: '0 9 * * *', what: 'Else' }] } });
  assert.equal(later.cards.find((c) => c.id === 'plan').text, 'Slow start');
  assert.equal(later.routine.owner, 'Claude');
  // Designs: first as a browser has them (html only for those in use), then whole, from the server they were on.
  const jar = { id: 'jar', description: 'A jar', agent: 'Claude', version: 4, html: '<p>Jar</p>' };
  const cards = [{ id: 'j', kind: 'design', design: 'jar', data: { n: 1 }, place: 'panel' }, { id: 'w', kind: 'design', design: 'no-such-design', data: {} }];
  const designed = await send({ cards, designs: [jar, { id: 'unused', description: 'No html' }], spots: { j: { x: 0.5, y: 0.2, w: 300, at: 5 }, nobody: { x: 1 }, plan: { x: 9 } } });
  assert.deepEqual(designed.designs.map((d) => [d.id, d.html, d.agent]), [['jar', '<p>Jar</p>', 'Claude']]);
  assert.deepEqual([designed.cards.some((c) => c.id === 'j'), designed.cards.some((c) => c.id === 'w')], [true, false]);
  assert.deepEqual([Object.keys(designed.spots), designed.spots.j.x], [['j'], 0.5]);
  const { key } = await s.agent(mia, 'full', 'Claude');
  const shape = async () => JSON.parse((await s.tool(key, 'get_design', { id: 'jar' })).body.result);
  await send({ designs: [{ ...jar, shape: { n: 'number' }, sample: { n: 2 } }] });
  assert.deepEqual([(await shape()).shape, (await shape()).sample], [{ n: 'number' }, { n: 2 }]);
  await send({ designs: [{ ...jar, shape: 'Else', html: '<p>Else</p>' }], spots: { j: { x: 1 } } });
  assert.deepEqual([(await shape()).html, (await s.sync(mia)).body.state.spots.j.x], ['<p>Jar</p>', 0.5], 'what is here stays');
  assert.equal((await send({ cards: [{ id: 'new', text: 'Hi' }] }, 'replace')).cards.some((c) => c.id === 'new'), false, 'a backup never brings cards back');
});
