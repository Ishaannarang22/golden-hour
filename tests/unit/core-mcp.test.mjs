import test from 'node:test';
import assert from 'node:assert/strict';
import { handleRpc, handleRpcBody, SERVER_INSTRUCTIONS } from '../../core/mcp.mjs';
import { TOOLS, createState } from '../../core/dashboard.mjs';

// An in-memory ctx like the bridge and the cloud build: Task 3's ctx minus agent and source.
function ctx(extra = {}) {
  const c = {
    state: createState(), timeZone: 'UTC', guide: 'GUIDE TEXT', kit: '.kit {}', version: '9.9.9',
    commits: 0,
    commit() { c.commits += 1; },
    command: () => 'No dashboard is open right now, so nothing happened on screen. Open a new tab to see it.',
    tabsOpen: () => 0,
    presence: () => null,
    calendar: async () => ({ events: [], asOf: null }),
    ...extra,
  };
  return c;
}
const rpc = (method, params = {}, id = 1) => ({ jsonrpc: '2.0', id, method, params });

test('initialize names the server and stores the client name', async () => {
  const session = { client: '' };
  const out = await handleRpc(rpc('initialize', { protocolVersion: '2025-06-18', clientInfo: { name: 'claude-ai' } }), session, ctx());
  assert.equal(out.id, 1);
  assert.equal(out.result.serverInfo.name, 'golden-hour');
  assert.equal(out.result.serverInfo.version, '9.9.9');
  assert.equal(out.result.protocolVersion, '2025-06-18');
  assert.equal(out.result.instructions, SERVER_INSTRUCTIONS);
  assert.match(SERVER_INSTRUCTIONS, /^Golden Hour is the user's new-tab dashboard/);
  assert.equal(session.client, 'claude-ai');
});

test('tools/list returns TOOLS', async () => {
  const out = await handleRpc(rpc('tools/list'), { client: '' }, ctx());
  assert.deepEqual(out.result.tools, TOOLS);
});

test('tools/call add_tasks from claude-ai adds a task with source claude', async () => {
  const c = ctx();
  const out = await handleRpc(rpc('tools/call', { name: 'add_tasks', arguments: { tasks: [{ title: 'From MCP' }] } }), { client: 'claude-ai' }, c);
  assert.equal(out.result.content[0].text, 'Added 1 task: "From MCP".');
  assert.equal(c.state.tasks[0].source, 'claude');
  assert.equal(c.commits, 1);
});

test('the client name falls back to ctx.defaultClient for source and agent', async () => {
  const c = ctx({ defaultClient: 'ChatGPT' });
  await handleRpc(rpc('tools/call', { name: 'add_tasks', arguments: { tasks: [{ title: 'X' }] } }), { client: '' }, c);
  assert.equal(c.state.tasks[0].source, 'chatgpt');
  await handleRpc(rpc('tools/call', { name: 'put_card', arguments: { card: { id: 'a', title: 'Hi' } } }), { client: '' }, c);
  assert.equal(c.state.cards[0].agent, 'ChatGPT');
});

test('an unknown tool or a failing tool gives isError', async () => {
  const unknown = await handleRpc(rpc('tools/call', { name: 'no_such_tool' }), { client: '' }, ctx());
  assert.equal(unknown.result.isError, true);
  assert.match(unknown.result.content[0].text, /Unknown tool no_such_tool/);
  const failing = await handleRpc(rpc('tools/call', { name: 'complete_task', arguments: { task: 'nope' } }), { client: '' }, ctx());
  assert.equal(failing.result.isError, true);
});

test('notifications/initialized returns null', async () => {
  assert.equal(await handleRpc({ jsonrpc: '2.0', method: 'notifications/initialized' }, { client: '' }, ctx()), null);
});

test('resources: list, read the guide and the design kit, unknown uri', async () => {
  const list = await handleRpc(rpc('resources/list'), { client: '' }, ctx());
  assert.deepEqual(list.result.resources.map((r) => r.uri), ['golden-hour://guide', 'golden-hour://design-kit.css']);
  const guide = await handleRpc(rpc('resources/read', { uri: 'golden-hour://guide' }), { client: '' }, ctx());
  assert.deepEqual(guide.result.contents, [{ uri: 'golden-hour://guide', mimeType: 'text/markdown', text: 'GUIDE TEXT' }]);
  const kit = await handleRpc(rpc('resources/read', { uri: 'golden-hour://design-kit.css' }), { client: '' }, ctx());
  assert.equal(kit.result.contents[0].text, '.kit {}');
  const bad = await handleRpc(rpc('resources/read', { uri: 'golden-hour://nope' }), { client: '' }, ctx());
  assert.equal(bad.error.code, -32602);
});

test('ping, prompts/list and an unknown method', async () => {
  assert.deepEqual((await handleRpc(rpc('ping'), { client: '' }, ctx())).result, {});
  assert.deepEqual((await handleRpc(rpc('prompts/list'), { client: '' }, ctx())).result, { prompts: [] });
  const out = await handleRpc(rpc('bogus/method'), { client: '' }, ctx());
  assert.equal(out.error.code, -32601);
});

test('handleRpcBody handles a batch and drops notifications', async () => {
  const session = { client: '' };
  const out = await handleRpcBody([
    rpc('initialize', { clientInfo: { name: 'Friday' } }, 1),
    { jsonrpc: '2.0', method: 'notifications/initialized' },
    rpc('ping', {}, 2),
  ], session, ctx());
  assert.deepEqual(out.map((m) => m.id), [1, 2]);
  assert.equal(session.client, 'Friday');
  assert.equal(await handleRpcBody([{ jsonrpc: '2.0', method: 'notifications/initialized' }], session, ctx()), null);
  assert.equal((await handleRpcBody(rpc('ping', {}, 3), session, ctx())).id, 3);
});
