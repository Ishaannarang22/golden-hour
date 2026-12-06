import test from 'node:test';
import assert from 'node:assert/strict';
import { TOOLS, SYNCED_KEYS, applyClientOp, callTool, createState, displayAgent, ops, publicState, runSchedule, sourceFor, summary } from '../../core/dashboard.mjs';
import { dayIn } from '../../core/time.mjs';

// An in-memory ctx like the bridge and the cloud build, with knobs for open tabs, presence and calendar.
function ctx({ tabs = 1, state = createState(), timeZone = 'UTC', calendar = { events: [], asOf: Date.now() }, presence = null, agent = 'Tester', source = 'ai' } = {}) {
  const c = {
    state, timeZone, agent, source, guide: 'GUIDE TEXT',
    commits: 0,
    sent: [],
    commit() { c.commits += 1; },
    command(cmd) {
      if (!tabs) return 'No dashboard is open right now, so nothing happened on screen. Open a new tab to see it.';
      c.sent.push(cmd);
      return `Sent to ${tabs} open dashboard${tabs > 1 ? 's' : ''}.`;
    },
    tabsOpen: () => tabs,
    presence: () => presence,
    calendar: async () => calendar,
  };
  return c;
}

test('every tool has a title and all three hints', () => {
  for (const t of TOOLS) {
    assert.ok(t.title, t.name);
    for (const k of ['readOnlyHint', 'destructiveHint', 'openWorldHint']) assert.equal(typeof t.annotations[k], 'boolean', `${t.name}.${k}`);
  }
  const by = Object.fromEntries(TOOLS.map((t) => [t.name, t.annotations]));
  assert.equal(by.get_events.readOnlyHint, false);
  for (const n of ['delete_task', 'clear_completed', 'remove_card', 'cancel_schedule']) assert.equal(by[n].destructiveHint, true);
  for (const n of ['get_guide', 'list_cards', 'list_schedules', 'get_dashboard', 'list_tasks', 'get_calendar', 'list_notes']) assert.equal(by[n].readOnlyHint, true);
  assert.deepEqual(TOOLS.filter((t) => t.annotations.openWorldHint).map((t) => t.name), ['play_spotify']);
});

test('applyClientOp ignores a repeated opId', () => {
  const s = createState();
  const op = { type: 'focus.log', day: '2026-12-01', seconds: 600, opId: 'x1', at: Date.now() };
  assert.equal(applyClientOp(s, op, { timeZone: 'UTC' }), true);
  assert.equal(applyClientOp(s, op, { timeZone: 'UTC' }), false);
  assert.equal(s.focusLog['2026-12-01'], 600);
});

test('applyClientOp refuses ops with a bad shape and leaves the state alone', async () => {
  const s = createState();
  const tz = { timeZone: 'UTC' };
  const bad = [
    { type: 'widgets.set', kind: 'metrics', items: 'nope' },
    { type: 'widgets.set', kind: 'metrics', items: [{ id: 'm1', value: '3' }] },          // a metric needs a label
    { type: 'widgets.set', kind: 'countdowns', items: [{ title: 'No id' }] },
    { type: 'widgets.set', kind: 'gauges', items: [] },
    { type: 'task.add', task: { id: 't1', title: 42 } },
    { type: 'task.add', task: { title: 'No id' } },
    { type: 'task.add' },
    { type: 'task.update', id: 't1', patch: 'done' },
    { type: 'task.order', ids: 'a,b' },
    { type: 'note.add', note: { id: 'n1', text: { rich: true } } },
    { type: 'note.update', id: 'n1', text: null },
    { type: 'focus.log', day: '2026-12-01', seconds: 'lots' },
    { type: 'focus.session', day: 7 },
  ];
  const before = JSON.stringify(s);
  for (const op of bad) assert.throws(() => applyClientOp(s, { ...op, opId: `bad-${op.type}` }, tz), /Bad|Unknown/, JSON.stringify(op));
  assert.equal(JSON.stringify(s), before);
  // Good ops still apply, and the tools that read widgets and tasks keep working.
  applyClientOp(s, { type: 'widgets.set', kind: 'metrics', items: [{ id: 'm1', label: 'MRR', value: '3' }], opId: 'w1' }, tz);
  applyClientOp(s, { type: 'task.add', task: { id: 't1', title: 'Write', done: false, list: 'today' }, opId: 'a1' }, tz);
  const c = ctx({ state: s });
  assert.equal(await callTool('set_metric', { label: 'mrr', value: '4' }, c), 'mrr is now 4.');
  assert.match(await callTool('add_countdown', { title: 'Launch', date: '2027-01-01' }, c), /Counting down/);
  assert.match(await callTool('complete_task', { task: 'write' }, c), /Marked "Write" done/);
});

