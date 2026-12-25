// Starts a real bridge on a spare port with a temporary data folder, then talks to it over HTTP and MCP.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startBridge, tempHome, sleep } from './bridge-harness.mjs';

const PORT = 17000 + Math.floor(Math.random() * 2000);
const BASE = `http://127.0.0.1:${PORT}`;
const HOME = tempHome();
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

before(async () => { proc = await startBridge(PORT, HOME); });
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
  // Stops are looked up at the agency the person chose; without one, it says what to do.
  assert.match((await tool('find_bus_stops', { query: 'main' })).body.result, /hasn't chosen a transit agency/);
  await tool('customize', { changes: { 'transit.agency': 'my-abc' } });
  assert.match((await tool('find_bus_stops', { query: 'main' })).body.result, /my-abc.*stay in their browser/);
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
  await fetch(`${BASE}/api/presence`, { method: 'POST', headers: json, body: JSON.stringify({ timeZone: 'Asia/Kolkata' }) });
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

const secrets = () => JSON.parse(fs.readFileSync(path.join(HOME, 'config.json'), 'utf8'));

test('public address: a wrong one is refused without sending it any secret, this bridge is accepted', async () => {
  const put = async (url, headers = json) => {
    const r = await fetch(`${BASE}/api/public-url`, { method: 'PUT', headers, body: JSON.stringify({ url }) });
    return { status: r.status, body: r.status === 204 ? null : await r.json() };
  };
  const prompt = (form) => fetch(`${BASE}/api/agent-prompt?form=${form}`);
  assert.equal((await prompt('commands')).status, 409);
  assert.deepEqual(await (await prompt('commands')).json(), { error: 'Set the public address first' });
  assert.equal((await prompt('fax')).status, 400);
  for (const bad of ['', 'ftp://mini.example', 'http://mini.example.ts.net', 'https://mini.example/path', 'https://user@mini.example']) {
    assert.equal((await put(bad)).status, 400, bad);
  }
  // Another server: it answers health, but it is not this bridge. Record what it is sent.
  const seen = [];
  const other = http.createServer((req, res) => { seen.push(JSON.stringify({ url: req.url, headers: req.headers })); res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify({ ok: true, instance: 'someone-else' })); });
  await new Promise((r) => other.listen(0, '127.0.0.1', r));
  const { token, agentKey } = secrets();
  try {
    const r = await put(`http://127.0.0.1:${other.address().port}`, { ...json, Authorization: `Bearer ${token}` });
    assert.deepEqual(r, { status: 400, body: { error: "That address doesn't reach this bridge" } });
    assert.equal(seen.length, 1);
    assert.match(JSON.parse(seen[0]).url, /^\/api\/health\?probe=[\w-]{20,}$/);
    assert.ok(!seen[0].includes(token) && !seen[0].includes(agentKey), 'no token or agent key sent to the address being checked');
    assert.equal(JSON.parse(seen[0]).headers.authorization, undefined);
  } finally { other.close(); }
  // A second bridge on this computer: it answers health with its own instance.
  const home2 = fs.mkdtempSync(path.join(os.tmpdir(), 'gh-second-'));
  const port2 = PORT + 2500;
  const second = await startBridge(port2, home2);
  try {
    assert.equal((await put(`http://127.0.0.1:${port2}`)).status, 400);
  } finally { second.kill(); fs.rmSync(home2, { recursive: true, force: true }); }
  assert.equal(secrets().publicUrl, undefined, 'nothing saved');
  // This bridge's own address is accepted and saved privately.
  assert.equal((await put(`${BASE}/`)).status, 204);
  assert.equal(secrets().publicUrl, BASE);
  assert.equal(fs.statSync(path.join(HOME, 'config.json')).mode & 0o777, 0o600);
  const { prompt: text } = await (await prompt('commands')).json();
  assert.ok(text.includes(`${BASE}/api/tools/check_in`) && text.includes(agentKey) && !text.includes(token));
  const { prompt: viaTools } = await (await prompt('tools')).json();
  assert.ok(!viaTools.includes(agentKey) && !viaTools.includes(token));
  // Health: a stale or made-up probe gets nothing from outside; the instance is only for authorized callers.
  const health = await (await fetch(`${BASE}/api/health`)).json();
  assert.ok(health.ok && health.instance);
  assert.equal((await fetch(`${BASE}/api/health?probe=made-up`, { headers: { 'cf-connecting-ip': '1.2.3.4' } })).status, 401);
  assert.equal((await fetch(`${BASE}/api/agent-prompt?form=tools`, { headers: { Origin: 'https://evil.example' } })).status, 401);
});

