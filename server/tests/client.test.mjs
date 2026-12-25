// The extension's side of sync (extension/js/cloud.js) against this server's real code and database.
import test, { after, afterEach, before } from 'node:test';
import assert from 'node:assert/strict';
import { addTask, browser, emptyData, sleep, task, until } from '../../tests/unit/cloud-harness.mjs';
import { currentLayout } from '../../extension/js/layout.js';
import { EXT, EXT_ORIGIN, ORIGIN, start } from './harness.mjs';

let s;
let open = [];
before(async () => { s = await start({ env: { POLL_MS: '5000' } }); });
afterEach(() => { open.forEach((b) => b.close()); open = []; });
after(() => s.close());

// Requests go to the server's function, with the Origin Chrome adds. `email` is who signs in on the web page.
function chrome(email) {
  const b = browser({
    fetch: (url, init) => (b.offline ? Promise.reject(new TypeError('Failed to fetch')) : s.app(new Request(ORIGIN + new URL(url).pathname + new URL(url).search, { ...init, keepalive: false, headers: { ...init.headers, Origin: EXT_ORIGIN, 'x-forwarded-for': '198.51.100.200' } }))),
    async signInWindow(url) {
      const cookie = await s.webSignIn(b.email);
      const { body } = await s.call('POST', '/connect/extension', { origin: ORIGIN, cookie, body: { query: new URL(url).search.slice(1) } });
      assert.ok(body.url.startsWith(`https://${EXT}.chromiumapp.org/`));
      return body.url;
    },
  });
  b.email = email;
  open.push(b);
  return b;
}
const stateOf = async (b) => (await s.call('GET', '/v1/sync', { token: b.saved.cloud.token })).body.state;

test('client: a first sign-in brings what the browser has, and a second browser sees it', async () => {
  const a = chrome('ann@example.com');
  const one = await a.tab({ data: { ...emptyData(), tasks: [task('From before')], notes: [{ id: 'n1', text: 'Mine', updatedAt: 5, source: 'you' }] } });
  await one.cloud.signIn();
  await until(() => one.cloud.connected());
  assert.equal(one.cloud.account().email, 'ann@example.com');
  one.do(addTask('After'));
  await until(async () => (await stateOf(a)).tasks.length === 2);
  const b = chrome('ann@example.com');
  const two = await b.tab({ data: { ...emptyData(), tasks: [task('From the laptop')] } });
  await two.cloud.signIn();
  await until(() => two.data.tasks.length === 3);
  assert.deepEqual(two.titles().sort(), ['After', 'From before', 'From the laptop']);
  assert.equal(two.data.notes[0].text, 'Mine');
  one.cloud.syncNow();
  await until(() => one.data.tasks.length === 3);
});

test('client: work done offline is kept, sent once, and lands in order', async () => {
  const b = chrome('bob@example.com');
  const tab = await b.tab();
  await tab.cloud.signIn();
  await until(() => tab.cloud.connected());
  b.offline = true;
  tab.do(addTask('On the train', 'x'));
  tab.do({ type: 'task.update', id: 'x', patch: { title: 'On the plane' } });
  tab.do({ type: 'note.add', note: { id: 'n', text: 'a', updatedAt: 1, source: 'you' } });
  for (const text of ['ab', 'abc', 'abcd']) tab.do({ type: 'note.update', id: 'n', text });
  tab.do({ type: 'focus.log', day: '2026-12-01', seconds: 90 });
  await until(() => !tab.cloud.connected());
  assert.equal(tab.cloud.unsent(), 5, 'only the last words of the note wait');
  b.offline = false;
  // The answer to the first try is lost on the way back, so everything is sent again.
  const real = b.fetch;
  let lost = 0;
  b.fetch = async (url, init) => { const r = await real(url, init); if (init.method === 'POST' && !lost++) throw new TypeError('Failed to fetch'); return r; };
  await until(() => { tab.seen(); return tab.cloud.connected() && !tab.cloud.unsent(); });
  assert.ok(lost > 1);
  const state = await stateOf(b);
  assert.deepEqual([state.tasks.map((t) => t.title), state.notes[0].text, state.focusLog['2026-12-01']], [['On the plane'], 'abcd', 90]);
  assert.deepEqual([tab.titles(), tab.data.focusLog['2026-12-01']], [['On the plane'], 90]);
});