test("goal date follows the user's time zone and the op's time", () => {
  const s = createState();
  applyClientOp(s, { type: 'goal.set', text: 'Ship', opId: 'g', at: Date.UTC(2026, 11, 2, 4, 30) }, { timeZone: 'America/New_York' });
  assert.equal(s.goal.date, '2026-12-01');
});

test('tab commands with no tab open say so and do not throw', async () => {
  for (const name of ['start_focus', 'play_sound', 'next_photo', 'show_message', 'show_today_board']) {
    assert.match(await callTool(name, { scene: 'rain', text: 'hi' }, ctx({ tabs: 0 })), /No dashboard is open/);
  }
});

test('get_calendar reports how old the snapshot is', async () => {
  assert.match(await callTool('get_calendar', {}, ctx({ calendar: { events: [], asOf: null } })), /No calendar has been shared/);
});

test('get_calendar returns the snapshot time and upcoming events only', async () => {
  const now = Date.now();
  const calendar = { asOf: now - 60_000, events: [
    { title: 'Past', start: now - 7200_000, end: now - 3600_000, allDay: false, calendar: 'Work' },
    { title: 'Standup', start: now + 3600_000, end: now + 5400_000, allDay: false, link: 'https://meet.example/x', calendar: 'Work' },
    { title: 'Far', start: now + 5 * 86_400_000, end: now + 5 * 86_400_000 + 3600_000, allDay: false, calendar: 'Work' },
  ] };
  const out = JSON.parse(await callTool('get_calendar', { days: 2 }, ctx({ calendar })));
  assert.equal(out.asOf, new Date(now - 60_000).toISOString());
  assert.deepEqual(out.events.map((e) => e.title), ['Standup']);
  assert.equal(out.events[0].start, new Date(now + 3600_000).toISOString());
  assert.equal(out.events[0].link, 'https://meet.example/x');
});

test('tab commands with a tab open are sent', async () => {
  const c = ctx({ tabs: 2 });
  assert.equal(await callTool('play_sound', { scene: 'rain' }, c), 'Sent to 2 open dashboards.');
  assert.deepEqual(c.sent, [{ type: 'sound.play', scene: 'rain' }]);
});

test('task tools keep the bridge wording and commit', async () => {
  const c = ctx({ source: 'claude' });
  assert.equal(await callTool('add_tasks', { tasks: [{ title: 'Write tests' }, { title: 'Later', list: 'inbox' }] }, c), 'Added 2 tasks: "Write tests", "Later".');
  assert.equal(c.state.tasks[0].source, 'claude');
  assert.equal(c.state.tasks[1].list, 'inbox');
  assert.equal(await callTool('complete_task', { task: 'write' }, c), 'Marked "Write tests" done.');
  await assert.rejects(callTool('complete_task', { task: 'nope' }, c), /No task matching "nope"/);
  assert.equal(await callTool('clear_completed', {}, c), 'Cleared 1 completed task.');
  assert.equal(c.commits, 3);
  await assert.rejects(callTool('no_such_tool', {}, c), /Unknown tool no_such_tool/);
});

