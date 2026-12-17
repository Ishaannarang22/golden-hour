// Starts a real bridge on a spare port with a temporary data folder, then talks to it over HTTP and MCP.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const PORT = 17000 + Math.floor(Math.random() * 2000);
const BASE = `http://127.0.0.1:${PORT}`;
const HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'gh-test-'));
let proc;

const json = { 'Content-Type': 'application/json' };
async function tool(name, body = {}, agent = 'Tester') {
  const r = await fetch(`${BASE}/api/tools/${name}`, { method: 'POST', headers: { ...json, 'X-Agent': agent }, body: JSON.stringify(body) });
  return { status: r.status, body: await r.json() };
}
async function rpc(method, params = {}, session) {
  const r = await fetch(`${BASE}/mcp`, { method: 'POST', headers: { ...json, ...(session ? { 'Mcp-Session-Id': session } : {}) }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
  return { session: r.headers.get('mcp-session-id'), body: r.status === 202 ? null : await r.json() };
}

before(async () => {
  proc = spawn(process.execPath, ['bridge/server.mjs'], { env: { ...process.env, PORT: String(PORT), GOLDEN_HOUR_HOME: HOME }, stdio: 'ignore' });
  for (let i = 0; i < 50; i++) {
    try { if ((await fetch(`${BASE}/api/health`)).ok) return; } catch { /* starting */ }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('bridge did not start');
});
after(() => { proc?.kill(); fs.rmSync(HOME, { recursive: true, force: true }); });

test('health, guide and tool list', async () => {
  assert.equal((await (await fetch(`${BASE}/api/health`)).json()).ok, true);
  assert.match(await (await fetch(`${BASE}/api/guide`)).text(), /Golden Hour: guide for agents/);
  const { tools } = await (await fetch(`${BASE}/api/tools`)).json();
  for (const name of ['get_guide', 'put_card', 'get_events', 'schedule', 'add_tasks', 'set_main_goal', 'play_spotify', 'add_note']) {
    assert.ok(tools.some((t) => t.name === name), `missing tool ${name}`);
  }
});

test('tasks and goal through HTTP tools', async () => {
  assert.equal((await tool('add_tasks', { tasks: [{ title: 'Write tests' }, { title: 'Later', list: 'inbox' }] })).status, 200);
  assert.match((await tool('complete_task', { task: 'write' })).body.result, /Marked "Write tests" done/);
  assert.equal((await tool('complete_task', { task: 'nope' })).status, 400);
  await tool('set_main_goal', { text: 'Ship it' });
  const dash = JSON.parse((await tool('get_dashboard')).body.result);
  assert.equal(dash.mainGoal.text, 'Ship it');
  assert.equal(dash.inboxCount, 1);
});

test('top three: an agent replaces them, checks made on the dashboard stick', async () => {
  const set = (...titles) => tool('set_top_tasks', { tasks: titles.map((title) => ({ title })) }, 'codex-mcp-client');
  const state = async () => (await (await fetch(`${BASE}/api/state`)).json()).top;
  assert.equal((await set('A', 'B', 'C')).status, 200);
  assert.equal((await set('A', 'B', 'C', 'D')).status, 400);
  assert.equal((await set()).status, 400);
  const first = await state();
  assert.equal(first.source, 'chatgpt');
  assert.equal(first.finished, undefined, 'the history stays on the bridge');
  await fetch(`${BASE}/api/ops`, { method: 'POST', headers: json, body: JSON.stringify({ op: { type: 'top.done', id: first.items[0].id, done: true } }) });
  const dash = JSON.parse((await tool('get_dashboard')).body.result);
  assert.deepEqual(dash.topThree.map((t) => t.done), [true, false, false]);
  assert.equal(dash.finishedTopTasks[0].title, 'A');
  assert.match((await set('a', 'B', 'E')).body.result, /Already checked off, so send replacements: "a"/);
  const next = await state();
  assert.deepEqual(next.items.map((t) => [t.title, t.done]), [['a', true], ['B', false], ['E', false]]);
  assert.equal(next.items[1].id, first.items[1].id, 'a kept task keeps its id');
  // A dashboard that was offline sends an old list: its checks count, its list does not.
  const offline = await (await fetch(`${BASE}/api/state`)).json();
  offline.updatedAt = Date.now() + 1000;
  offline.top.items = [{ ...next.items[1], done: true }, { id: 'old', title: 'Old', done: false }];
  const merged = await (await fetch(`${BASE}/api/state`, { method: 'PUT', headers: json, body: JSON.stringify(offline) })).json();
  assert.deepEqual(merged.top.items.map((t) => [t.title, t.done]), [['a', true], ['B', true], ['E', false]]);
});

test('cards, client events and get_events', async () => {
  await tool('put_card', { card: { id: 'q', title: 'Ok?', actions: [{ id: 'yes', label: 'Yes' }] } }, 'Bot');
  const ops = await fetch(`${BASE}/api/ops`, { method: 'POST', headers: json, body: JSON.stringify({ op: { type: 'card.event', cardId: 'q', eventType: 'action', action: 'yes' } }) });
  assert.equal(ops.status, 200);
  const ev = JSON.parse((await tool('get_events', {}, 'Bot')).body.result);
  assert.equal(ev[0].action, 'yes');
  assert.equal((await tool('get_events', {}, 'Bot')).body.result, 'No new events.');
  assert.equal((await tool('put_card', { card: { kind: 'hologram' } })).status, 400);
});

test('schedules are listed and cancelled', async () => {
  const r = await tool('schedule', { name: 'Stretch', cron: '0 15 * * 1-5', do: { type: 'message', text: 'Stretch' } });
  const id = r.body.result.match(/id (\w[\w-]*)/)[1];
  assert.ok(JSON.parse((await tool('list_schedules')).body.result).some((s) => s.id === id));
  assert.equal((await tool('cancel_schedule', { id })).body.result, 'Cancelled.');
});

test('MCP: initialize, list tools, call a tool, read the guide resource', async () => {
  const init = await rpc('initialize', { protocolVersion: '2025-06-18', clientInfo: { name: 'claude-code' }, capabilities: {} });
  assert.equal(init.body.result.serverInfo.name, 'golden-hour');
  const s = init.session;
  assert.equal((await rpc('notifications/initialized', {}, s)).body, null);
  assert.ok((await rpc('tools/list', {}, s)).body.result.tools.length > 20);
  const call = await rpc('tools/call', { name: 'add_tasks', arguments: { tasks: [{ title: 'From MCP' }] } }, s);
  assert.match(call.body.result.content[0].text, /Added 1 task/);
  const state = await (await fetch(`${BASE}/api/state`)).json();
  assert.equal(state.tasks.find((t) => t.title === 'From MCP').source, 'claude');
  const res = await rpc('resources/read', { uri: 'golden-hour://guide' }, s);
  assert.match(res.body.result.contents[0].text, /Principles/);
});

test('security: foreign origins, proxied requests and path traversal are refused', async () => {
  assert.equal((await fetch(`${BASE}/api/state`, { headers: { Origin: 'https://evil.example' } })).status, 401);
  assert.equal((await fetch(`${BASE}/api/state`, { headers: { 'cf-connecting-ip': '1.2.3.4' } })).status, 401);
  const token = JSON.parse(fs.readFileSync(path.join(HOME, 'config.json'), 'utf8')).token;
  assert.equal((await fetch(`${BASE}/api/state`, { headers: { 'cf-connecting-ip': '1.2.3.4', Authorization: `Bearer ${token}` } })).status, 200);
  const trav = await fetch(`${BASE}/%2e%2e/bridge/server.mjs`);
  assert.notEqual(trav.status, 200);
});

test('customize: an agent changes the layout, dashboards get it now or when they open', async () => {
  const { tools } = await (await fetch(`${BASE}/api/tools`)).json();
  assert.ok(['get_layout', 'customize', 'find_bus_stops'].every((n) => tools.some((t) => t.name === n)));
  const before = JSON.parse((await tool('get_layout')).body.result);
  assert.match(before.canChange['show.agenda'], /Calendar panel/);
  assert.equal(before.now, null);
  const r = await tool('customize', { changes: { 'show.agenda': true, 'appearance.theme': 'light', 'bridge.token': 'x' } }, 'Claude');
  assert.equal(r.status, 200);
  assert.match(r.body.result, /Changed show\.agenda, appearance\.theme\. No dashboard is open.*Skipped: bridge\.token/);
  assert.equal((await tool('customize', { changes: { 'bridge.token': 'x' } })).status, 400);
  // A dashboard that opens now gets the change on its stream.
  const ctrl = new AbortController();
  const res = await fetch(`${BASE}/api/stream`, { signal: ctrl.signal });
  const reader = res.body.getReader();
  let got = '';
  while (!got.includes('event: layout')) got += new TextDecoder().decode((await reader.read()).value);
  ctrl.abort();
  const entry = JSON.parse(got.split('event: layout\ndata: ')[1].split('\n')[0]).at(-1);
  assert.deepEqual(entry.changes, { 'show.agenda': true, 'appearance.theme': 'light' });
  assert.equal(entry.source, 'Claude');
  // What the dashboard reports is what get_layout shows.
  await fetch(`${BASE}/api/presence`, { method: 'POST', headers: json, body: JSON.stringify({ layout: { 'show.agenda': true } }) });
  assert.deepEqual(JSON.parse((await tool('get_layout')).body.result).now, { 'show.agenda': true });
});

test('agent key: reads the dashboard, sets the top three and the layout, nothing else', async () => {
  const { agentKey } = JSON.parse(fs.readFileSync(path.join(HOME, 'config.json'), 'utf8'));
  const auth = { ...json, Authorization: `Bearer ${agentKey}`, 'x-forwarded-for': '1.2.3.4' };
  const post = async (p, body = {}, headers = auth) => (await fetch(BASE + p, { method: 'POST', headers, body: JSON.stringify(body) })).status;
  assert.equal(await post('/api/tools/get_dashboard'), 200);
  assert.equal(await post('/api/tools/set_top_tasks', { tasks: [{ title: 'From my Dot' }] }), 200);
  const status = await (await fetch(`${BASE}/api/status`)).json();
  assert.ok(Date.now() - status.agentAt < 10_000 && status.top.items[0].title === 'From my Dot');
  assert.equal((await fetch(`${BASE}/api/status`, { headers: auth })).status, 403);
  assert.match(await (await fetch(`${BASE}/status`)).text(), /Golden Hour status/);
  assert.equal(await post('/api/tools/customize', { changes: { 'show.agenda': false } }), 200);
  assert.equal(await post('/api/tools/list_notes'), 403);
  assert.equal(await post('/api/ops', { op: { type: 'goal.clear' } }), 403);
  assert.equal((await fetch(`${BASE}/api/state`, { headers: auth })).status, 403);
  assert.equal(await post('/mcp', { jsonrpc: '2.0', id: 1, method: 'ping' }), 401);
  assert.equal(await post('/api/tools/get_dashboard', {}, { ...auth, Origin: 'https://evil.example' }), 401, 'not from web pages');
  assert.equal(await post('/api/tools/get_dashboard', {}, { ...auth, Authorization: 'Bearer wrong' }), 401);
});

test('public mode: local requests need the token too, and it stays on', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'gh-public-'));
  const port = PORT + 3000;
  const env = { ...process.env, PORT: String(port), GOLDEN_HOUR_HOME: home };
  const get = async (headers) => (await fetch(`http://127.0.0.1:${port}/api/state`, { headers })).status;
  try {
    for (const flags of [['--public'], []]) {
      const p = spawn(process.execPath, ['bridge/server.mjs', ...flags], { env, stdio: 'ignore' });
      try {
        let status;
        for (let i = 0; i < 50 && !status; i++) status = await get().catch(() => new Promise((r) => setTimeout(r, 100)));
        assert.equal(status, 401);
        const { token } = JSON.parse(fs.readFileSync(path.join(home, 'config.json'), 'utf8'));
        assert.equal(await get({ Authorization: `Bearer ${token}` }), 200);
      } finally {
        p.kill();
        await new Promise((r) => p.once('exit', r));
      }
    }
    assert.equal(fs.statSync(path.join(home, 'config.json')).mode & 0o777, 0o600);
    const run = (...a) => spawnSync(process.execPath, ['bridge/server.mjs', ...a], { env, encoding: 'utf8' });
    const prompt = run('--dot', 'https://mini.example.ts.net/').stdout;
    const { token, agentKey } = JSON.parse(fs.readFileSync(path.join(home, 'config.json'), 'utf8'));
    assert.ok(prompt.includes('https://mini.example.ts.net/api/tools/set_top_tasks') && prompt.includes(agentKey) && !prompt.includes(token));
    assert.equal(JSON.parse(fs.readFileSync(path.join(home, 'config.json'), 'utf8')).publicUrl, 'https://mini.example.ts.net');
    assert.equal(fs.statSync(path.join(home, 'config.json')).mode & 0o777, 0o600);
    assert.equal(run('--dot', 'http://mini.example').status, 1, 'needs https');
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});

test('time zone: the dashboard reports it with presence, schedules follow it', async () => {
  const presence = (body) => fetch(`${BASE}/api/presence`, { method: 'POST', headers: json, body: JSON.stringify(body) });
  const r = await tool('schedule', { name: 'Tea', cron: '15 16 * * *', do: { type: 'message', text: 'Tea' } });
  const id = r.body.result.match(/id (\w[\w-]*)/)[1];
  assert.equal((await presence({ timeZone: 'Asia/Kolkata' })).status, 204);
  let state = await (await fetch(`${BASE}/api/state`)).json();
  assert.equal(state.timeZone, 'Asia/Kolkata');
  const at = new Date(state.schedules.find((s) => s.id === id).nextRun);
  assert.equal(at.toLocaleTimeString('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit' }), '16:15');
  await presence({ timeZone: 'Not/AZone' });
  state = await (await fetch(`${BASE}/api/state`)).json();
  assert.equal(state.timeZone, 'Asia/Kolkata', 'an unknown zone is ignored');
  const dash = JSON.parse((await tool('get_dashboard')).body.result);
  assert.equal(dash.date, new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }), "today is the person's today");
  await tool('cancel_schedule', { id });
});