test('agent key: the prompt commands run as they are, as "Your agent"', async () => {
  await fetch(`${BASE}/api/public-url`, { method: 'PUT', headers: json, body: JSON.stringify({ url: BASE }) });
  const { prompt } = await (await fetch(`${BASE}/api/agent-prompt?form=commands`)).json();
  const curls = prompt.split('\n').filter((l) => l.startsWith('curl '));
  assert.equal(curls.length, 9);
  for (const line of curls) {
    const out = spawnSync('sh', ['-c', line], { encoding: 'utf8' });
    assert.equal(out.status, 0, line.split(' -H')[0]);
    assert.ok(JSON.parse(out.stdout).result, `${line.split(' -H')[0]}: ${out.stdout}`);
  }
  const state = await (await fetch(`${BASE}/api/state`)).json();
  assert.equal(state.routine.owner, 'Your agent');
  assert.deepEqual(state.routine.items.map((x) => x.id), ['morning']);
  assert.equal(state.cards.some((c) => c.id === 'brief'), false, 'the sample card was put, shown and removed');
  assert.equal(state.top.items[0].title, '...');
  assert.ok(state.designs.some((d) => d.id === 'reading-list'));
});

test('agent key: calls the display tools; no prompt, notes, deleting, schedules, Spotify or raw state', async () => {
  const { agentKey } = secrets();
  const auth = { ...json, Authorization: `Bearer ${agentKey}`, 'x-forwarded-for': '1.2.3.4' };
  const post = async (name, body = {}) => (await fetch(`${BASE}/api/tools/${name}`, { method: 'POST', headers: auth, body: JSON.stringify(body) })).status;
  const allowed = {
    get_guide: {}, check_in: {}, list_cards: {}, get_events: {}, get_dashboard: {}, get_layout: {}, list_tasks: {}, get_calendar: {},
    set_routine: { items: [{ id: 'm', when: '0 9 * * *', what: 'Plan' }] },
    put_card: { card: { id: 'k', title: 'From the key' } }, show_view: { layout: 'single', cards: ['k'] }, clear_view: {}, remove_card: { id: 'k' },
    save_design: { id: 'keyed', description: 'From the key', shape: {}, sample: {}, html: '<p>Hi</p>' }, list_designs: {}, get_design: { id: 'keyed' }, delete_design: { id: 'keyed' },
    set_top_tasks: { tasks: [{ title: 'Key task' }] }, customize: { changes: { 'show.quote': true } },
    add_tasks: { tasks: [{ title: 'Key added' }] }, update_task: { task: 'Key added', list: 'inbox' }, complete_task: { task: 'Key added' },
    set_main_goal: { text: 'Key goal' }, set_metric: { label: 'Steps', value: '9k' }, add_countdown: { title: 'Trip', date: '2027-03-01' }, show_message: { text: 'Hi' },
  };
  for (const [name, body] of Object.entries(allowed)) assert.equal(await post(name, body), 200, name);
  for (const name of ['add_note', 'list_notes', 'delete_task', 'clear_completed', 'schedule', 'cancel_schedule', 'list_schedules', 'play_spotify', 'stop_spotify', 'start_focus', 'stop_focus', 'play_sound', 'next_photo', 'complete_main_goal', 'show_today_board']) {
    assert.equal(await post(name), 403, name);
  }
  const r = await fetch(`${BASE}/api/tools/add_note`, { method: 'POST', headers: auth, body: '{}' });
  assert.match((await r.json()).error, /This key can only call these tools.*check_in/);
  for (const [method, p] of [['GET', '/api/agent-prompt?form=commands'], ['GET', '/api/agent-prompt?form=tools'], ['GET', '/api/state'], ['PUT', '/api/public-url'], ['GET', '/api/tools'], ['GET', '/api/guide'], ['GET', '/api/health'], ['POST', '/api/ops']]) {
    assert.equal((await fetch(BASE + p, { method, headers: auth, body: method === 'GET' ? undefined : '{}' })).status, 403, `${method} ${p}`);
  }
  assert.equal((await fetch(`${BASE}/mcp`, { method: 'POST', headers: auth, body: '{}' })).status, 401);
  assert.equal((await fetch(`${BASE}/api/tools/check_in`, { method: 'POST', headers: { ...auth, Origin: 'https://evil.example' }, body: '{}' })).status, 401);
  assert.equal((await fetch(`${BASE}/api/tools/check_in?token=${agentKey}`, { method: 'POST', headers: { ...json, 'x-forwarded-for': '1.2.3.4' }, body: '{}' })).status, 401, 'only as a Bearer header');
  const state = await (await fetch(`${BASE}/api/state`)).json();
  assert.equal(state.routine.owner, 'Your agent');
  assert.ok(state.tasks.some((t) => t.title === 'Key added' && t.done));
});