test("main goal and the dashboard summary use the user's today", async () => {
  const tz = 'Pacific/Kiritimati'; // UTC+14, so its date usually differs from the machine's
  const c = ctx({ timeZone: tz, tabs: 0 });
  await callTool('set_main_goal', { text: 'Ship it' }, c);
  assert.equal(c.state.goal.date, dayIn(tz));
  assert.equal(await callTool('complete_main_goal', {}, c), 'Main goal "Ship it" marked done.');
  c.state.focusLog[dayIn(tz)] = 3900;
  const dash = JSON.parse(await callTool('get_dashboard', {}, c));
  assert.equal(dash.date, dayIn(tz));
  assert.deepEqual(dash.mainGoal, { text: 'Ship it', done: true });
  assert.equal(dash.focusedToday, '1h 5m');
  assert.deepEqual(dash.dashboard, { open: false });
});

test('summary reports presence and upcoming events from ctx.calendar', async () => {
  const now = Date.now();
  const presence = { focusMode: true, timer: { left: 300 }, sound: 'rain', photo: 'Big Sur', at: now };
  const calendar = { asOf: now, events: [{ title: 'Lunch', start: now + 60_000, end: now + 3600_000, allDay: false }] };
  const s = await summary(ctx({ presence, calendar }));
  assert.deepEqual(s.dashboard, { open: true, focusMode: true, timer: { left: 300 }, sound: 'rain', photo: 'Big Sur' });
  assert.deepEqual(s.upcoming.map((e) => e.title), ['Lunch']);
  assert.equal((await summary(ctx({ tabs: 1 }))).dashboard.open, true);
});

test('put_card says whether a tab will show it', async () => {
  assert.match(await callTool('put_card', { card: { id: 'a', title: 'Hi' } }, ctx({ tabs: 1 })), /^Placed card "Hi" \(id a, stack\)\. It is on screen now\.$/);
  assert.match(await callTool('put_card', { card: { id: 'a', title: 'Hi' } }, ctx({ tabs: 0 })), /No tab is open; the user will see it on their next new tab\./);
});

test("schedule computes the next run in the user's time zone", async () => {
  const c = ctx({ timeZone: 'America/New_York' });
  const out = await callTool('schedule', { name: 'Stretch', cron: '0 9 * * *', do: { type: 'message', text: 'Stretch' } }, c);
  assert.match(out, /^Scheduled Stretch \(id [\w-]+\)\. Next run .*9:00:00\sAM\.$/);
  const next = new Date(c.state.schedules[0].nextRun);
  assert.equal(new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: 'numeric', hourCycle: 'h23' }).format(next), '09');
  assert.equal(c.state.schedules[0].agent, 'Tester');
});

test('get_guide returns ctx.guide and list_cards filters by agent', async () => {
  const c = ctx({ agent: 'Claude' });
  assert.equal(await callTool('get_guide', {}, c), 'GUIDE TEXT');
  await callTool('put_card', { card: { id: 'mine', title: 'Mine' } }, c);
  await callTool('put_card', { card: { id: 'theirs', title: 'Theirs', agent: 'Friday' } }, c);
  assert.deepEqual(JSON.parse(await callTool('list_cards', { mine: true }, c)).map((x) => x.id), ['mine']);
});

