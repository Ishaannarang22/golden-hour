// The agent tools and MCP over an in-memory host, and two people served side by side.
import test from 'node:test';
import assert from 'node:assert/strict';
import { AGENT_TOOLS, TOOLS, callTool, caller, displayAgent, sourceFor } from '../../core/tools.mjs';
import { applyClientOp, notePresence, publicState, runDue } from '../../core/dashboard.mjs';
import { handleMcp } from '../../core/mcp.mjs';
import { host } from './core-harness.mjs';

const rpc = (method, params = {}, id = 1) => ({ jsonrpc: '2.0', id, method, params });
const call = (name, args, id) => rpc('tools/call', { name, arguments: args }, id);
const said = (out) => out.result.content[0].text;

test('every tool has a title, a schema and all three hints', () => {
  for (const t of TOOLS) {
    assert.ok(t.title && t.description, t.name);
    assert.equal(t.inputSchema.type, 'object', t.name);
    for (const k of ['readOnlyHint', 'destructiveHint', 'openWorldHint']) assert.equal(typeof t.annotations[k], 'boolean', `${t.name}.${k}`);
  }
  const where = (k) => TOOLS.filter((t) => t.annotations[k]).map((t) => t.name).sort();
  assert.deepEqual(where('readOnlyHint'), ['find_bus_stops', 'get_calendar', 'get_dashboard', 'get_design', 'get_guide', 'get_layout', 'list_cards', 'list_designs', 'list_notes', 'list_schedules', 'list_tasks']);
  assert.deepEqual(where('destructiveHint'), ['cancel_schedule', 'clear_completed', 'delete_design', 'delete_task', 'remove_card']);
  assert.deepEqual(where('openWorldHint'), ['find_bus_stops', 'play_spotify']);
  assert.equal(new Set(TOOLS.map((t) => t.name)).size, TOOLS.length);
  for (const n of AGENT_TOOLS) assert.ok(TOOLS.some((t) => t.name === n), n);
});

test('every listed tool is handled', async () => {
  const real = globalThis.fetch;
  globalThis.fetch = async () => { throw new Error('offline'); };
  try {
    for (const t of TOOLS) await callTool(t.name, {}, host()).catch((e) => assert.doesNotMatch(e.message, /Unknown tool/, t.name));
  } finally { globalThis.fetch = real; }
  await assert.rejects(callTool('no_such_tool', {}, host()), /Unknown tool no_such_tool/);
});

test('who is calling', () => {
  assert.deepEqual(['openai-mcp', 'codex-mcp-client', 'claude-ai', 'Friday', 'curl'].map(sourceFor), ['chatgpt', 'chatgpt', 'claude', 'friday', 'ai']);
  assert.deepEqual(['openai-mcp', 'claude-ai', 'Dot', ''].map(displayAgent), ['ChatGPT', 'Claude', 'Dot', 'Agent']);
  assert.deepEqual(caller('claude-ai'), { agent: 'Claude', source: 'claude' });
});

test('check_in: settles first, hands out due items and events once, and saves without marking a change', async () => {
  const c = host({ client: 'Dot', timeZone: 'America/Los_Angeles' });
  applyClientOp(c.state, { type: 'wishes.set', text: 'Mornings' });
  await callTool('put_card', { card: { id: 'a', title: 'A' } }, c);
  assert.equal(await callTool('set_routine', { items: [{ id: 'm', when: '* * * * *', what: 'Look' }] }, c), 'Routine saved with 1 item. You keep it now; check_in hands you what is due.');
  await callTool('show_view', { id: 'v', layout: 'single', cards: ['a'] }, c);
  c.state.view.until = new Date(Date.now() - 1000).toISOString();
  c.state.routine.items[0].createdAt = Date.now() - 2 * 3_600_000;
  c.state.updatedAt = 5;
  const first = JSON.parse(await callTool('check_in', {}, c));
  assert.equal(first.view, null);
  assert.deepEqual(first.events.map((e) => [e.type, e.by]), [['view-ended', 'time']]);
  assert.deepEqual(first.due.map((d) => [d.id, d.late]), [['m', true]]);
  assert.equal(first.now.timeZone, 'America/Los_Angeles');
  assert.equal(first.wishes.changed, true);
  assert.equal(first.dashboard.cards.length, 1);
  assert.equal(c.state.updatedAt, 5);
  const second = JSON.parse(await callTool('check_in', {}, c));
  assert.deepEqual([second.events, second.wishes.changed], [[], false]);
});