test('tables and boards: put over HTTP, a board click reaches the agent', async () => {
  assert.equal((await tool('put_card', { card: { id: 'tbl', kind: 'table', columns: ['Task', 'Due'], rows: [['<img src=x onerror=alert(1)>', 'Fri']] } }, 'Bot')).status, 200);
  const r = await tool('put_card', { card: { id: 'tbl2', kind: 'table', columns: ['A'], rows: [['1', '2']] } }, 'Bot');
  assert.equal(r.status, 400);
  assert.match(r.body.error, /Row 1/);
  await tool('put_card', { card: { id: 'brd', kind: 'board', columns: [{ id: 'todo', title: 'Not started', items: [{ id: 'deck', text: 'Deck' }] }] } }, 'Bot');
  const state = await (await fetch(`${BASE}/api/state`)).json();
  assert.equal(state.cards.find((c) => c.id === 'tbl').rows[0][0], '<img src=x onerror=alert(1)>', 'stored as plain text');
  await fetch(`${BASE}/api/ops`, { method: 'POST', headers: json, body: JSON.stringify({ op: { type: 'card.event', eventType: 'click', cardId: 'brd', columnId: 'todo', itemId: 'deck' } }) });
  const ev = JSON.parse((await tool('get_events', {}, 'Bot')).body.result);
  assert.deepEqual(ev.map(({ type, cardId, columnId, itemId, agent }) => ({ type, cardId, columnId, itemId, agent })), [{ type: 'click', cardId: 'brd', columnId: 'todo', itemId: 'deck', agent: 'Bot' }]);
  await tool('remove_card', { id: 'tbl' });
  await tool('remove_card', { id: 'brd' });
});