const op = (o) => fetch(`${BASE}/api/ops`, { method: 'POST', headers: json, body: JSON.stringify({ op: o }) });

test('agent key: a card shown under another name still sends its events to the agent that put it', async () => {
  const auth = { ...json, Authorization: `Bearer ${secrets().agentKey}`, 'x-forwarded-for': '1.2.3.4' };
  const call = async (name, body = {}) => (await (await fetch(`${BASE}/api/tools/${name}`, { method: 'POST', headers: auth, body: JSON.stringify(body) })).json()).result;
  await call('put_card', { card: { id: 'dot-board', kind: 'board', agent: 'Dot', columns: [{ id: 'todo', title: 'To do', items: [{ id: 'deck', text: 'Deck' }] }] } });
  assert.equal((await (await fetch(`${BASE}/api/state`)).json()).cards.find((c) => c.id === 'dot-board').agent, 'Dot', 'shown as Dot');
  await op({ type: 'card.event', eventType: 'click', cardId: 'dot-board', columnId: 'todo', itemId: 'deck' });
  const r = JSON.parse(await call('check_in'));
  assert.deepEqual(r.events.map(({ type, cardId, itemId, agent }) => ({ type, cardId, itemId, agent })), [{ type: 'click', cardId: 'dot-board', itemId: 'deck', agent: 'Your agent' }]);
  await op({ type: 'card.dismiss', cardId: 'dot-board' });
  assert.deepEqual(JSON.parse(await call('get_events')).map((e) => e.type), ['dismiss']);
  assert.equal((await tool('get_events', {}, 'Dot')).body.result, 'No new events.', 'nothing for the display name');
});

