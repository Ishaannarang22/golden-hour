// Designs through a real bridge: over HTTP and MCP, with a dashboard that answers on the live stream.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { freePort, startBridge, stopBridge, tempHome } from './bridge-harness.mjs';

const json = { 'Content-Type': 'application/json' };
const home = tempHome('gh-designs-');
const jar = { id: 'jar', description: 'A jar that fills', shape: { n: 'number' }, sample: { n: 1 }, html: '<p>Jar</p>' };
let port, base, bridge, session;
const post = (path, body, headers = {}) => fetch(`${base}${path}`, { method: 'POST', headers: { ...json, ...headers }, body: JSON.stringify(body) });
const state = async () => (await fetch(`${base}/api/state`)).json();
async function mcp(name, args) {
  const r = await post('/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, { 'Mcp-Session-Id': session });
  return (await r.json()).result;
}
// A dashboard: reads the stream and answers what `on` returns as ops.
async function dashboard(on) {
  const stop = new AbortController();
  const res = await fetch(`${base}/api/stream`, { signal: stop.signal });
  (async () => {
    let text = '';
    for await (const chunk of res.body) {
      text += Buffer.from(chunk).toString();
      for (let i; (i = text.indexOf('\n\n')) >= 0; text = text.slice(i + 2)) {
        const [, event, data] = text.slice(0, i).match(/^event: (\w+)\ndata: (.*)$/s) || [];
        const ops = event && on(event, JSON.parse(data));
        if (ops) await post('/api/ops', { ops });
      }
    }
  })().catch(() => {});
  return () => stop.abort();
}

before(async () => {
  port = await freePort();
  base = `http://127.0.0.1:${port}`;
  bridge = await startBridge(port, home);
  const r = await post('/mcp', { jsonrpc: '2.0', id: 1, method: 'initialize', params: { clientInfo: { name: 'claude-ai' } } });
  session = r.headers.get('mcp-session-id');
});
after(async () => { await stopBridge(bridge); fs.rmSync(home, { recursive: true, force: true }); });

test('no tab open: a design is saved and used, and the answers say nobody has seen it', async () => {
  assert.match((await mcp('save_design', jar)).content[0].text, /Saved design jar \(version 1\)\.\nNo tab is open to try it on/);
  assert.match((await mcp('put_card', { card: { id: 'bike', design: 'jar', data: { n: 3 } } })).content[0].text, /Placed card/);
  const bad = await mcp('put_card', { card: { design: 'nothing' } });
  assert.equal(bad.isError, true);
  assert.match(bad.content[0].text, /There are: jar, work-board/);
  const s = await state();
  assert.deepEqual([s.cards[0].design, s.cards[0].data, s.designs.find((d) => d.id === 'jar').html], ['jar', { n: 3 }, '<p>Jar</p>']);
});

test('a dashboard tries a new version and reports a card, and both come back in the answers', async () => {
  const told = [];
  const close = await dashboard((event, data) => {
    if (event === 'command' && data.type === 'design.try') return [{ type: 'design.report', id: data.id, version: data.version, tries: [{ with: 'sample', width: 300, height: 88, text: 'Jar 1', problems: [] }] }];
    const c = event === 'state' && data.cards.find((x) => x.id === 'bike');
    if (!c || told.includes(c.updatedAt)) return null;
    told.push(c.updatedAt);
    return [{ type: 'card.report', cardId: 'bike', of: c.updatedAt, report: { width: 300, height: 120, text: `Jar ${c.data.n}`, problems: c.data.n > 5 ? [{ kind: 'error', message: 'too full' }] : [] } }];
  });
  try {
    assert.match((await mcp('save_design', { id: 'jar', html: '<p>Better</p>' })).content[0].text, /Improved design jar \(version 2\)\. In use by bike, which follows it now\.\nTried it on an open dashboard: 88 px tall at 300 wide\.\nNo problems/);
    assert.match((await mcp('put_card', { card: { id: 'bike', patch: { n: 4 } } })).content[0].text, /300 px wide and 120 px tall, with no problems\. It reads: "Jar 4"/);
    assert.match((await mcp('put_card', { card: { id: 'bike', patch: { n: 9 } } })).content[0].text, /but it threw an error: too full/);
  } finally { close(); }
});

test('what the person changes, moves and deletes reaches the state and the agent', async () => {
  await mcp('get_events', {});
  await post('/api/ops', { ops: [{ type: 'card.data', cardId: 'bike', patch: { n: 5 } }, { type: 'card.place', cardId: 'bike', box: { x: 1, y: 0.2, w: 320 } }] });
  let s = await state();
  assert.deepEqual([s.cards[0].data.n, s.spots.bike.w], [5, 320]);
  assert.deepEqual(JSON.parse((await mcp('get_events', {})).content[0].text).map((e) => [e.type, e.patch]), [['change', { n: 5 }]]);
  await post('/api/ops', { ops: [{ type: 'design.delete', id: 'jar' }] });
  s = await state();
  assert.deepEqual([s.cards, s.designs], [[], []]);
});

test('designs and spots survive a restart', async () => {
  await mcp('save_design', jar);
  await post('/api/ops', { ops: [{ type: 'card.place', cardId: 'bike', box: { x: 0, y: 1 } }] });
  await stopBridge(bridge);
  bridge = await startBridge(port, home);
  const s = await state();
  assert.equal(s.designs[0].id, 'jar');
  assert.equal(s.spots.bike.y, 1);
});