test('set_routine says what the person paused or deleted', async () => {
  const c = host({ client: 'Dot' });
  const items = [{ id: 'a', when: '0 8 * * *', what: 'A' }, { id: 'b', when: '0 9 * * *', what: 'B' }];
  await callTool('set_routine', { items }, c);
  applyClientOp(c.state, { type: 'routine.pause', id: 'a', enabled: false });
  applyClientOp(c.state, { type: 'routine.delete', id: 'b' });
  assert.match(await callTool('set_routine', { items }, c), /with 1 item\..* Still paused by the person: a\. Left out because the person deleted them: b\.$/);
});

test('cards and views say whether they are on screen, in the person\'s time', async () => {
  const c = host({ timeZone: 'America/New_York' });
  assert.equal(await callTool('put_card', { card: { id: 'a', title: 'Hi', kind: 'table', columns: ['x'], rows: [['1']] } }, c), 'Placed card "Hi" (id a, stack). It is on screen now.');
  const until = new Date(Date.now() + 3_600_000);
  const time = until.toLocaleTimeString('en-US', { timeZone: 'America/New_York', hour: 'numeric', minute: '2-digit' });
  assert.equal(await callTool('show_view', { title: 'Morning', layout: 'single', cards: ['a'], until: until.toISOString() }, c), `Showing view "Morning" (single, 1 card) until ${time}. It is on screen now.`);
  assert.equal(await callTool('clear_view', {}, c), 'The view ended. The usual dashboard is back.');
  assert.equal(await callTool('clear_view', {}, c), 'No view is showing.');
  c.tabs = 0;
  assert.match(await callTool('put_card', { card: { id: 'a' } }, c), /^Updated .* No tab is open; the user will see it on their next new tab\.$/);
  await callTool('put_card', { card: { id: 'b', agent: 'Tester' } }, { ...c, agent: 'Friday' });
  assert.deepEqual(JSON.parse(await callTool('list_cards', { mine: true }, c)).map((x) => x.id), ['a'], 'mine goes by who put it, not the name it shows');
});