test('offline edits survive check-ins, delivered events and a saved time zone', async () => {
  await tool('put_card', { card: { id: 'keep-q', title: 'Ok?', actions: [{ id: 'yes', label: 'Yes' }] } }, 'Keeper');
  await op({ type: 'card.event', cardId: 'keep-q', eventType: 'action', action: 'yes' });
  // A laptop goes offline with this state and, a moment later, adds a task.
  const offline = await (await fetch(`${BASE}/api/state`)).json();
  await sleep(10);
  offline.tasks = [...offline.tasks, { id: 'offline-1', title: 'Written offline', done: false, list: 'today', createdAt: Date.now(), doneAt: null, source: 'user' }];
  offline.updatedAt = Date.now();
  await sleep(10);
  // Meanwhile the agent checks in (handing out events) and another dashboard reports a new zone.
  assert.equal(JSON.parse((await tool('check_in', {}, 'Keeper')).body.result).events[0].action, 'yes');
  const zone = offline.timeZone === 'Europe/Paris' ? 'Europe/Lisbon' : 'Europe/Paris';
  await fetch(`${BASE}/api/presence`, { method: 'POST', headers: json, body: JSON.stringify({ timeZone: zone }) });
  const now = await (await fetch(`${BASE}/api/state`)).json();
  assert.equal(now.timeZone, zone);
  assert.ok(now.updatedAt < offline.updatedAt, 'bookkeeping leaves updatedAt alone');
  // The laptop comes back: its edit wins.
  const merged = await (await fetch(`${BASE}/api/state`, { method: 'PUT', headers: json, body: JSON.stringify(offline) })).json();
  assert.ok(merged.tasks.some((t) => t.id === 'offline-1'), 'the offline task is kept');
  await fetch(`${BASE}/api/tasks/offline-1`, { method: 'DELETE' });
  await tool('remove_card', { id: 'keep-q' }, 'Keeper');
});

test('check-in settles first: a view past its time is gone and its end is in the same reply', async () => {
  await tool('put_card', { card: { id: 'settle', title: 'Brief' } }, 'Settler');
  await tool('put_card', { card: { id: 'settle-gone', title: 'Soon gone', expiresAt: new Date(Date.now() + 800).toISOString() } }, 'Settler');
  assert.equal((await tool('show_view', { id: 'short', layout: 'single', cards: ['settle'], until: new Date(Date.now() + 1000).toISOString() }, 'Settler')).status, 200);
  await sleep(1200);
  const r = JSON.parse((await tool('check_in', {}, 'Settler')).body.result);
  assert.equal(r.view, null);
  assert.deepEqual(r.events.map(({ type, viewId, by }) => ({ type, viewId, by })), [{ type: 'view-ended', viewId: 'short', by: 'time' }]);
  assert.ok(!r.dashboard.cards.some((c) => c.id === 'settle-gone'), 'expired cards are left out');
  await tool('remove_card', { id: 'settle' }, 'Settler');
});

test('view.end names its view: a click on a replaced view leaves the new one', async () => {
  await tool('put_card', { card: { id: 'vc', title: 'Board' } }, 'Viewer');
  await tool('show_view', { id: 'first', layout: 'single', cards: ['vc'] }, 'Viewer');
  await tool('show_view', { id: 'second', layout: 'single', cards: ['vc'] }, 'Viewer');
  await op({ type: 'view.end', viewId: 'first' });
  assert.equal((await (await fetch(`${BASE}/api/state`)).json()).view.id, 'second');
  assert.equal((await tool('get_events', {}, 'Viewer')).body.result, 'No new events.');
  await op({ type: 'view.end', viewId: 'second' });
  assert.equal((await (await fetch(`${BASE}/api/state`)).json()).view, null);
  assert.deepEqual(JSON.parse((await tool('get_events', {}, 'Viewer')).body.result).map((e) => [e.viewId, e.by]), [['second', 'person']]);
  await tool('remove_card', { id: 'vc' }, 'Viewer');
});