test('views over HTTP: show one, the person ends it, the agent hears by person', async () => {
  await tool('put_card', { card: { id: 'brief', title: 'Good morning', text: 'Two meetings' } }, 'Dot');
  assert.equal((await tool('show_view', { id: 'am', layout: 'single', cards: ['nope'] }, 'Dot')).body.error, 'No card with id nope. Put it first.');
  const r = await tool('show_view', { id: 'am', title: 'Morning', layout: 'single', cards: ['brief'], keep: ['clock', 'weather'], minutes: 90 }, 'Dot');
  assert.equal(r.status, 200);
  assert.match(r.body.result, /Showing view "Morning" \(single, 1 card\) until/);
  const { view } = await (await fetch(`${BASE}/api/state`)).json();
  assert.equal(view.id, 'am');
  assert.deepEqual(view.keep, ['clock', 'weather']);
  assert.ok(Math.abs(Date.parse(view.until) - Date.now() - 90 * 60_000) < 10_000);
  await fetch(`${BASE}/api/ops`, { method: 'POST', headers: json, body: JSON.stringify({ op: { type: 'view.end' } }) });
  assert.equal((await (await fetch(`${BASE}/api/state`)).json()).view, null);
  const ev = JSON.parse((await tool('get_events', {}, 'Dot')).body.result);
  assert.deepEqual(ev.map(({ type, viewId, by }) => ({ type, viewId, by })), [{ type: 'view-ended', viewId: 'am', by: 'person' }]);
  // Dismissing its only card ends it at once; clear_view says nothing.
  await tool('show_view', { id: 'am2', layout: 'single', cards: ['brief'] }, 'Dot');
  await fetch(`${BASE}/api/ops`, { method: 'POST', headers: json, body: JSON.stringify({ op: { type: 'card.dismiss', cardId: 'brief' } }) });
  assert.equal((await (await fetch(`${BASE}/api/state`)).json()).view, null);
  assert.deepEqual(JSON.parse((await tool('get_events', {}, 'Dot')).body.result).map((e) => e.by || e.type), ['dismiss', 'empty']);
  await tool('show_view', { layout: 'normal' }, 'Dot');
  assert.equal((await tool('clear_view', {}, 'Dot')).body.result, 'The view ended. The usual dashboard is back.');
  assert.equal((await tool('clear_view', {}, 'Dot')).body.result, 'No view is showing.');
  assert.equal((await tool('get_events', {}, 'Dot')).body.result, 'No new events.');
});

