import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPair } from 'jose';
import * as core from '../src/adapter.mjs';
import { LEVELS, allows, levelFor } from '../src/permissions.mjs';
import { ORIGIN, start } from './harness.mjs';

const CLIENT = 'https://chatgpt.com/oauth/golden-hour.json';
let s, sam;
before(async () => { s = await start(); sam = await s.signIn('sam@example.com'); });
after(() => s.close());

const connect = async (who, level, query = s.neon.oauthQuery()) => s.call('POST', '/connect/consent', { origin: ORIGIN, cookie: who.web, body: { query, accept: true, level } });

test('permissions: every tool has a level, and an unknown one needs full', () => {
  const names = (level) => core.toolsFor(level).map((t) => t.name);
  assert.ok(names('read').every((n) => core.findTool(n).annotations.readOnlyHint));
  for (const n of ['put_card', 'show_view', 'set_routine', 'check_in', 'show_message', 'set_departures']) { assert.ok(names('show').includes(n)); assert.ok(!names('read').includes(n)); }
  for (const n of ['add_tasks', 'delete_task', 'set_main_goal', 'set_top_tasks', 'customize', 'add_note']) { assert.equal(levelFor(core.findTool(n)), 'full'); assert.ok(!names('show').includes(n)); }
  for (const n of ['list_designs', 'get_design']) assert.ok(names('read').includes(n));
  for (const n of ['save_design', 'delete_design', 'not_a_tool_yet']) assert.equal(levelFor(core.findTool(n) || { name: n, annotations: { readOnlyHint: false } }), 'full');
  assert.equal(allows('admin', core.findTool('get_guide')), false);
  assert.deepEqual(Object.keys(LEVELS), ['read', 'show', 'full']);
});

test('tools: a level decides what an agent may do, and the refusal says what to do', async () => {
  const read = await s.agent(sam, 'read');
  const show = await s.agent(sam, 'show');
  const full = await s.agent(sam, 'full');
  assert.equal((await s.tool(read.key, 'get_dashboard')).status, 200);
  for (const [key, name, args] of [[read.key, 'put_card', { card: { text: 'x' } }], [read.key, 'check_in', {}], [show.key, 'add_tasks', { tasks: [{ title: 'x' }] }], [show.key, 'customize', { changes: {} }]]) {
    const no = await s.tool(key, name, args);
    assert.equal(no.status, 403, name);
    assert.equal(no.body.code, 'level');
    assert.match(no.body.error, /golden\.example\.test\/account/);
  }
  assert.equal((await s.tool(show.key, 'put_card', { card: { id: 'c', text: 'x' } })).status, 200);
  const sneaky = await s.tool(show.key, 'schedule', { at: new Date(Date.now() + 1e6).toISOString(), do: { type: 'task', title: 'x' } });
  assert.equal(sneaky.status, 403, 'a scheduled task is still a task');
  assert.equal((await s.tool(show.key, 'schedule', { at: new Date(Date.now() + 1e6).toISOString(), do: { type: 'message', text: 'x' } })).status, 200);
  assert.equal((await s.tool(full.key, 'add_tasks', { tasks: [{ title: 'x' }] })).status, 200);
  const design = { id: 'jar', description: 'A jar', shape: {}, sample: {}, html: '<p>Hi</p>' };
  assert.equal((await s.tool(show.key, 'save_design', design)).status, 403);
  assert.match((await s.tool(full.key, 'save_design', design)).body.result, /Saved design jar/);
  assert.equal((await s.tool(show.key, 'put_card', { card: { id: 'd', design: 'jar', data: { n: 1 } } })).status, 200, 'showing one is not changing one');
  assert.equal((await s.tool(show.key, 'delete_design', { id: 'jar' })).status, 403);
  const state = (await s.sync(sam)).body.state;
  assert.equal(state.tasks.length, 1);
});