test('MCP: a session the bridge does not know gets 404, so the client initializes again', async () => {
  const post = (method, sid, params = {}) => fetch(`${BASE}/mcp`, { method: 'POST', headers: { ...json, ...(sid ? { 'Mcp-Session-Id': sid } : {}) }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
  const lost = await post('tools/list', 'from-before-a-restart');
  assert.equal(lost.status, 404);
  assert.equal((await lost.json()).error.code, -32001);
  assert.equal((await post('tools/list')).status, 200, 'no session id works as before');
  const init = await post('initialize', 'from-before-a-restart', { protocolVersion: '2025-06-18', clientInfo: { name: 'claude-code' }, capabilities: {} });
  assert.equal(init.status, 200);
  const sid = init.headers.get('mcp-session-id');
  assert.ok(sid && sid !== 'from-before-a-restart');
  assert.equal((await post('tools/list', sid)).status, 200);
});

test('MCP over stdio: the forwarder keeps its name across a bridge restart', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'gh-stdio-'));
  const port = PORT + 3500;
  let bridge = await startBridge(port, home);
  const fwd = spawn(process.execPath, ['bridge/server.mjs', '--stdio'], { env: { ...process.env, PORT: String(port), GOLDEN_HOUR_HOME: home }, stdio: ['pipe', 'pipe', 'ignore'] });
  const lines = [];
  let wake = () => {};
  let buf = '';
  fwd.stdout.on('data', (c) => { buf += c; let i; while ((i = buf.indexOf('\n')) >= 0) { lines.push(JSON.parse(buf.slice(0, i))); buf = buf.slice(i + 1); wake(); } });
  const ask = async (id, method, params = {}) => {
    fwd.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
    for (let i = 0; i < 100 && !lines.some((l) => l.id === id); i++) await Promise.race([new Promise((r) => { wake = r; }), sleep(100)]);
    return lines.find((l) => l.id === id);
  };
  try {
    assert.equal((await ask(1, 'initialize', { protocolVersion: '2025-06-18', clientInfo: { name: 'claude-code' }, capabilities: {} })).result.serverInfo.name, 'golden-hour');
    assert.ok((await ask(2, 'tools/list')).result.tools.length > 20);
    bridge.kill();
    await new Promise((r) => bridge.once('exit', r));
    bridge = await startBridge(port, home);
    const r = await ask(3, 'tools/call', { name: 'set_routine', arguments: { items: [{ id: 'm', when: '0 9 * * *', what: 'Plan' }] } });
    assert.match(r.result.content[0].text, /Routine saved/);
    const state = await (await fetch(`http://127.0.0.1:${port}/api/state`)).json();
    assert.equal(state.routine.owner, 'Claude', 'still the same client, not a nameless "Agent"');
  } finally {
    fwd.kill();
    bridge.kill();
    fs.rmSync(home, { recursive: true, force: true });
  }
});

// A request with any Host and headers (fetch won't set Host).
function raw(port, p, { method = 'GET', headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path: p, method, headers }, (res) => {
      let text = '';
      res.on('data', (c) => { text += c; });
      res.on('end', () => resolve({ status: res.statusCode, text }));
    });
    req.on('error', reject);
    req.end(body);
  });
}