test('client: a change the server refuses is dropped and the screen put right', async () => {
  const b = chrome('cat@example.com');
  const tab = await b.tab();
  await tab.cloud.signIn();
  await until(() => tab.cloud.connected());
  tab.do(addTask('Fine'));
  tab.do(addTask('x'.repeat(1001)));
  assert.equal(tab.data.tasks.length, 2);
  await until(() => tab.refused.length);
  await until(() => tab.data.tasks.length === 1);
  assert.match(tab.refused[0], /over 1,000 characters/);
  assert.equal(tab.cloud.unsent(), 0);
});

test('client: a full account still lets go of things, and takes what waited once there is room', async () => {
  const b = chrome('dan@example.com');
  const tab = await b.tab();
  await tab.cloud.signIn();
  await until(() => tab.cloud.connected());
  for (let i = 0; i < 10; i++) tab.do({ type: 'note.add', note: { id: `n${i}`, text: `${i}`.repeat(199_000), updatedAt: 1, source: 'you' } });
  await until(() => !tab.cloud.unsent());
  tab.do({ type: 'note.add', note: { id: 'big', text: 'b'.repeat(150_000), updatedAt: 1, source: 'you' } });
  tab.do({ type: 'note.update', id: 'big', text: 'c'.repeat(150_000) });
  await until(() => tab.cloud.full());
  assert.equal(tab.data.notes.find((n) => n.id === 'big').text[0], 'c', 'still here');
  await until(async () => tab.cloud.unsent() === 2);
  tab.do(addTask('Small'));
  await until(() => tab.cloud.unsent() === 2, 'the small one to go through');
  tab.do({ type: 'note.delete', id: 'n0' });
  await until(() => !tab.cloud.unsent() && !tab.cloud.full());
  const state = await stateOf(b);
  assert.equal(state.notes.find((n) => n.id === 'big').text[0], 'c');
  assert.equal(state.notes.some((n) => n.id === 'n0'), false);
});

test('client: signed out from elsewhere, it keeps everything and sends it after signing in again', async () => {
  const b = chrome('eve@example.com');
  const tab = await b.tab();
  await tab.cloud.signIn();
  await until(() => tab.cloud.connected());
  tab.do(addTask('Before'));
  await until(() => !tab.cloud.unsent());
  await s.call('POST', '/v1/auth/signout', { token: b.saved.cloud.token });
  tab.do(addTask('Too late'));
  await until(() => tab.signedOut === 1);
  assert.equal(tab.cloud.account(), null);
  assert.equal(b.saved.cloud, undefined);
  assert.deepEqual(tab.titles(), ['Before', 'Too late']);
  tab.do(addTask('While out'));
  await tab.cloud.signIn();
  await until(() => tab.cloud.connected() && !tab.cloud.unsent());
  assert.deepEqual((await stateOf(b)).tasks.map((t) => t.title), ['Before', 'Too late', 'While out']);
});

test('client: another account here gets only what was made while signed out', async () => {
  const b = chrome('fay@example.com');
  const tab = await b.tab({ data: { ...emptyData(), tasks: [task('Private to Fay')] } });
  await tab.cloud.signIn();
  await until(() => tab.cloud.connected());
  await tab.cloud.signOut();
  assert.deepEqual(tab.titles(), ['Private to Fay'], 'signing out leaves this browser as it is');
  tab.do(addTask('Typed while out'));
  b.email = 'gus@example.com';
  await tab.cloud.signIn();
  await until(() => tab.cloud.connected() && !tab.cloud.unsent());
  assert.deepEqual((await stateOf(b)).tasks.map((t) => t.title), ['Typed while out']);
  assert.deepEqual(tab.titles(), ['Typed while out']);
});

test('client: an agent’s work arrives: tasks, commands, layout and bus times', async () => {
  const b = chrome('hal@example.com');
  const tab = await b.tab();
  await tab.cloud.signIn();
  await until(() => tab.cloud.connected());
  const { key } = await tab.cloud.api('POST', '/v1/agents', { name: 'Helper', level: 'full' });
  await s.tool(key, 'add_tasks', { tasks: [{ title: 'From my agent' }] });
  // Commands go to tabs the server has heard from, which takes the first request after signing in.
  await until(async () => /^Sent to 1/.test((await s.tool(key, 'start_focus', { minutes: 20 })).body.result), 'the tab to be known');
  await s.tool(key, 'customize', { changes: { clock24: true } });
  await s.tool(key, 'set_departures', { stop: 'Library', departures: [{ route: '4', headsign: 'Depot', at: new Date(Date.now() + 600_000).toISOString() }] });
  tab.cloud.syncNow();
  await until(() => tab.data.tasks.length && tab.commands.length);
  assert.deepEqual(tab.commands, [{ type: 'focus.start', minutes: 20 }]);
  assert.deepEqual(tab.layouts.at(-1).at(-1).changes, { clock24: true });
  assert.deepEqual([tab.data.transit.stop, tab.data.transit.departures[0].route], ['Library', '4']);
  // Kept through a change made here.
  tab.do(addTask('Mine'));
  await until(() => !tab.cloud.unsent());
  assert.equal(tab.data.transit.departures.length, 1);
});