test('applyClientOp applies the dashboard ops and remembers the last 500 opIds', () => {
  const s = createState();
  const tz = { timeZone: 'UTC' };
  applyClientOp(s, { type: 'task.add', task: { id: 't1', title: 'A', done: false, list: 'today' } }, tz);
  applyClientOp(s, { type: 'task.update', id: 't1', patch: { done: true } }, tz);
  assert.equal(s.tasks[0].done, true);
  applyClientOp(s, { type: 'task.update', id: 'gone', patch: { done: true } }, tz); // already deleted elsewhere
  applyClientOp(s, { type: 'note.add', note: { id: 'n1', text: 'x' } }, tz);
  applyClientOp(s, { type: 'widgets.set', kind: 'metrics', items: [{ id: 'm', label: 'MRR', value: '1' }] }, tz);
  assert.equal(s.notes.length, 1);
  assert.equal(s.widgets.metrics[0].label, 'MRR');
  assert.throws(() => applyClientOp(s, { type: 'bogus', opId: 'b' }, tz), /Unknown op bogus/);
  assert.equal(s.seenOps.includes('b'), false);
  for (let i = 0; i < 510; i++) applyClientOp(s, { type: 'focus.session', day: '2026-12-01', opId: `o${i}` }, tz);
  assert.equal(s.seenOps.length, 500);
  assert.equal(s.seenOps[0], 'o10');
  assert.equal(s.focusSessions['2026-12-01'], 510);
});

test('createState, publicState and SYNCED_KEYS', () => {
  const s = createState();
  assert.equal('calendarSources' in s, false);
  assert.deepEqual(s.cards, []);
  assert.deepEqual(s.events, []);
  assert.deepEqual(s.schedules, []);
  assert.deepEqual(s.seenOps, []);
  assert.deepEqual(s.top, { items: [], at: 0, source: '', finished: [] });
  assert.deepEqual(SYNCED_KEYS, ['tasks', 'goal', 'top', 'focusLog', 'focusSessions', 'widgets', 'notes', 'cards', 'schedules']);
  assert.deepEqual(Object.keys(publicState(s)).sort(), [...SYNCED_KEYS, 'updatedAt'].sort());
  s.top.finished.push({ title: 'Done', at: 1 });
  assert.deepEqual(publicState(s).top, { items: [], at: 0, source: '' }, 'the finished history stays on the server');
  assert.notEqual(createState().tasks, s.tasks);
});

test('sourceFor and displayAgent name the client', () => {
  assert.equal(sourceFor('openai-mcp'), 'chatgpt');
  assert.equal(sourceFor('codex-mcp-client'), 'chatgpt');
  assert.equal(sourceFor('claude-ai'), 'claude');
  assert.equal(sourceFor('Friday'), 'friday');
  assert.equal(sourceFor('curl'), 'ai');
  assert.equal(displayAgent('claude-ai'), 'Claude');
  assert.equal(displayAgent('openai-mcp'), 'ChatGPT');
  assert.equal(displayAgent('Bot'), 'Bot');
  assert.equal(displayAgent(''), 'Agent');
});

test('runSchedule places a card, adds a task, and sends or posts a message', () => {
  const c = ctx({ tabs: 1 });
  runSchedule(c.state, { id: 's1', agent: 'Claude', do: { type: 'card', card: { id: 'c1', title: 'Hello' } } }, c);
  assert.equal(c.state.cards[0].id, 'c1');
  assert.equal(c.state.cards[0].agent, 'Claude');

  runSchedule(c.state, { id: 's2', agent: 'Claude', do: { type: 'task', title: 'Water plants', list: 'inbox' } }, c);
  assert.deepEqual(c.state.tasks.map((t) => [t.title, t.list, t.source]), [['Water plants', 'inbox', 'ai']]);

  // With a tab open, a message is a notify command, cut to 160 characters.
  runSchedule(c.state, { id: 's3', name: 'Stretch', agent: 'Claude', do: { type: 'message', text: 'x'.repeat(200) } }, c);
  assert.deepEqual(c.sent, [{ type: 'notify', text: 'x'.repeat(160) }]);
  assert.equal(c.state.cards.length, 1);

  // With no tab open, it becomes a text card that expires in 12 hours.
  const none = ctx({ tabs: 0 });
  const before = Date.now();
  runSchedule(none.state, { id: 's4', name: 'Stretch', agent: 'Claude', do: { type: 'message', text: 'Time to stretch' } }, none);
  runSchedule(none.state, { id: 's5', agent: 'Claude', do: { type: 'message', text: 'No name' } }, none);
  const [card, unnamed] = none.state.cards;
  assert.equal(card.id, 'msg-s4');
  assert.equal(card.title, 'Stretch');
  assert.equal(card.kind, 'text');
  assert.equal(card.text, 'Time to stretch');
  assert.equal(card.agent, 'Claude');
  const ttl = Date.parse(card.expiresAt) - before;
  assert.ok(ttl >= 720 * 60_000 && ttl < 721 * 60_000, `ttl ${ttl}`);
  assert.equal(unnamed.title, 'Reminder');
  assert.equal(none.sent.length, 0);
  assert.equal(none.commits, 0, 'runSchedule leaves the commit to the caller');
});