test('security: the agent key stays away from other localhost pages and rebinding sites', async () => {
  const port = Number(new URL(BASE).port);
  assert.equal((await fetch(`${BASE}/api/public-url`, { method: 'PUT', headers: json, body: JSON.stringify({ url: BASE }) })).status, 204);
  const { agentKey } = secrets();
  const promptWith = (headers) => raw(port, '/api/agent-prompt?form=commands', { headers });
  // Another page on this computer, at another port: refused, for the prompt and for the public address.
  assert.equal((await promptWith({ Origin: 'http://localhost:3000' })).status, 403);
  assert.equal((await promptWith({ Origin: 'http://127.0.0.1:5173' })).status, 403);
  assert.equal((await raw(port, '/api/public-url', { method: 'PUT', headers: { ...json, Origin: 'http://localhost:3000' }, body: JSON.stringify({ url: BASE }) })).status, 403);
  // The extension, the bridge's own pages and plain requests still get it.
  for (const headers of [{}, { Origin: 'chrome-extension://abcdefghijklmnopabcdefghijklmnop' }, { Origin: BASE }, { Host: `localhost:${port}`, Origin: `http://localhost:${port}` }]) {
    const r = await promptWith(headers);
    assert.equal(r.status, 200, JSON.stringify(headers));
    assert.ok(JSON.parse(r.text).prompt.includes(agentKey));
  }
  // DNS rebinding: a site that points its own name at 127.0.0.1 sends that name as Host, and gets nothing without the token.
  for (const p of ['/api/agent-prompt?form=commands', '/api/state', '/api/status']) {
    assert.equal((await raw(port, p, { headers: { Host: `evil.example:${port}` } })).status, 401, p);
  }
  assert.equal((await raw(port, '/mcp', { method: 'POST', headers: { ...json, Host: `evil.example:${port}` }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' }) })).status, 401);
  for (const host of [`localhost:${port}`, `127.0.0.1:${port}`, `[::1]:${port}`]) assert.equal((await raw(port, '/api/state', { headers: { Host: host } })).status, 200, host);
  const { token } = secrets();
  assert.equal((await raw(port, '/api/state', { headers: { Host: `evil.example:${port}`, Authorization: `Bearer ${token}` } })).status, 200, 'with the token it is fine');
});

test('public address: one that forwards without marking requests as outside is refused until --public', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gh-tls-'));
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'gh-open-'));
  const port = PORT + 4000;
  const made = spawnSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', path.join(dir, 'key.pem'), '-out', path.join(dir, 'cert.pem'), '-days', '1', '-subj', '/CN=localhost'], { stdio: 'ignore' });
  assert.equal(made.status, 0, 'openssl makes a throwaway certificate');
  // A forwarder like a careless tunnel: no X-Forwarded-For, and optionally Host rewritten to the bridge's own.
  let rewrite = true;
  const tls = (await import('node:https')).createServer({ key: fs.readFileSync(path.join(dir, 'key.pem')), cert: fs.readFileSync(path.join(dir, 'cert.pem')) }, (req, res) => {
    const up = http.request({ host: '127.0.0.1', port, path: req.url, method: req.method, headers: { ...req.headers, ...(rewrite ? { host: `127.0.0.1:${port}` } : {}) } }, (r) => { res.writeHead(r.statusCode, r.headers); r.pipe(res); });
    up.on('error', () => res.destroy());
    req.pipe(up);
  });
  await new Promise((r) => tls.listen(0, '127.0.0.1', r));
  const address = `https://0.0.0.0:${tls.address().port}`;   // reaches this computer without a local name
  const env = { NODE_TLS_REJECT_UNAUTHORIZED: '0' };           // the throwaway certificate
  const put = async (headers = json) => {
    const r = await fetch(`http://127.0.0.1:${port}/api/public-url`, { method: 'PUT', headers, body: JSON.stringify({ url: address }) });
    return { status: r.status, body: r.status === 204 ? null : await r.json() };
  };
  let bridge = await startBridge(port, home, { env });
  try {
    const r = await put();
    assert.equal(r.status, 400);
    assert.match(r.body.error, /without marking requests as coming from outside.*Start the bridge with --public first/);
    assert.equal(JSON.parse(fs.readFileSync(path.join(home, 'config.json'), 'utf8')).publicUrl, undefined);
    // A forwarder that keeps its own Host doesn't pass as local, so it is fine.
    rewrite = false;
    assert.equal((await put()).status, 204);
    rewrite = true;
    bridge.kill();
    await new Promise((r) => bridge.once('exit', r));
    // With --public every request needs the token, so the same forwarder is fine.
    bridge = await startBridge(port, home, { args: ['--public'], env });
    const { token } = JSON.parse(fs.readFileSync(path.join(home, 'config.json'), 'utf8'));
    assert.equal((await put({ ...json, Authorization: `Bearer ${token}` })).status, 204);
    assert.equal(JSON.parse(fs.readFileSync(path.join(home, 'config.json'), 'utf8')).publicUrl, address);
  } finally {
    bridge.kill();
    tls.close();
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(home, { recursive: true, force: true });
  }
});
