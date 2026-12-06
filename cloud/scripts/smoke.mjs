#!/usr/bin/env node
// End-to-end check of the Worker and the UserDash Durable Object.
//   npm run smoke                                   against `wrangler dev` on http://localhost:8787
//   npm run smoke -- http://localhost:9000
//   npm run smoke -- https://golden.ishaannarang.xyz   production: public endpoints only
//
// Dev mode needs cloud/.dev.vars (git-ignored) with exactly these four lines:
//   PUBLIC_ORIGIN=http://localhost:8787
//   EXTENSION_IDS=abcdefghijklmnopabcdefghijklmnop
//   GOOGLE_CLIENT_ID=dev-google-client-id
//   GOOGLE_CLIENT_SECRET=dev-google-client-secret
// The Google values are placeholders: the smoke test never signs in with Google. It mints real
// extension sessions with POST /__dev/session and calls MCP through POST /__dev/<sub>/mcp; both
// exist only when PUBLIC_ORIGIN starts with http://localhost. Everything else goes through the real
// routes (/sync, /auth/session, /auth/signout, DELETE /account). Uses Node's global WebSocket and
// fetch; Node's WebSocket sends no Origin, which /sync accepts only in dev.

const BASE = (process.argv[2] || 'http://localhost:8787').replace(/\/$/, '');
const WS_BASE = BASE.replace(/^http/, 'ws');
const DEV = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(BASE);
const DEV_EXT_ORIGIN = 'chrome-extension://abcdefghijklmnopabcdefghijklmnop'; // EXTENSION_IDS in .dev.vars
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

// A real extension session for a test user (dev only).
async function devSession(name) {
  const r = await fetch(`${BASE}/__dev/session`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ sub: name, email: `${name}@example.com`, name: 'Smoke' }),
  });
  check(r.status === 200, `/__dev/session answered ${r.status}`);
  return (await r.json()).token;
}

