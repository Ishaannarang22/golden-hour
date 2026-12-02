// Starts a real bridge on a spare port with a temporary data folder, then talks to it over HTTP and MCP.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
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