// ---------------------------------------------------------------- top three
const titles = (...list) => list.map((title) => ({ title }));

test('setTop takes one to three titled tasks, trims and caps them, and says so otherwise', () => {
  const s = createState();
  const error = /^Error: Send one to three tasks, each with a title$/;
  assert.throws(() => ops.setTop(s, { tasks: [] }), error);
  assert.throws(() => ops.setTop(s, { tasks: titles('A', 'B', 'C', 'D') }), error);
  assert.throws(() => ops.setTop(s, { tasks: [{ title: '  ' }, { why: 'no title' }] }), error);
  assert.throws(() => ops.setTop(s, { tasks: 'A' }), error);
  assert.deepEqual(s.top.items, []);
  // Blank titles are dropped before counting, so four entries with one blank is fine.
  const items = ops.setTop(s, { tasks: [{ title: ` ${'t'.repeat(200)} `, why: 'w'.repeat(200) }, { title: '' }, { title: 'B' }, { title: 'C' }], source: 'claude' });
  assert.equal(items.length, 3);
  assert.equal(items[0].title.length, 140);
  assert.equal(items[0].why.length, 160);
  assert.equal(items[1].why, '');
  assert.deepEqual(items.map((t) => t.done), [false, false, false]);
  assert.equal(s.top.source, 'claude');
  assert.ok(Date.now() - s.top.at < 1000);
  assert.equal(ops.setTop(createState(), { tasks: titles('X') }).length, 1);
  assert.equal(createState().top.source, '');
  const d = createState();
  ops.setTop(d, { tasks: titles('X') });
  assert.equal(d.top.source, 'ai', 'source defaults to ai');
});

test('setTop keeps the id of a title that repeats, ignoring case and spaces', () => {
  const s = createState();
  const [a, b] = ops.setTop(s, { tasks: titles('Write the report', 'Call Sam') });
  const next = ops.setTop(s, { tasks: titles('call sam ', 'New one', 'WRITE THE REPORT') });
  assert.equal(next[0].id, b.id);
  assert.equal(next[2].id, a.id);
  assert.notEqual(next[1].id, a.id);
  assert.notEqual(next[1].id, b.id);
  assert.equal(next[0].title, 'call sam', 'the new wording shows');
});

test('topDone remembers finished titles, forgets unchecked ones and keeps the last 30', () => {
  const s = createState();
  const [a, b] = ops.setTop(s, { tasks: titles('A', 'B') });
  ops.topDone(s, { id: a.id });
  assert.equal(s.top.items[0].done, true, 'done defaults to true');
  assert.deepEqual(s.top.finished.map((f) => f.title), ['A']);
  ops.topDone(s, { id: a.id, done: true });
  assert.equal(s.top.finished.length, 1, 'checking twice adds it once');
  ops.topDone(s, { id: b.id, done: true });
  ops.topDone(s, { id: a.id, done: false });
  assert.equal(s.top.items[0].done, false);
  assert.deepEqual(s.top.finished.map((f) => f.title), ['B']);
  ops.topDone(s, { id: 'missing', done: true });
  assert.deepEqual(s.top.finished.map((f) => f.title), ['B']);
  for (let i = 0; i < 40; i++) {
    const [t] = ops.setTop(s, { tasks: titles(`T${i}`) });
    ops.topDone(s, { id: t.id, done: true });
  }
  assert.equal(s.top.finished.length, 30);
  assert.equal(s.top.finished[0].title, 'T10');
  assert.equal(s.top.finished.at(-1).title, 'T39');
});