// A socket whose messages can be awaited in order. waitFor skips messages that don't match.
function openSocket(token) {
  const ws = new WebSocket(`${WS_BASE}/sync`, ['golden-hour', `token.${token}`]);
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
// DELETE /account with a fresh session, from the dev extension's origin.
async function deleteUser(name) {
  const token = await devSession(name);
  const r = await fetch(`${BASE}/account`, { method: 'DELETE', headers: { Authorization: `Bearer ${token}`, Origin: DEV_EXT_ORIGIN } });
  check(r.status === 204, `delete answered ${r.status}`);
  return token;
}
const authSession = (token) => fetch(`${BASE}/auth/session`, { headers: { Authorization: `Bearer ${token}` } });
const hasTask = (title) => (m) => m.t === 'state' && m.state.tasks.some((t) => t.title === title);

// ------------------------------------------------------------ public endpoints (any mode)

await step('authorization server metadata lists S256', async () => {
  const r = await fetch(`${BASE}/.well-known/oauth-authorization-server`);
  check(r.status === 200, `answered ${r.status}`);
  const meta = await r.json();
  check(meta.code_challenge_methods_supported?.includes('S256'), `methods ${JSON.stringify(meta.code_challenge_methods_supported)}`);
  check(meta.registration_endpoint === `${BASE}/register`, `registration_endpoint ${meta.registration_endpoint}`);
  check(meta.scopes_supported?.includes('dashboard'), `scopes ${JSON.stringify(meta.scopes_supported)}`);
});

await step('protected resource metadata names /mcp', async () => {
  const r = await fetch(`${BASE}/.well-known/oauth-protected-resource/mcp`);
  check(r.status === 200, `answered ${r.status}`);
  const meta = await r.json();
  check(meta.resource === `${BASE}/mcp`, `resource ${meta.resource}`);
  check(meta.resource_name === 'Golden Hour', `resource_name ${meta.resource_name}`);
});

await step('POST /mcp without a token is 401 with WWW-Authenticate', async () => {
  const r = await fetch(`${BASE}/mcp`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"jsonrpc":"2.0","id":1,"method":"ping"}' });
  check(r.status === 401, `answered ${r.status}`);
  const challenge = r.headers.get('www-authenticate') || '';
  check(/^Bearer/i.test(challenge) && challenge.includes('oauth-protected-resource'), `WWW-Authenticate: ${challenge}`);
});

await step('/sync from a disallowed origin is 403', async () => {
  // Node's fetch refuses an Upgrade header; the Origin is checked before anything else anyway.
  const r = await fetch(`${BASE}/sync`, { headers: { Origin: 'https://example.com', 'Sec-WebSocket-Protocol': 'golden-hour, token.x' } });
  check(r.status === 403, `answered ${r.status}`);
});

await step('an OPTIONS /account preflight from https://example.com is not allowed', async () => {
  const r = await fetch(`${BASE}/account`, { method: 'OPTIONS', headers: { Origin: 'https://example.com', 'Access-Control-Request-Method': 'DELETE' } });
  check(!r.headers.get('access-control-allow-origin'), `allowed ${r.headers.get('access-control-allow-origin')}`);
});

await step('the website pages are served as HTML, and /privacy names the support email', async () => {
  for (const path of ['/', '/privacy', '/terms', '/support']) {
    const r = await fetch(`${BASE}${path}`);
    check(r.status === 200, `${path} answered ${r.status}`);
    check(/text\/html/.test(r.headers.get('content-type') || ''), `${path} content-type ${r.headers.get('content-type')}`);
  }
  const privacy = await (await fetch(`${BASE}/privacy`)).text();
  check(privacy.includes('ishaannarang22@gmail.com'), '/privacy lacks the support email');
  const css = await fetch(`${BASE}/site.css`);
  check(css.status === 200 && /text\/css/.test(css.headers.get('content-type') || ''), `/site.css answered ${css.status}`);
});

if (!DEV) {
  await step('the dev routes are not there', async () => {
    const r = await fetch(`${BASE}/__dev/session`, { method: 'POST', body: '{"sub":"x"}' });
    check(r.status === 404, `answered ${r.status}`);
  });
  finish();
}

// ------------------------------------------------------------ dev: sessions, sync and MCP

await step('an OPTIONS /account preflight from the dev extension is allowed', async () => {
  const r = await fetch(`${BASE}/account`, { method: 'OPTIONS', headers: { Origin: DEV_EXT_ORIGIN, 'Access-Control-Request-Method': 'DELETE' } });
  check(r.status === 204, `answered ${r.status}`);
  check(r.headers.get('access-control-allow-origin') === DEV_EXT_ORIGIN, `allowed ${r.headers.get('access-control-allow-origin')}`);
  check(/DELETE/.test(r.headers.get('access-control-allow-methods') || ''), 'DELETE not allowed');
});

await step('a session shows the account, and signing out ends only that session', async () => {
  const a = await devSession(USER);
  const b = await devSession(USER);
  const r = await authSession(a);
  check(r.status === 200, `/auth/session answered ${r.status}`);
  const who = await r.json();
  check(who.sub === USER && who.email === `${USER}@example.com`, JSON.stringify(who));
  const out = await fetch(`${BASE}/auth/signout`, { method: 'POST', headers: { Authorization: `Bearer ${a}` } });
  check(out.status === 204, `/auth/signout answered ${out.status}`);
  check((await authSession(a)).status === 401, 'signed-out session still works');
  check((await authSession(b)).status === 200, 'the other session was signed out too');
});

await step('signing out closes that session\'s sockets with 4001, and only those', async () => {
  const aToken = await devSession(USER);
  const a = openSocket(aToken);
  const b = openSocket(await devSession(USER));
  // Say hello first, as a tab does. (Under wrangler dev, a socket that never sent a message stays
  // in CLOSING after the server closes it.)
  for (const s of [a, b]) {
    await s.opened;
    s.send({ t: 'hello', timeZone: 'UTC', mode: 'replay' });
    await s.waitFor((m) => m.t === 'state', 'state');
  }
  const out = await fetch(`${BASE}/auth/signout`, { method: 'POST', headers: { Authorization: `Bearer ${aToken}` } });
  check(out.status === 204, `/auth/signout answered ${out.status}`);
  const e = await a.closed();
  check(e.code === 4001, `closed with ${e.code} ${e.reason}`);
  await new Promise((r) => setTimeout(r, 300));
  check(b.ws.readyState === WebSocket.OPEN, 'the other session\'s socket was closed too');
  b.ws.close();
});

await step('/sync refuses a bad token', async () => {
  const s = openSocket('not-a-session');
  let opened = true;
  try { await s.opened; } catch { opened = false; }
  check(!opened, 'socket opened with a bad token');
});

let sessionId;
let token;
await step('start from an empty account, which ends its sessions', async () => {
  token = await deleteUser(USER);
  check((await authSession(token)).status === 401, 'the session survived DELETE /account');
  token = await devSession(USER);
});
const sock = openSocket(token);

await step('socket opens with the golden-hour protocol and gets the state', async () => {
  await sock.opened;
  check(sock.ws.protocol === 'golden-hour', `protocol is "${sock.ws.protocol}"`);
  const first = await sock.waitFor((m) => m.t === 'state', 'state');
  check(first.empty === true, 'a deleted account, signed in again, is not reported as empty');
});

await step('hello and an ops batch are acked, then the state has the task', async () => {
  sock.send({ t: 'hello', timeZone: 'America/Los_Angeles', mode: 'replay' });
  const reply = await sock.waitFor((m) => m.t === 'state', 'state after hello');
  check(reply.empty === true, 'the reply to a replay hello does not say the cloud is empty');
  const task = { id: 'smoke-1', title: 'Smoke from a tab', done: false, list: 'today', createdAt: Date.now(), doneAt: null, source: 'me' };
  sock.send({ t: 'ops', ops: [{ opId: 'smoke-op-1', at: Date.now(), type: 'task.add', task }] });
  const ack = await sock.waitFor((m) => m.t === 'ack', 'ack');
  check(ack.opIds.includes('smoke-op-1'), `ack lists ${JSON.stringify(ack.opIds)}`);
  const next = await sock.waitFor(() => true, 'message after ack');
  check(hasTask('Smoke from a tab')(next), `after the ack came ${JSON.stringify(next).slice(0, 200)}`);
  sock.send({ t: 'hello', timeZone: 'America/Los_Angeles', mode: 'replay' });
  const saved = await sock.waitFor((m) => m.t === 'state', 'state after a second hello');
  check(!('empty' in saved), 'still reported as empty after a save');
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

await step('set_top_tasks reaches the tab; the tab can check items off but not replace the list', async () => {
  const out = await tool(USER, 'set_top_tasks', { tasks: [{ title: 'Smoke top one', why: 'Today' }, { title: 'Smoke top two' }] }, sessionId);
  check(out.text === 'Top three set: "Smoke top one", "Smoke top two".', out.text);
  const set = await sock.waitFor((m) => m.t === 'state' && m.state.top?.items.length === 2, 'top three broadcast');
  check(set.state.top.source === 'claude' && !('finished' in set.state.top), `top ${JSON.stringify(set.state.top)}`);
  const [one] = set.state.top.items;
  sock.send({ t: 'ops', ops: [{ opId: 'smoke-top-1', at: Date.now(), type: 'top.done', id: one.id, done: true }] });
  await sock.waitFor((m) => m.t === 'state' && m.state.top.items[0].done, 'checked top three');
  sock.drain();
  sock.send({ t: 'import', data: { top: { items: [{ id: 'forged', title: 'Forged', done: true }], finished: [{ title: 'Forged', at: Date.now() }] }, notes: [] } });
  const after = await sock.waitFor((m) => m.t === 'state' && Array.isArray(m.state.notes) && m.state.notes.length === 0, 'state after import');
  check(after.state.top.items.map((t) => t.title).join() === 'Smoke top one,Smoke top two', `top after import ${JSON.stringify(after.state.top.items)}`);
  const dash = JSON.parse((await tool(USER, 'get_dashboard', {}, sessionId)).text);
  check(dash.finishedTopTasks.map((f) => f.title).join() === 'Smoke top one', `finished ${JSON.stringify(dash.finishedTopTasks)}`);
});

await step('MCP answers bad JSON with -32700 and a non-string method without a 500', async () => {
  const bad = await fetch(`${BASE}/__dev/${USER}/mcp`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{nope' });
  check(bad.status === 400, `bad JSON answered ${bad.status}`);
  check((await bad.json()).error?.code === -32700, 'not -32700');
  const odd = await fetch(`${BASE}/__dev/${USER}/mcp`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"jsonrpc":"2.0","id":7,"method":42}' });
  check(odd.status === 200, `method 42 answered ${odd.status}`);
  check((await odd.json()).error?.code === -32600, 'not -32600');
});

await step('a tool that fails midway leaves nothing behind, even after the next save', async () => {
  const out = await tool(USER, 'add_tasks', { tasks: [{ title: 'Smoke half done' }, { title: '' }] }, sessionId);
  check(out.isError && /title is required/.test(out.text), `add_tasks answered: ${out.text}`);
  const next = await tool(USER, 'add_tasks', { tasks: [{ title: 'Smoke after the failure' }] }, sessionId);
  check(!next.isError, next.text);
  const titles = JSON.parse((await tool(USER, 'list_tasks', { list: 'all' }, sessionId)).text).map((t) => t.title);
  check(titles.includes('Smoke after the failure') && !titles.includes('Smoke half done'), `tasks ${titles.join(', ')}`);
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

await step('a sync save over 5 MB is refused with code over_cap and no ack', async () => {
  const out = await tool(USER, 'add_note', { text: 'x'.repeat(4_900_000) }, sessionId);
  check(!out.isError, `add_note answered: ${out.text.slice(0, 120)}`);
  const big = await sock.waitFor((m) => m.t === 'state' && m.state.notes.some((n) => n.text.length > 4_000_000), 'big note broadcast', 15_000);
  sock.drain();
  const note = { id: 'smoke-cap', text: 'y'.repeat(200_000), updatedAt: Date.now() };
  sock.send({ t: 'ops', ops: [{ opId: 'smoke-cap-1', at: Date.now(), type: 'note.add', note }] });
  const answer = await sock.waitFor((m) => m.t === 'error' || m.t === 'ack', 'an answer to the ops');
  check(answer.t === 'error' && answer.code === 'over_cap' && answer.re === 'ops', JSON.stringify(answer).slice(0, 200));
  const id = big.state.notes.find((n) => n.text.length > 4_000_000).id;
  sock.send({ t: 'ops', ops: [{ opId: 'smoke-cap-2', at: Date.now(), type: 'note.delete', id }] });
  await sock.waitFor((m) => m.t === 'ack' && m.opIds.includes('smoke-cap-2'), 'ack for the cleanup');
});

await step('sync errors carry a code and the type they answer', async () => {
  sock.drain();
  sock.ws.send('{nope');
  const bad = await sock.waitFor((m) => m.t === 'error', 'error for bad JSON');
  check(bad.code === 'bad_message' && !('re' in bad), JSON.stringify(bad));
  sock.send({ t: 'bogus' });
  const odd = await sock.waitFor((m) => m.t === 'error', 'error for an unknown type');
  check(odd.code === 'bad_message' && odd.re === 'bogus', JSON.stringify(odd));
  sock.send({ t: 'import', data: {} });
  const none = await sock.waitFor((m) => m.t === 'error', 'error for an empty import');
  check(none.code === 'nothing_to_import' && none.re === 'import', JSON.stringify(none));
});

await step('deleting everything closes the socket with 4002 and ends the session', async () => {
  const r = await fetch(`${BASE}/account`, { method: 'DELETE', headers: { Authorization: `Bearer ${token}`, Origin: DEV_EXT_ORIGIN } });
  check(r.status === 204, `delete answered ${r.status}`);
  check(r.headers.get('access-control-allow-origin') === DEV_EXT_ORIGIN, 'no CORS on the delete');
  const e = await sock.closed();
  check(e.code === 4002, `closed with ${e.code} ${e.reason}`);
  check((await authSession(token)).status === 401, 'the session survived DELETE /account');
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
  const s = openSocket(await devSession(name));
  await s.opened;
  for (let i = 0; i < 601; i++) s.send({ t: 'presence', focusMode: false });
  const err = await s.waitFor((m) => m.t === 'error', 'error');
  check(err.code === 'rate_limited' && err.re === 'presence' && err.message === BUSY, `error was ${JSON.stringify(err)}`);
  await deleteUser(name);
  await s.closed();
});

// Last: it uses up this IP's sign-in allowance for a minute.
await step('sign-in routes answer 429 past 20 a minute from one IP', async () => {
  // An unknown extension ID is refused before anything is written, so this leaves nothing behind.
  const statuses = [];
  for (let i = 0; i < 21; i++) statuses.push((await fetch(`${BASE}/auth/extension?ext=none`, { redirect: 'manual' })).status);
  check(statuses.slice(0, 20).every((s) => s === 400), `first 20 answered ${[...new Set(statuses.slice(0, 20))]}`);
  check(statuses[20] === 429, `the 21st answered ${statuses[20]}`);
});

finish();

function finish() {
  if (failed) {
    console.log('\nSmoke test failed.');
    process.exit(1);
  }
  console.log(`\nAll smoke steps passed${DEV ? '' : ' (public endpoints only)'}.`);
  process.exit(0);
}
