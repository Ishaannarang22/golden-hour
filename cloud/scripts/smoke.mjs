#!/usr/bin/env node
// End-to-end check of the Worker and the UserDash Durable Object.
//   npm run smoke                        against `wrangler dev` on http://localhost:8787
//   npm run smoke -- http://localhost:9000
// Dev mode reaches a user's Durable Object through the /__dev/<name>/... routes, which only
// exist when PUBLIC_ORIGIN is http://localhost. Uses Node's global WebSocket and fetch.

const BASE = (process.argv[2] || 'http://localhost:8787').replace(/\/$/, '');
const WS_BASE = BASE.replace(/^http/, 'ws');
const USER = 'test';
const BUSY = 'Too many requests. Try again in a minute.';

let failed = false;
async function step(name, fn) {
  try {
    await fn();
    console.log(`ok    ${name}`);
  } catch (e) {
    failed = true;
    console.log(`FAIL  ${name}: ${e.message}`);
  }
}
function check(cond, message) {
  if (!cond) throw new Error(message);
}

// A socket whose messages can be awaited in order. waitFor skips messages that don't match.
function openSocket(name) {
  const ws = new WebSocket(`${WS_BASE}/__dev/${name}/sync`, ['golden-hour']);
  const inbox = [];
  const waiters = [];
  let closed = null;
  const deliver = () => {
    for (const w of [...waiters]) {
      while (inbox.length) {
        const msg = inbox.shift();
        if (w.match(msg)) { waiters.splice(waiters.indexOf(w), 1); clearTimeout(w.timer); w.resolve(msg); break; }
      }
    }
  };
  ws.addEventListener('message', (e) => { inbox.push(JSON.parse(e.data)); deliver(); });
  const closedPromise = new Promise((resolve) => ws.addEventListener('close', (e) => { closed = e; resolve(e); }));
  const opened = new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve);
    ws.addEventListener('error', () => reject(new Error('WebSocket failed to open')));
  });
  opened.catch(() => {}); // reported by the step that awaits it
  return {
    ws,
    opened,
    send: (msg) => ws.send(JSON.stringify(msg)),
    waitFor(match, what, ms = 5000) {
      return new Promise((resolve, reject) => {
        const w = { match, resolve, timer: setTimeout(() => { waiters.splice(waiters.indexOf(w), 1); reject(new Error(`no ${what} within ${ms / 1000} s`)); }, ms) };
        waiters.push(w);
        deliver();
      });
    },
    drain() { inbox.length = 0; },
    pending: () => [...inbox],
    closed: (ms = 5000) => (closed ? Promise.resolve(closed) : Promise.race([
      closedPromise,
      new Promise((_, reject) => setTimeout(() => reject(new Error(`socket still open after ${ms / 1000} s`)), ms)),
    ])),
  };
}

let rpcId = 0;
async function mcp(name, method, params, sessionId) {
  const r = await fetch(`${BASE}/__dev/${name}/mcp`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(sessionId ? { 'Mcp-Session-Id': sessionId } : {}) },
    body: JSON.stringify({ jsonrpc: '2.0', id: ++rpcId, method, params }),
  });
  check(r.status === 200, `${method} answered ${r.status}`);
  return { body: await r.json(), sessionId: r.headers.get('mcp-session-id') };
}
async function tool(name, toolName, args, sessionId) {
  const { body } = await mcp(name, 'tools/call', { name: toolName, arguments: args }, sessionId);
  check(body.result, `${toolName} gave no result: ${JSON.stringify(body)}`);
  return { text: body.result.content[0].text, isError: !!body.result.isError };
}
async function deleteUser(name) {
  const r = await fetch(`${BASE}/__dev/${name}/delete`, { method: 'POST' });
  check(r.status === 204, `delete answered ${r.status}`);
}
const hasTask = (title) => (m) => m.t === 'state' && m.state.tasks.some((t) => t.title === title);

let sessionId;
await step('start from an empty account', () => deleteUser(USER));
const sock = openSocket(USER);

await step('socket opens with the golden-hour protocol and gets the state', async () => {
  await sock.opened;
  check(sock.ws.protocol === 'golden-hour', `protocol is "${sock.ws.protocol}"`);
  await sock.waitFor((m) => m.t === 'state', 'state');
});