test('customize saves and sends only the new layout entry; get_layout reports the last one seen', async () => {
  const c = host({ client: 'claude-ai', tabs: 2, presence: notePresence(null, { layout: { clock24: false } }) });
  assert.equal(await callTool('customize', { changes: { 'show.agenda': true, 'bridge.token': 'x' } }, c), "Changed show.agenda on 2 open dashboards. Skipped: bridge.token can't be changed by an agent.");
  await callTool('customize', { changes: { clock24: true } }, c);
  assert.deepEqual(c.layouts, c.state.layout);
  assert.deepEqual([c.layouts[0].source, c.layouts[0].changes, c.commits], ['Claude', { 'show.agenda': true }, 0]);
  assert.ok(c.layouts[1].at > c.layouts[0].at, 'two changes in one millisecond stay in order');
  await assert.rejects(callTool('customize', { changes: { nope: 1 } }, c), /nope can't be changed/);
  const seen = JSON.parse(await callTool('get_layout', {}, c));
  assert.deepEqual(seen.now, { clock24: false });
  assert.match(seen.canChange['show.agenda'], /true or false/);
  assert.equal(JSON.parse(await callTool('get_layout', {}, host())).now, null);
});

test('find_bus_stops asks the host, for the agency given or the one the person has', async () => {
  const asked = [];
  const found = { agency: 'mbta', stops: [{ stop: '110', name: 'Main St' }] };
  const stops = async (q) => { asked.push(q); return q.query === 'zzzz' ? 'No stops match.' : found; };
  const at = (agency) => ({ layout: { values: { 'transit.agency': agency }, at: 1 } });
  assert.deepEqual(JSON.parse(await callTool('find_bus_stops', { query: 'main', agency: 'mbta' }, host({ stops, presence: at('cata') }))), found);
  assert.equal(await callTool('find_bus_stops', { query: 'zzzz' }, host({ stops, presence: at('cata') })), 'No stops match.');
  await callTool('find_bus_stops', { query: 'main' }, host({ stops }));
  const early = host({ stops });   // set by an agent before any dashboard reported
  await callTool('customize', { changes: { 'transit.agency': 'edmonton' } }, early);
  await callTool('find_bus_stops', { query: 'main' }, early);
  assert.deepEqual(asked.map((q) => q.agency), ['mbta', 'cata', undefined, 'edmonton']);
  assert.match(await callTool('find_bus_stops', { query: 'main' }, host()), /can't be searched from here/, 'a host without a stop search');
});

test('set_departures: checked, stamped with who and when, and sent to dashboards without the ones that left', async () => {
  const ctx = host({ client: 'Friday' });
  const at = (min) => new Date(Date.now() + min * 60_000).toISOString();
  const before = publicState(ctx.state).transit;
  assert.deepEqual(before, { title: '', stop: '', departures: [], updatedAt: 0, source: '' });
  const said = await callTool('set_departures', { title: 'Maple City', stop: 'Main St', source: 'Someone else', updatedAt: 5, departures: [
    { id: 'b', route: 10, headsign: 'Harbor', at: at(20), color: '#0066cc' }, { id: 'a', route: '10', headsign: 'Depot', at: at(5), scheduled: at(3), live: true },
    { id: 'gone', route: '10', at: at(-9) }, { id: 'bad', route: '10', at: 'soon' },
  ] }, ctx);
  assert.match(said, /^Saved 2 departures\. The bus panel may not be showing them: .*Skipped: departure 4: at must be an ISO time/);
  const { transit } = publicState(ctx.state);
  assert.deepEqual([transit.title, transit.stop, transit.source, transit.departures.map((d) => d.id)], ['Maple City', 'Main St', 'Friday', ['a', 'b']]);
  assert.ok(Date.now() - transit.updatedAt < 5000 && ctx.commits === 1);

  // Nothing usable changes nothing, an empty list clears.
  for (const [args, why] of [[{}, /departures must be an array/], [{ departures: 'soon' }, /must be an array/], [{ departures: [{ at: 'soon' }] }, /ISO time/], [{ departures: [{ route: '1', at: at(-5) }] }, /already left/]]) await assert.rejects(callTool('set_departures', args, ctx), why);
  assert.deepEqual([publicState(ctx.state).transit.departures.length, ctx.commits], [2, 1]);
  ctx.state.transit.departures[0].at = at(-1);
  assert.deepEqual(publicState(ctx.state).transit.departures.map((d) => d.id), ['b'], 'one that has left since is not sent again');
  assert.equal(await callTool('set_departures', { departures: [] }, ctx), 'Cleared the departures you sent.');
  assert.deepEqual(publicState(ctx.state).transit, before);

  const showing = host({ presence: { at: 1, layout: { at: 1, values: { 'show.transit': true, 'transit.agency': 'agent' } } } });
  assert.equal(await callTool('set_departures', { departures: [{ route: '1', at: at(5) }] }, showing), 'Saved 1 departure.');
  const many = Array.from({ length: 80 }, (_, i) => ({ id: i, route: '1', at: at(i + 1) }));
  assert.match(await callTool('set_departures', { departures: many }, showing), /Saved 60 departures\. Skipped: only the first 60/);
});

test('get_calendar: none connected, then only what has not ended', async () => {
  assert.match(await callTool('get_calendar', {}, host()), /^No calendar is connected/);
  const now = Date.now();
  const calendar = [{ title: 'Past', start: now - 7200_000, end: now - 3600_000, allDay: false }, { title: 'Standup', start: now + 3600_000, end: now + 5400_000, allDay: false, link: 'https://meet.example/x', calendar: 'Work' }];
  const c = host({ calendar });
  assert.deepEqual(JSON.parse(await callTool('get_calendar', { days: 2 }, c)), [{ title: 'Standup', start: new Date(now + 3600_000).toISOString(), end: new Date(now + 5400_000).toISOString(), allDay: false, link: 'https://meet.example/x', calendar: 'Work' }]);
  assert.deepEqual(JSON.parse(await callTool('get_dashboard', {}, c)).upcoming.map((e) => e.title), ['Standup']);
});

test('tasks, the top three, schedules and screen commands', async () => {
  const c = host({ client: 'claude-ai', timeZone: 'America/New_York' });
  assert.equal(await callTool('add_tasks', { tasks: [{ title: 'Write tests' }, { title: 'Later', list: 'inbox' }] }, c), 'Added 2 tasks: "Write tests", "Later".');
  assert.deepEqual(c.state.tasks.map((t) => [t.source, t.list]), [['claude', 'today'], ['claude', 'inbox']]);
  assert.equal(await callTool('complete_task', { task: 'write' }, c), 'Marked "Write tests" done.');
  await assert.rejects(callTool('complete_task', { task: 'nope' }, c), /No task matching "nope"/);
  assert.equal(await callTool('clear_completed', {}, c), 'Cleared 1 completed task.');
  await callTool('set_top_tasks', { tasks: [{ title: 'A', why: 'Due 5pm' }, { title: 'B' }] }, c);
  applyClientOp(c.state, { type: 'top.done', id: c.state.top.items[0].id, done: true });
  assert.equal(await callTool('set_top_tasks', { tasks: [{ title: 'a' }, { title: 'C' }] }, c), 'Top three set: "a", "C". Already checked off, so send replacements: "a".');
  assert.match(await callTool('schedule', { name: 'Stretch', cron: '0 9 * * *', do: { type: 'message', text: 'Stretch' } }, c), /^Scheduled Stretch \(id [\w-]+\)\. Next run .*9:00:00\sAM\.$/);
  assert.equal(await callTool('play_sound', { scene: 'rain' }, c), 'Sent to 1 open dashboard.');
  assert.deepEqual(c.sent, [{ type: 'sound.play', scene: 'rain' }]);
  c.tabs = 0;
  for (const name of ['start_focus', 'next_photo', 'show_message', 'show_today_board']) assert.match(await callTool(name, {}, c), /No dashboard is open/);
});

// ---------------------------------------------------------------- MCP
test('MCP: initialize names the client, whose calls then carry its name', async () => {
  const c = host({ client: '' });
  const session = { client: '' };
  const init = await handleMcp(rpc('initialize', { protocolVersion: '2025-06-18', clientInfo: { name: 'claude-ai' } }), session, c);
  assert.deepEqual([init.id, init.result.serverInfo.version, init.result.protocolVersion], [1, '9.9.9', '2025-06-18']);
  assert.match(init.result.instructions, /^Golden Hour is the user's new-tab dashboard/);
  assert.equal(session.client, 'claude-ai');
  assert.equal(said(await handleMcp(call('add_tasks', { tasks: [{ title: 'X' }] }), session, c)), 'Added 1 task: "X".');
  await handleMcp(call('put_card', { card: { id: 'a' } }), session, c);
  assert.deepEqual([c.state.tasks[0].source, c.state.cards[0].agent], ['claude', 'Claude']);
});

test('MCP: tools, resources, errors, notifications and batches in order', async () => {
  const c = host();
  const ask = (m) => handleMcp(m, { client: '' }, c);
  assert.deepEqual((await ask(rpc('tools/list'))).result.tools, TOOLS);
  assert.deepEqual((await ask(rpc('ping'))).result, {});
  assert.deepEqual((await ask(rpc('prompts/list'))).result, { prompts: [] });
  assert.deepEqual((await ask(rpc('resources/list'))).result.resources.map((r) => r.uri), ['golden-hour://guide', 'golden-hour://design-kit.css']);
  assert.equal((await ask(rpc('resources/read', { uri: 'golden-hour://guide' }))).result.contents[0].text, 'GUIDE TEXT');
  assert.equal((await ask(rpc('resources/read', { uri: 'golden-hour://design-kit.css' }))).result.contents[0].text, '.kit {}');
  assert.equal((await ask(rpc('resources/read', { uri: 'golden-hour://nope' }))).error.code, -32602);
  assert.equal((await ask(rpc('bogus/method'))).error.code, -32601);
  const failed = await ask(call('complete_task', { task: 'nope' }));
  assert.equal(failed.result.isError, true);
  const note = { jsonrpc: '2.0', method: 'notifications/initialized' };
  assert.equal(await ask(note), null);
  assert.equal(await ask([note]), null);
  const batch = await ask([call('put_card', { card: { id: 'z' } }, 1), note, call('show_view', { layout: 'single', cards: ['z'] }, 2)]);
  assert.deepEqual(batch.map((m) => m.id), [1, 2]);
  assert.match(said(batch[1]), /^Showing view/);
});

// ---------------------------------------------------------------- two people
test('two people served in turns, and at the same time, never see or change each other', async () => {
  // Every host function takes a different time, so calls for the two really do overlap.
  const slow = (fn, ms) => async (...a) => { await new Promise((r) => setTimeout(r, ms)); return fn(...a); };
  const person = (name, tz, tabs, ms) => {
    const c = host({ client: '', tabs, timeZone: tz, presence: notePresence(null, { photo: `${name} photo`, layout: { name } }), calendar: [{ title: `${name} event`, start: Date.now() + 60_000, end: Date.now() + 120_000 }] });
    for (const k of ['commit', 'command', 'tabsOpen', 'presence', 'calendar']) c[k] = slow(c[k], ms);
    return { name, c, session: { client: '' }, id: 0 };
  };
  const sam = person('Sam', 'America/Los_Angeles', 1, 1);
  const kai = person('Kai', 'Asia/Kolkata', 0, 3);
  const both = [sam, kai];
  const use = async (p, name, args) => { const out = await handleMcp(call(name, args, ++p.id), p.session, p.c); assert.ok(!out.result.isError, said(out)); return said(out); };
  const steps = [
    (p) => handleMcp(rpc('initialize', { clientInfo: { name: `${p.name}'s agent` } }), p.session, p.c),
    (p) => applyClientOp(p.c.state, { type: 'wishes.set', text: `${p.name} wishes` }),
    (p) => use(p, 'set_routine', { items: [{ id: 'same-id', when: '0 8 * * *', what: `${p.name} morning` }] }),
    (p) => use(p, 'put_card', { card: { id: 'same-id', title: `${p.name} card` } }),
    (p) => use(p, 'show_view', { id: 'same-id', title: `${p.name} view`, layout: 'single', cards: ['same-id'] }),
    (p) => use(p, 'add_tasks', { tasks: [{ title: `${p.name} task` }] }),
    (p) => use(p, 'set_top_tasks', { tasks: [{ title: `${p.name} top` }] }),
    (p) => use(p, 'set_main_goal', { text: `${p.name} goal` }),
    (p) => use(p, 'set_metric', { label: 'MRR', value: p.name }),
    (p) => use(p, 'add_note', { text: `${p.name} note` }),
    (p) => use(p, 'customize', { changes: { name: p.name } }),
    (p) => use(p, 'schedule', { at: new Date(Date.now() - 1000).toISOString(), do: { type: 'message', text: `${p.name} message` } }),
    (p) => runDue(p.c),
    (p) => use(p, 'play_spotify', { query: `${p.name} songs` }),
    (p) => applyClientOp(p.c.state, { type: 'card.event', cardId: 'same-id', eventType: 'reply', value: `${p.name} reply` }),
  ];
  for (const step of steps) for (const p of both) {
    const other = both.find((x) => x !== p);
    const before = JSON.stringify([other.c.state, other.c.sent, other.c.layouts, other.c.commits]);
    await step(p);
    assert.equal(JSON.stringify([other.c.state, other.c.sent, other.c.layouts, other.c.commits]), before, `${p.name} changed ${other.name}'s state`);
  }
  await Promise.all(both.flatMap((p) => [use(p, 'add_tasks', { tasks: [{ title: `${p.name} second` }] }), use(p, 'get_dashboard', {}), use(p, 'get_layout', {})]));
  const seen = await Promise.all(both.map(async (p) => [await use(p, 'check_in', {}), await use(p, 'get_dashboard', {}), await use(p, 'get_layout', {}), await use(p, 'get_calendar', {}), JSON.stringify([p.c.state, publicState(p.c.state), p.c.sent, p.c.layouts])].join('\n')));
  assert.match(seen[0], /Sam reply/);
  assert.match(seen[1], /Kai reply/);
  assert.doesNotMatch(seen[0], /Kai|Kolkata/);
  assert.doesNotMatch(seen[1], /Sam|Los_Angeles/);
  assert.deepEqual(both.map((p) => [p.c.state.timeZone, p.c.state.cards.length]), [['America/Los_Angeles', 1], ['Asia/Kolkata', 2]], 'only Kai, with no dashboard open, got the message as a card');
});