test('tools: errors an agent can use', async () => {
  const { key } = await s.agent(sam, 'full', 'Errors');
  const gone = await s.tool(key, 'complete_task', { task: 'nothing like this' });
  assert.equal(gone.status, 400);
  assert.match(gone.body.error, /No task matching/);
  const what = await s.tool(key, 'explode');
  assert.equal(what.status, 404);
  assert.match(what.body.error, /Tools you can call: check_in/);
  assert.equal((await s.call('POST', '/v1/tools/get_guide', { token: key, raw: '{oops' })).status, 400);
  assert.equal((await s.call('POST', '/v1/tools/get_guide', { token: key, raw: '[1]' })).status, 400);
  assert.equal((await s.call('POST', '/v1/tools/get_guide', { token: key, raw: '{}', headers: { 'Content-Type': 'text/plain' } })).status, 415);
  const guide = (await s.tool(key, 'get_guide')).body.result;
  assert.doesNotMatch(guide, /bridge|7788|X-Agent|\/api\/tools/i, 'the guide is about this server');
  const list = await s.call('GET', '/v1/tools', { token: key });
  assert.equal(list.body.level, 'full');
  assert.equal(list.body.tools.length, core.toolsFor('full').length);
});

test('keys: shown once, stored as a hash, and they stop working when removed', async () => {
  const made = await s.agent(sam, 'show', 'Short lived');
  assert.match(made.key, /^gh_agent_[\w-]{32}$/);
  assert.ok(made.prompt.includes(`${ORIGIN}/v1/tools/check_in`) && made.prompt.includes(made.key));
  assert.ok(!made.prompt.includes('set_top_tasks'), 'the prompt names only tools this key may call');
  const { rows } = await s.db.query('select * from agent_keys where id = $1', [made.id]);
  assert.ok(!JSON.stringify(rows).includes(made.key));
  assert.ok(!(await s.call('GET', '/v1/account', { token: sam.token })).text.includes(made.key));
  assert.equal((await s.tool(made.key, 'get_dashboard')).status, 200);
  assert.equal((await s.call('DELETE', `/v1/agents/${made.id}`, { token: sam.token })).status, 200);
  assert.equal((await s.tool(made.key, 'get_dashboard')).status, 401);
  assert.equal((await s.mcp(made.key, 'tools/list')).status, 401);
  assert.equal((await s.call('DELETE', `/v1/agents/${made.id}`, { token: sam.token })).status, 404);
  for (const bad of ['', 'gh_agent_wrong', sam.token, 'a.b.c']) assert.equal((await s.tool(bad, 'get_dashboard')).status, 401);
});

test('keys: names are the person\'s own and unique, and a level can change at once', async () => {
  const a = await s.agent(sam, 'read', 'Helper');
  assert.equal((await s.call('POST', '/v1/agents', { token: sam.token, body: { name: 'HELPER', level: 'read' } })).status, 409);
  assert.equal((await s.call('POST', '/v1/agents', { token: sam.token, body: { name: ' ', level: 'read' } })).status, 400);
  assert.equal((await s.call('POST', '/v1/agents', { token: sam.token, body: { name: 'X', level: 'admin' } })).status, 400);
  assert.equal((await s.call('POST', '/v1/agents', { token: sam.token, body: { name: 'Y', level: 'constructor' } })).status, 400);
  assert.equal(a.prompt, null);
  assert.equal((await s.tool(a.key, 'add_note', { text: 'x' })).status, 403);
  assert.equal((await s.call('PATCH', `/v1/agents/${a.id}`, { token: sam.token, body: { level: 'full' } })).body.level, 'full');
  assert.equal((await s.tool(a.key, 'add_note', { text: 'x' })).status, 200);
});

test('two agents with similar names keep their own cards and events', async () => {
  const one = await s.agent(sam, 'full', 'Claude at work');
  const two = await s.agent(sam, 'full', 'Claude at home');
  await s.mcp(one.key, 'tools/call', { name: 'put_card', arguments: { card: { id: 'work', text: 'w' } } });
  await s.sendOps(sam, [{ opId: 'dismiss-work', op: { type: 'card.dismiss', cardId: 'work' } }]);
  assert.equal((await s.tool(two.key, 'get_events')).body.result, 'No new events.');
  assert.match((await s.tool(one.key, 'get_events')).body.result, /dismiss/);
});