await step('hello and an ops batch are acked, then the state has the task', async () => {
  sock.send({ t: 'hello', timeZone: 'America/Los_Angeles', mode: 'replay' });
  await sock.waitFor((m) => m.t === 'state', 'state after hello');
  const task = { id: 'smoke-1', title: 'Smoke from a tab', done: false, list: 'today', createdAt: Date.now(), doneAt: null, source: 'me' };
  sock.send({ t: 'ops', ops: [{ opId: 'smoke-op-1', at: Date.now(), type: 'task.add', task }] });
  const ack = await sock.waitFor((m) => m.t === 'ack', 'ack');
  check(ack.opIds.includes('smoke-op-1'), `ack lists ${JSON.stringify(ack.opIds)}`);
  const next = await sock.waitFor(() => true, 'message after ack');
  check(hasTask('Smoke from a tab')(next), `after the ack came ${JSON.stringify(next).slice(0, 200)}`);
});

await step('an MCP add_tasks call is broadcast to the socket', async () => {
  const init = await mcp(USER, 'initialize', { protocolVersion: '2025-06-18', clientInfo: { name: 'claude-ai' } });
  check(init.body.result?.serverInfo?.name === 'golden-hour', 'initialize did not name golden-hour');
  sessionId = init.sessionId;
  check(sessionId, 'no Mcp-Session-Id');
  const out = await tool(USER, 'add_tasks', { tasks: [{ title: 'Smoke from MCP' }] }, sessionId);
  check(!out.isError, out.text);
  const msg = await sock.waitFor(hasTask('Smoke from MCP'), 'state broadcast');
  const task = msg.state.tasks.find((t) => t.title === 'Smoke from MCP');
  check(task.source === 'claude', `the session's client was not used (source ${task.source})`);
});

await step('a scheduled message reaches the open tab as a command', async () => {
  const at = new Date(Date.now() + 5000).toISOString();
  const out = await tool(USER, 'schedule', { at, name: 'Smoke', do: { type: 'message', text: 'Smoke reminder' } }, sessionId);
  check(!out.isError, out.text);
  const msg = await sock.waitFor((m) => m.t === 'command', 'command', 15_000);
  check(msg.command?.type === 'notify' && msg.command.text === 'Smoke reminder', JSON.stringify(msg));
});

await step('a save over 5 MB is refused and nothing changes', async () => {
  await new Promise((r) => setTimeout(r, 500)); // let the alarm's own state broadcast arrive first
  sock.drain();
  const out = await tool(USER, 'add_note', { text: 'x'.repeat(5_000_001) }, sessionId);
  check(out.isError && /over 5 MB/.test(out.text), `add_note answered: ${out.text.slice(0, 120)}`);
  const notes = await tool(USER, 'list_notes', {}, sessionId);
  check(notes.text === '[]', `notes now ${notes.text.slice(0, 80)}`);
  await new Promise((r) => setTimeout(r, 300));
  check(!sock.pending().some((m) => m.t === 'state'), 'a refused save was broadcast');
});

await step('deleting everything closes the socket with 4001', async () => {
  await deleteUser(USER);
  const e = await sock.closed();
  check(e.code === 4001, `closed with ${e.code} ${e.reason}`);
  const tasks = await tool(USER, 'list_tasks', { list: 'all' });
  check(tasks.text === '[]', `tasks after delete: ${tasks.text.slice(0, 80)}`);
});

await step('with no tab open, a scheduled message becomes a card', async () => {
  const name = `no-tab-${Date.now()}`;
  const at = new Date(Date.now() + 2000).toISOString();
  const out = await tool(name, 'schedule', { at, name: 'Stretch', do: { type: 'message', text: 'Time to stretch' } });
  check(!out.isError, out.text);
  await new Promise((r) => setTimeout(r, 5000));
  const cards = JSON.parse((await tool(name, 'list_cards', {})).text);
  check(cards.some((c) => c.title === 'Stretch' && c.text === 'Time to stretch' && c.expiresAt), `cards: ${JSON.stringify(cards).slice(0, 200)}`);
  await deleteUser(name);
});

await step('MCP calls over 120 a minute are refused', async () => {
  const name = `limit-mcp-${Date.now()}`;
  for (let i = 0; i < 120; i++) {
    const out = await tool(name, 'list_tasks', {});
    check(!out.isError, `call ${i + 1} refused: ${out.text}`);
  }
  const out = await tool(name, 'list_tasks', {});
  check(out.isError && out.text === BUSY, `call 121 answered: ${out.text}`);
  await deleteUser(name);
});

await step('sync messages over 600 a minute are refused', async () => {
  const name = `limit-sync-${Date.now()}`;
  const s = openSocket(name);
  await s.opened;
  for (let i = 0; i < 601; i++) s.send({ t: 'presence', focusMode: false });
  const err = await s.waitFor((m) => m.t === 'error', 'error');
  check(err.message === BUSY, `error was ${err.message}`);
  await deleteUser(name);
  await s.closed();
});

if (failed) {
  console.log('\nSmoke test failed.');
  process.exit(1);
}
console.log('\nAll smoke steps passed.');
process.exit(0);