// A signed-in tab, an agent with a design of its own, and a panel on screen that uses it.
async function withPanel(email) {
  const b = chrome(email);
  const tab = await b.tab();
  await tab.cloud.signIn();
  await until(() => tab.cloud.connected());
  const { key } = await tab.cloud.api('POST', '/v1/agents', { name: 'Helper', level: 'full' });
  await s.tool(key, 'save_design', { id: 'jar', description: 'A jar', shape: { items: 'list' }, sample: { items: [] }, html: '<p>Jar</p>' });
  await s.tool(key, 'put_card', { card: { id: 'jar', design: 'jar', place: 'panel', box: { x: 0, y: 0 }, data: { items: [{ id: 'a', done: false }] } } });
  tab.cloud.syncNow();
  await until(() => tab.data.cards.length);
  return { b, tab, key };
}
const placed = (b) => b.requests.filter((r) => r.body?.ops?.some((o) => o.op.type === 'card.place'));

test('client: a panel moved and changed offline is kept through a reload, and reaches the server once', async () => {
  const { b, tab } = await withPanel('kim@example.com');
  assert.deepEqual([tab.data.designs.map((d) => [d.id, d.html]), tab.data.spots], [[['jar', '<p>Jar</p>']], {}]);
  b.offline = true;
  for (const x of [0.1, 0.4, 0.8]) tab.do({ type: 'card.place', cardId: 'jar', box: { x, y: 0.5, w: 320 } });
  tab.do({ type: 'card.data', cardId: 'jar', patch: { 'items.a.done': true } });
  tab.do({ type: 'card.data', cardId: 'jar', patch: { 'items.+': { id: 'b' } } });
  await until(() => !tab.cloud.connected());
  tab.cloud.stop();
  const again = await b.tab({ data: tab.data });
  assert.equal(again.cloud.unsent(), 3, 'only the last place waits, and every change to the data');
  // The first answer is lost on the way back, so all of it is sent twice.
  const real = b.fetch;
  let lost = 0;
  b.fetch = async (url, init) => { const r = await real(url, init); if (init.method === 'POST' && !b.offline && !lost++) throw new TypeError('Failed to fetch'); return r; };
  b.requests.length = 0;
  b.offline = false;
  await until(() => { again.seen(); return again.cloud.connected() && !again.cloud.unsent(); });
  assert.ok(lost > 1 && new Set(placed(b).flatMap((r) => r.body.ops.filter((o) => o.op.type === 'card.place').map((o) => o.opId))).size === 1, 'one change, whatever happened to the answer');
  const state = await stateOf(b);
  assert.deepEqual([state.spots.jar.x, state.cards[0].data.items], [0.8, [{ id: 'a', done: true }, { id: 'b' }]]);
  assert.deepEqual([again.data.spots.jar.x, again.data.cards[0].data.items.length], [0.8, 2]);
  const sent = placed(b).length;
  again.cloud.syncNow();
  await sleep(200);
  assert.equal(placed(b).length, sent, 'and not again');
});

test('client: what the server says never undoes a move or a change still on its way', async () => {
  const { b, tab, key } = await withPanel('lea@example.com');
  // From here on, each answer waits until it is let through.
  const real = b.fetch;
  let hold = true, answered = 0;
  b.fetch = async (url, init) => { const r = await real(url, init); answered += 1; await until(() => !hold, 'the answer to be let through'); return r; };
  await s.tool(key, 'add_tasks', { tasks: [{ title: 'From my agent' }] });
  tab.cloud.syncNow();
  await until(() => answered);
  tab.do({ type: 'card.place', cardId: 'jar', box: { x: 0.8, y: 0.5 } });
  tab.do({ type: 'card.data', cardId: 'jar', patch: { 'items.a.done': true } });
  const shown = [];
  let now = tab.data;
  Object.defineProperty(tab, 'data', { get: () => now, set(v) { now = v; shown.push(v); } });
  hold = false;
  await until(() => !tab.cloud.unsent() && now.tasks.length);
  assert.ok(shown.length > 1, 'an answer from before the move, and one after');
  assert.ok(shown.every((d) => d.spots.jar?.x === 0.8 && d.cards[0].data.items[0].done), 'neither ever flashed back');
  tab.do({ type: 'card.place', cardId: 'jar', box: null });
  tab.do({ type: 'design.delete', id: 'jar' });
  await until(() => !tab.cloud.unsent());
  assert.deepEqual([now.spots, now.cards, now.designs], [{}, [], []]);
});