test('mcp: initialize, tools by level, calls, notifications and batches', async () => {
  const { key } = await s.agent(sam, 'show', 'Mcp');
  const init = await s.mcp(key, 'initialize', { protocolVersion: '2025-06-18', clientInfo: { name: 'x' }, capabilities: {} });
  assert.equal(init.status, 200);
  assert.equal(init.body.result.serverInfo.name, 'golden-hour');
  assert.match(init.headers.get('content-type'), /application\/json/);
  const list = (await s.mcp(key, 'tools/list')).body.result.tools.map((t) => t.name);
  assert.ok(list.includes('put_card') && !list.includes('add_tasks'));
  const ok = await s.mcp(key, 'tools/call', { name: 'put_card', arguments: { card: { id: 'm', text: 'hi' } } }, 'a');
  assert.equal(ok.body.id, 'a');
  assert.match(ok.body.result.content[0].text, /Placed card/);
  const no = await s.mcp(key, 'tools/call', { name: 'add_tasks', arguments: { tasks: [{ title: 'x' }] } });
  assert.equal(no.body.result.isError, true);
  assert.match(no.body.result.content[0].text, /needs the "Full help" level/);
  assert.equal((await s.call('POST', '/mcp', { token: key, body: { jsonrpc: '2.0', method: 'notifications/initialized' } })).status, 202);
  const batch = await s.call('POST', '/mcp', { token: key, body: [{ jsonrpc: '2.0', id: 1, method: 'ping' }, { jsonrpc: '2.0', method: 'notifications/x' }, 7] });
  assert.equal(batch.body.length, 2);
  assert.match((await s.mcp(key, 'resources/read', { uri: 'golden-hour://design-kit.css' })).body.result.contents[0].text, /\{/);
  assert.equal((await s.call('POST', '/mcp', { token: key, raw: 'nope' })).body.error.code, -32700);
  assert.equal((await s.call('GET', '/mcp', { token: key })).status, 405);
  assert.equal((await s.mcp(key, 'tools/call', null)).status, 200);
});

test('mcp: without a sign-in it says where to get one', async () => {
  const res = await s.call('POST', '/mcp', { body: { jsonrpc: '2.0', id: 1, method: 'initialize' } });
  assert.equal(res.status, 401);
  const url = /resource_metadata="([^"]+)"/.exec(res.headers.get('www-authenticate'))[1];
  assert.equal(url, `${ORIGIN}/.well-known/oauth-protected-resource/mcp`);
  const meta = (await s.call('GET', new URL(url).pathname)).body;
  assert.equal(meta.resource, `${ORIGIN}/mcp`);
  assert.deepEqual(meta.authorization_servers, [s.config.authUrl]);
  assert.equal((await s.call('GET', '/.well-known/oauth-protected-resource')).body.resource, meta.resource);
  assert.equal((await s.call('GET', '/.well-known/oauth-authorization-server')).body.issuer, s.config.authUrl);
});

test('oauth: a token works only after the person allowed that agent here', async () => {
  const jo = await s.signIn('jo@example.com');
  const token = await s.neon.accessToken(jo.id);
  assert.equal((await s.mcp(token, 'tools/list')).status, 401, 'signed in, never allowed');
  const yes = await connect(jo, 'show');
  assert.equal(yes.status, 200, yes.text);
  assert.match(yes.body.url, /^https:\/\/chatgpt\.com\/connector\/oauth\/abc\?code=/);
  assert.ok(!(await s.mcp(token, 'tools/list')).body.result.tools.some((t) => t.name === 'add_tasks'));
  await s.mcp(token, 'tools/call', { name: 'put_card', arguments: { card: { id: 'o', text: 'x' } } });
  assert.equal((await s.sync(jo)).body.state.cards[0].agent, 'ChatGPT');
  assert.equal((await s.tool(token, 'get_dashboard')).status, 401, 'OAuth tokens are for /mcp only');
  const [agent] = (await s.call('GET', '/v1/account', { token: jo.token })).body.agents;
  assert.equal(agent.kind, 'oauth');
  await s.call('DELETE', `/v1/agents/${agent.id}`, { token: jo.token });
  assert.equal((await s.mcp(token, 'tools/list')).status, 401, 'the token is still signed, but the agent was removed');
  assert.equal((await connect(jo, 'full')).status, 200);
  assert.ok((await s.mcp(token, 'tools/list')).body.result.tools.some((t) => t.name === 'add_tasks'), 'allowed again, with the new level');
});