test('routine over HTTP: wishes, check-in, routine, then a pause that sticks', async () => {
  const op = (o) => fetch(`${BASE}/api/ops`, { method: 'POST', headers: json, body: JSON.stringify({ op: o }) });
  const checkIn = async (agent = 'Dot') => JSON.parse((await tool('check_in', {}, agent)).body.result);
  assert.equal((await op({ type: 'wishes.set', text: 'A morning update when I start' })).status, 200);
  let r = await checkIn();
  assert.deepEqual(Object.keys(r), ['now', 'wishes', 'routine', 'owner', 'due', 'note', 'dashboard', 'view', 'events']);
  assert.equal(r.wishes.text, 'A morning update when I start');
  assert.equal(r.wishes.changed, true);
  assert.deepEqual([r.routine, r.owner, r.due], [[], '', []]);
  assert.match(r.note, /no routine yet/);
  assert.ok(r.dashboard.date && Array.isArray(r.dashboard.cards));
  assert.equal(r.now.timeZone, 'Asia/Kolkata', 'the zone the dashboard reported');
  assert.equal((await checkIn()).wishes.changed, false, 'once');
  const items = [{ id: 'morning', when: '30 7 * * 1-5', what: 'Morning update' }, { id: 'wrap', when: '0 18 * * 1-5', what: 'Wrap-up' }];
  assert.equal((await tool('set_routine', { items: [{ id: 'x', when: 'soon', what: 'x' }] }, 'Dot')).status, 400);
  assert.match((await tool('set_routine', { items }, 'Dot')).body.result, /Routine saved with 2 items/);
  await op({ type: 'routine.pause', id: 'morning', enabled: false });
  await op({ type: 'routine.delete', id: 'wrap' });
  assert.match((await tool('set_routine', { items }, 'Dot')).body.result, /Still paused by the person: morning\. Left out because the person deleted them: wrap\./);
  const state = await (await fetch(`${BASE}/api/state`)).json();
  assert.deepEqual(state.wishes.text, 'A morning update when I start');
  assert.deepEqual(Object.keys(state.routine), ['owner', 'items', 'lastCheckIn', 'staleSince'], 'the bridge keeps its notes to itself');
  assert.deepEqual(state.routine.items.map((x) => [x.id, x.enabled]), [['morning', false]]);
  r = await checkIn('dot');
  assert.equal(r.owner, 'Dot');
  assert.equal(r.note, undefined);
  const other = await checkIn('Claude');
  assert.match(other.note, /Dot keeps this routine/);
  const status = await (await fetch(`${BASE}/api/status`)).json();
  assert.equal(status.routine.owner, 'Dot');
  assert.ok(Date.now() - status.routine.lastCheckIn < 10_000);
  assert.equal(status.routine.staleSince, 0);
});