test('client: a saved design is handed to the tab to try, and how it came out reaches the server', async () => {
  const { b, tab, key } = await withPanel('max@example.com');
  await until(async () => { await s.tool(key, 'save_design', { id: 'jar', html: '<p>Better</p>' }); tab.cloud.syncNow(); await sleep(50); return tab.commands.length; }, 'the design to try');
  const { type, id, version, html, sample } = tab.commands.at(-1);
  assert.deepEqual([type, id, html, sample], ['design.try', 'jar', '<p>Better</p>', { items: [] }]);
  tab.do({ type: 'design.report', id, version, tries: [{ with: 'sample', width: 300, height: 90, text: 'Better', problems: [{ kind: 'error', message: 'Oops' }] }] });
  tab.do({ type: 'card.report', cardId: 'jar', of: tab.data.cards[0].updatedAt, report: { width: 300, height: 90, text: 'Better', problems: [{ kind: 'error', message: 'Oops' }] } });
  await until(() => !tab.cloud.unsent());
  assert.match((await s.tool(key, 'get_events')).body.result, /Oops/);
  assert.match((await s.tool(key, 'get_design', { id: 'jar' })).body.result, /"tried"[\s\S]*Oops/);
  assert.equal(tab.refused.length, 0);
  assert.ok(b.requests.length);
});

test('client: a restored backup takes the place of what the account had', async () => {
  const b = chrome('ivy@example.com');
  const tab = await b.tab();
  await tab.cloud.signIn();
  await until(() => tab.cloud.connected());
  tab.do(addTask('Old'));
  await until(() => !tab.cloud.unsent());
  tab.data = { ...emptyData(), tasks: [task('Restored')] };
  tab.cloud.pushAll();
  await until(() => !tab.cloud.unsent());
  assert.deepEqual((await stateOf(b)).tasks.map((t) => t.title), ['Restored']);
});

test('client: agencies the person added, and their keys, never leave the browser', async () => {
  const b = chrome('joy@example.com');
  const secret = 'key-that-stays-home';
  const settings = { clock24: false, transit: { agency: 'own-1', stop: '7', own: [{ id: 'own-1', name: 'Village Bus', url: `https://bus.example.test/?key=${secret}`, key: secret }] } };
  const tab = await b.tab({ data: { ...emptyData(), tasks: [task('One')] }, status: () => ({ presence: { focusMode: false }, layout: currentLayout(settings), calendar: null }) });
  await tab.cloud.signIn();
  await until(() => tab.cloud.connected());
  tab.do(addTask('Two'));
  await until(() => !tab.cloud.unsent());
  tab.cloud.pushAll();
  await until(() => !tab.cloud.unsent());
  await tab.cloud.bring({ ...tab.data, settings });
  await until(() => b.requests.some((r) => r.body?.layout));
  const sent = b.requests.map((r) => r.url + (r.text || '')).join('\n');
  assert.ok(!sent.includes(secret) && !sent.includes('Village Bus') && !/"own"|"key"/.test(sent));
});

test('client: signing out ends the session on the server; deleting the account forgets it here', async () => {
  const b = chrome('kim@example.com');
  const tab = await b.tab();
  await tab.cloud.signIn();
  await until(() => tab.cloud.connected());
  tab.do(addTask('Last thing'));
  const { token } = b.saved.cloud;
  await tab.cloud.signOut();
  assert.equal((await s.call('GET', '/v1/sync', { token })).status, 401);
  await tab.cloud.signIn();
  await until(() => tab.cloud.connected());
  assert.deepEqual((await stateOf(b)).tasks.map((t) => t.title), ['Last thing']);
  await tab.cloud.deleteAccount();
  assert.equal(tab.cloud.knows(), false);
  assert.deepEqual(tab.titles(), ['Last thing']);
  await sleep(10);
});