test('oauth: a wrong issuer, audience, signature, age or shape is refused', async () => {
  const al = await s.signIn('al@example.com');
  await connect(al, 'full');
  assert.equal((await s.mcp(await s.neon.accessToken(al.id), 'ping')).status, 200);
  const other = await generateKeyPair('EdDSA');
  const none = `${btoa('{"alg":"none"}').replace(/=/g, '')}.${btoa(JSON.stringify({ sub: al.id, iss: s.config.authUrl, aud: s.config.mcpUrl, client_id: CLIENT, exp: 9e9 })).replace(/=/g, '')}.`;
  const bad = {
    'issuer of another branch': await s.neon.accessToken(al.id, { issuer: 'https://ep-other.neonauth.example.test/neondb/auth' }),
    'issuer that is only the origin': await s.neon.accessToken(al.id, { issuer: new URL(s.config.authUrl).origin }),
    'another audience': await s.neon.accessToken(al.id, { audience: 'https://elsewhere.test/mcp' }),
    'our origin, not /mcp': await s.neon.accessToken(al.id, { audience: ORIGIN }),
    'another key': await s.neon.accessToken(al.id, { key: other.privateKey }),
    expired: await s.neon.accessToken(al.id, { expires: '-1h' }),
    'no client': await s.neon.accessToken(al.id, { claims: { client_id: undefined } }),
    'another client': await s.neon.accessToken(al.id, { claims: { client_id: 'https://evil.test/c.json' } }),
    'another person': await s.neon.accessToken('someone-else'),
    unsigned: none,
    opaque: 'abcdef',
  };
  for (const [why, token] of Object.entries(bad)) assert.equal((await s.mcp(token, 'ping')).status, 401, why);
  assert.equal((await s.mcp(await s.neon.accessToken(al.id, { audience: [s.config.mcpUrl, 'https://other.test'] }), 'ping')).status, 200, 'one of several audiences is fine');
});

test('oauth: signing in goes on to the consent page, and never round in circles', async () => {
  const resume = (query) => s.call('POST', '/connect/resume', { origin: ORIGIN, cookie: sam.web, body: { query } });
  const query = s.neon.oauthQuery();
  assert.equal((await resume(query)).body.url, `${ORIGIN}/connect/consent?${query}`);
  assert.equal((await resume(s.neon.oauthQuery({ prompt: 'login' }))).status, 400);
  assert.equal((await resume(`${query}x`)).status, 400);
});

test('oauth: tampered, refused and unknown requests let nobody in', async () => {
  const di = await s.signIn('di@example.com');
  const agents = async () => (await s.call('GET', '/v1/account', { token: di.token })).body.agents.length;
  const query = s.neon.oauthQuery();
  assert.equal((await connect(di, 'full', query.replace('chatgpt.com%2Fconnector', 'evil.test%2Fconnector'))).status, 400);
  assert.equal((await connect(di, 'admin', query)).status, 400);
  const no = await s.call('POST', '/connect/consent', { origin: ORIGIN, cookie: di.web, body: { query, accept: false } });
  assert.match(no.body.url, /error=access_denied/);
  assert.equal(await agents(), 0);
  assert.equal((await s.call('POST', '/connect/consent', { origin: 'https://evil.test', cookie: di.web, body: { query, accept: true, level: 'full' } })).status, 403);
  assert.equal((await s.call('POST', '/connect/consent', { origin: ORIGIN, body: { query, accept: true, level: 'full' } })).status, 401);
  s.neon.clients.set('js', { client_id: 'js', client_name: 'x' });
  assert.equal((await connect(di, 'full', s.neon.oauthQuery({ client_id: 'js', redirect_uri: 'javascript:alert(1)//' }))).status, 400);
  assert.equal(await agents(), 0);
});

test('tools are limited per person, with a time to wait', async () => {
  const rae = await s.signIn('rae@example.com');
  const { key } = await s.agent(rae, 'read');
  await s.db.query('update rate_limits set count = 10000');
  const res = await s.tool(key, 'get_dashboard');
  assert.equal(res.status, 200, 'other people\'s counts do not matter');
  await s.db.query('update rate_limits set count = 10000');
  const over = await s.tool(key, 'get_dashboard');
  assert.equal(over.status, 429);
  assert.ok(Number(over.headers.get('retry-after')) > 0);
  await s.db.query('delete from rate_limits');
});