test('a task checked off within a day stays checked when sent again, older ones do not', () => {
  const s = createState();
  const [a] = ops.setTop(s, { tasks: titles('Pay rent', 'Old') });
  ops.topDone(s, { id: a.id, done: true });
  s.top.finished.push({ title: 'Old', at: Date.now() - 86_400_001 });
  const next = ops.setTop(s, { tasks: titles('pay rent', 'Old', 'Fresh') });
  assert.deepEqual(next.map((t) => [t.title, t.done]), [['pay rent', true], ['Old', false], ['Fresh', false]]);
});

test('top.done through applyClientOp, once per opId', () => {
  const s = createState();
  const [a] = ops.setTop(s, { tasks: titles('A') });
  const tz = { timeZone: 'UTC' };
  assert.equal(applyClientOp(s, { type: 'top.done', id: a.id, done: true, opId: 'td1' }, tz), true);
  assert.equal(s.top.items[0].done, true);
  assert.deepEqual(s.top.finished.map((f) => f.title), ['A']);
  applyClientOp(s, { type: 'top.done', id: a.id, done: false, opId: 'td2' }, tz);
  assert.equal(s.top.items[0].done, false);
  assert.equal(applyClientOp(s, { type: 'top.done', id: a.id, done: true, opId: 'td2' }, tz), false);
  assert.equal(s.top.items[0].done, false);
});

test('set_top_tasks keeps main\'s schema, hints and wording, and the summary shows the top three', async () => {
  const tool = TOOLS.find((t) => t.name === 'set_top_tasks');
  assert.ok(tool.title);
  assert.deepEqual(tool.annotations, { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false });
  assert.equal(tool.description, "Replace the user's top three tasks in the center of the dashboard. Send up to three, most important first. Call get_dashboard first: finishedTopTasks lists what they already checked off.");
  assert.deepEqual(tool.inputSchema, { type: 'object', properties: { tasks: { type: 'array', minItems: 1, maxItems: 3, items: { type: 'object', properties: { title: { type: 'string', description: 'The task, under 60 characters, starting with a verb' }, why: { type: 'string', description: 'Optional: the deadline or reason, under 80 characters' } }, required: ['title'] } } }, required: ['tasks'] });

  const c = ctx({ source: 'chatgpt' });
  assert.equal(await callTool('set_top_tasks', { tasks: [{ title: 'A', why: 'Due 5pm' }, { title: 'B' }] }, c), 'Top three set: "A", "B".');
  assert.equal(c.commits, 1);
  assert.equal(c.state.top.source, 'chatgpt');
  ops.topDone(c.state, { id: c.state.top.items[0].id, done: true });
  const dash = JSON.parse(await callTool('get_dashboard', {}, c));
  assert.deepEqual(dash.topThree, [{ title: 'A', why: 'Due 5pm', done: true }, { title: 'B', why: '', done: false }]);
  assert.equal(dash.finishedTopTasks.length, 1);
  assert.equal(dash.finishedTopTasks[0].title, 'A');
  assert.equal(dash.finishedTopTasks[0].at, new Date(c.state.top.finished[0].at).toISOString());
  assert.equal(await callTool('set_top_tasks', { tasks: titles('a', 'C') }, c), 'Top three set: "a", "C". Already checked off, so send replacements: "a".');
  await assert.rejects(callTool('set_top_tasks', { tasks: [] }, c), /Send one to three tasks, each with a title/);
});
