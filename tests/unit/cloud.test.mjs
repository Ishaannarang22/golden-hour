// cloud.js on its own, with a small pretend server: who leads, when it asks, what waits, and signing in and out.
// How it works with the real server is in server/tests/client.test.mjs.
import test, { afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { applyClientOp, createState, publicState } from '../../core/dashboard.mjs';
import { SERVER, backoff } from '../../extension/js/cloud.js';
import { applyOp, replaces } from '../../extension/js/ops.js';
import { addTask, browser, emptyData, sleep, task, until } from './cloud-harness.mjs';

let open = [];
afterEach(() => { open.forEach((b) => b.close()); open = []; });

// Keeps one dashboard and applies each change once. `poll` is how often it asks to be asked.
function pretend({ poll = 60_000 } = {}) {
  const srv = { state: publicState(createState()), rev: 1, seq: 0, commands: [], seen: new Set(), poll, fail: null, email: 'sam@example.com' };
  const reply = (status, body, headers = {}) => new Response(JSON.stringify(body), { status, headers });
  srv.fetch = async (url, init) => {
    const path = new URL(url).pathname;
    const body = init.body ? JSON.parse(init.body) : Object.fromEntries(new URL(url).searchParams);
    await sleep(1);
    const failed = srv.fail?.(path, body);
    if (failed) return failed === 'offline' ? Promise.reject(new TypeError('Failed to fetch')) : reply(failed.status, failed.body || {}, failed.headers);
    if (path === '/v1/auth/exchange') return reply(200, { token: 'secret-token', account: { user: { email: srv.email, name: 'Sam' }, analytics: true } });
    if (path === '/v1/auth/signout') return reply(200, { ok: true });
    if (path === '/v1/import') { for (const k of ['tasks', 'notes']) srv.state = { ...srv.state, [k]: body.data[k] }; srv.rev += 1; }
    const results = (body.ops || []).map(({ opId, op, at }) => {
      if (srv.seen.has(opId)) return { opId, status: 'duplicate' };
      srv.seen.add(opId);
      srv.state = applyOp(srv.state, op, at);
      srv.rev += 1;
      return { opId, status: 'applied' };
    });
    const changed = Number(body.rev ?? -1) !== srv.rev;
    const commands = body.seq == null ? [] : srv.commands.filter((c) => c.seq > Number(body.seq));
    return reply(200, { changed, rev: srv.rev, seq: srv.seq, ...(changed ? { state: srv.state, layout: [] } : {}), commands, poll: { visible: srv.poll, hidden: 0 }, results });
  };
  return srv;
}
const goodWindow = async (url) => `https://ext.chromiumapp.org/golden-hour?${new URLSearchParams({ code: 'c', state: new URL(url).searchParams.get('state') })}`;
function setup(options) {
  const srv = pretend(options);
  const b = browser({ fetch: srv.fetch, signInWindow: goodWindow });
  open.push(b);
  return { srv, b };
}
const syncs = (b) => b.requests.filter((r) => /\/v1\/(sync|ops)/.test(r.url));

test('ops: every change does here what it does on the server', () => {
  const at = Date.now();
  const state = publicState(createState());
  Object.assign(state, {
    tasks: [task('A', 'a'), task('B', 'b')], goal: { text: 'Go', date: '2026-01-01', done: false }, top: { items: [{ id: 't', title: 'T', done: false }], at: 0, source: '' },
    notes: [{ id: 'n', text: 'x', updatedAt: 1 }], cards: [{ id: 'c', items: [{ id: 'i', text: 'I', done: false }] }, { id: 'r', removeOnAction: true }, { id: 'w', kind: 'design', design: 'jar', data: { items: [{ id: 'a', done: false }] } }],
    designs: [{ id: 'jar', description: 'A jar', agent: 'X', version: 1, html: '<p>Jar</p>' }, { id: 'other', description: 'Not in use', agent: 'X', version: 1 }], spots: { c: { x: 0, y: 0 } },
    schedules: [{ id: 's' }], view: { id: 'v', startedAt: 'z', cards: [] }, routine: { owner: 'X', items: [{ id: 'q', enabled: true, when: '0 9 * * *', createdAt: at, handedAt: 0 }], lastCheckIn: 0, staleSince: 0 },
  });
  const ops = [
    addTask('New', 'new'), { type: 'task.update', id: 'a', patch: { done: true, title: 'AA' } }, { type: 'task.delete', id: 'b' }, { type: 'task.order', ids: ['b', 'a'] },
    { type: 'goal.set', text: 'New goal' }, { type: 'goal.done', done: true }, { type: 'goal.clear' }, { type: 'top.done', id: 't', done: true },
    { type: 'focus.log', day: '2026-01-01', seconds: 30 }, { type: 'focus.session', day: '2026-01-01' },
    { type: 'card.event', cardId: 'c', eventType: 'check', itemId: 'i', value: true }, { type: 'card.event', cardId: 'r', eventType: 'action', action: 'ok' }, { type: 'card.dismiss', cardId: 'c' },
    { type: 'card.data', cardId: 'w', patch: { 'items.a.done': true, 'items.+': { id: 'b' } } }, { type: 'card.data', cardId: 'w', patch: { 'gone.x': 1 } }, { type: 'card.data', cardId: 'c', patch: { x: 1 } },
    { type: 'card.place', cardId: 'w', box: { x: 0.5, y: 0.25, w: 320, over: true } }, { type: 'card.place', cardId: 'c', box: null }, { type: 'design.delete', id: 'jar' }, { type: 'design.delete', id: 'other' },
    { type: 'card.report', cardId: 'w', report: { width: 1, height: 1, text: '', problems: [] } }, { type: 'design.report', id: 'jar', version: 1, tries: [] },
    { type: 'schedule.cancel', id: 's' }, { type: 'view.end', viewId: 'v', startedAt: 'z' }, { type: 'view.end', viewId: 'other' }, { type: 'wishes.set', text: ' Calm ' },
    { type: 'routine.pause', id: 'q', enabled: false }, { type: 'routine.delete', id: 'q' }, { type: 'note.add', note: { id: 'm', text: 'M', updatedAt: 2 } },
    { type: 'note.update', id: 'n', text: 'y' }, { type: 'note.delete', id: 'n' }, { type: 'widgets.set', kind: 'clocks', items: [{ id: 'k', label: 'Tokyo', tz: 'Asia/Tokyo' }] },
  ];
  const plain = (s) => JSON.parse(JSON.stringify(publicState(s), (k, v) => (/updatedAt|doneAt/.test(k) ? !!v : k === 'at' ? undefined : v)));
  for (const op of ops) {
    const theirs = Object.assign(createState(), structuredClone(state), { top: { ...structuredClone(state.top), finished: [] }, routine: { ...createState().routine, ...structuredClone(state.routine) } });
    applyClientOp(theirs, structuredClone(op));
    const ours = Object.assign(createState(), applyOp(structuredClone(state), op, at));
    assert.deepEqual(plain(ours), plain(theirs), JSON.stringify(op));
  }
});

test('queue: a later version replaces what waits, and a delete takes its thing’s changes along', () => {
  assert.ok(replaces({ type: 'note.update', id: 'n', text: 'b' }, { type: 'note.update', id: 'n', text: 'a' }));
  assert.ok(!replaces({ type: 'note.update', id: 'n', text: 'b' }, { type: 'note.update', id: 'm', text: 'a' }));
  assert.ok(replaces({ type: 'task.delete', id: 't' }, addTask('T', 't')));
  assert.ok(replaces({ type: 'widgets.set', kind: 'clocks', items: [] }, { type: 'widgets.set', kind: 'clocks', items: [1] }));
  const place = (cardId, x) => ({ type: 'card.place', cardId, box: x == null ? null : { x } });
  assert.ok(replaces(place('a', 1), place('a', 0)) && replaces(place('a'), place('a', 0)) && !replaces(place('a', 1), place('b', 0)));
  assert.ok(!replaces({ type: 'card.data', cardId: 'a', patch: { x: 2 } }, { type: 'card.data', cardId: 'a', patch: { y: 1 } }), 'changes to data add up');
  assert.ok(!replaces({ type: 'focus.log', day: 'd', seconds: 1 }, { type: 'focus.log', day: 'd', seconds: 1 }));
});

test('backoff: doubles up to five minutes, and spreads out', () => {
  assert.deepEqual([1, 2, 3].map((n) => backoff(n, () => 1)), [2000, 4000, 8000]);
  assert.equal(backoff(1, () => 0), 1000);
  assert.equal(backoff(50, () => 1), 300_000);
});

test('no account: nothing is asked and nothing waits, but open tabs still follow each other', async () => {
  const { b } = setup();
  const [one, two] = [await b.tab(), await b.tab()];
  one.do(addTask('Here'));
  await until(() => two.titles().length === 1);
  two.do(addTask('There'));
  await until(() => one.titles().length === 2);
  assert.deepEqual([b.requests.length, one.cloud.unsent(), b.local.size], [0, 0, 0]);
});

test('leader: however many tabs are open, one asks, and all of them see', async () => {
  const { srv, b } = setup({ poll: 40 });
  const tabs = [await b.tab(), await b.tab(), await b.tab({ visible: false })];
  await tabs[0].cloud.signIn();
  await until(() => tabs.every((t) => t.cloud.account() && t.cloud.connected()));
  await sleep(200);
  assert.equal(new Set(syncs(b).map((r) => r.tab)).size, 1);
  const [follower, hidden] = [tabs.find((t) => t.visible && t !== syncs(b)[0].tab), tabs[2]];
  follower.do(addTask('From a follower'));
  await until(() => srv.state.tasks.length === 1);
  hidden.do(addTask('From a hidden tab'));
  await until(() => srv.state.tasks.length === 2 && tabs.every((t) => t.titles().length === 2 && !t.cloud.unsent()));
  assert.equal(new Set(syncs(b).map((r) => r.tab)).size, 1);
});

test('leader: nothing is asked while no tab is visible; another tab takes over at once', async () => {
  const { srv, b } = setup({ poll: 30 });
  const [one, two] = [await b.tab(), await b.tab({ visible: false })];
  await one.cloud.signIn();
  await until(() => one.cloud.connected());
  one.show(false);
  await sleep(60);
  const before = syncs(b).length;
  await sleep(150);
  assert.equal(syncs(b).length, before);
  srv.state = { ...srv.state, tasks: [task('Meanwhile')] };
  srv.rev += 1;
  two.show(true);
  await until(() => two.titles().length === 1);
  assert.equal(syncs(b).at(-1).tab, two);
  assert.deepEqual(one.titles(), ['Meanwhile'], 'the hidden tab follows');
  // A change in a hidden tab goes out with nobody watching.
  two.show(false);
  await sleep(60);
  one.do(addTask('Timer done'));
  await until(() => srv.state.tasks.length === 2);
});

test('commands run once, in the tab that leads, also after another takes over', async () => {
  const { srv, b } = setup({ poll: 30 });
  const [one, two] = [await b.tab(), await b.tab({ visible: false })];
  await one.cloud.signIn();
  await until(() => one.cloud.connected());
  srv.commands.push({ seq: ++srv.seq, type: 'photo.next' });
  await until(() => one.commands.length);
  one.show(false);
  two.show(true);
  srv.commands.push({ seq: ++srv.seq, type: 'focus.stop' });
  await until(() => two.commands.length);
  await sleep(80);
  assert.deepEqual([one.commands, two.commands], [[{ type: 'photo.next' }], [{ type: 'focus.stop' }]]);
});

test('errors: waits as long as the server asks, keeps what was typed, then sends it once', async () => {
  const { srv, b } = setup({ poll: 30 });
  const tab = await b.tab();
  await tab.cloud.signIn();
  await until(() => tab.cloud.connected());
  srv.fail = () => ({ status: 503, body: { error: 'Busy', code: 'busy' }, headers: { 'Retry-After': '1' } });
  tab.do(addTask('Kept'));
  await until(() => !tab.cloud.connected());
  const tries = syncs(b).length;
  await sleep(200);
  assert.equal(syncs(b).length, tries, 'no hammering');
  assert.deepEqual([tab.titles(), tab.cloud.unsent()], [['Kept'], 1]);
  srv.fail = null;
  await until(() => !tab.cloud.unsent(), 'another try by itself', 6000);
  assert.equal(srv.state.tasks.length, 1);
});

test('a stream of small news never holds the next request off', async () => {
  const { b } = setup({ poll: 40 });
  const tab = await b.tab();
  await tab.cloud.signIn();
  await until(() => syncs(b).length > 1);
  const before = syncs(b).length;
  for (let i = 0; i < 40; i++) { tab.cloud.nudge(); await sleep(10); }
  assert.ok(syncs(b).length > before + 3, `asked ${syncs(b).length - before} times`);
});

test('after a failure typing does not bring requests forward, coming back does, and the server’s own wait is kept', async () => {
  const { srv, b } = setup({ poll: 40 });
  const tab = await b.tab();
  await tab.cloud.signIn();
  await until(() => tab.cloud.connected());
  srv.fail = () => 'offline';
  await until(() => !tab.cloud.connected());
  const failed = b.requests.length;
  for (let i = 0; i < 10; i++) { tab.do(addTask(`Typed ${i}`)); await sleep(20); }
  assert.equal(b.requests.length, failed);
  srv.fail = () => ({ status: 429, body: { error: 'Slow down.' }, headers: { 'Retry-After': '1' } });
  tab.show(true);
  await until(() => b.requests.length === failed + 1, 'asked at once', 300);
  await sleep(20);
  tab.show(true);
  await sleep(300);
  assert.equal(b.requests.length, failed + 1);
  srv.fail = null;
  await until(() => srv.state.tasks.length === 10, 'all of it to arrive', 6000);
});

test('what waits outlives the tab, and storage that is full', async () => {
  const { srv, b } = setup();
  const one = await b.tab();
  await one.cloud.signIn();
  await until(() => one.cloud.connected());
  srv.fail = () => 'offline';
  one.do(addTask('Typed, then closed'));
  one.cloud.stop();
  b.storageFull = true;
  const two = await b.tab({ data: one.data });
  two.do(addTask('No room to keep it'));
  assert.equal(two.cloud.unsent(), 2);
  srv.fail = null;
  two.cloud.syncNow();
  await until(() => !two.cloud.unsent());
  assert.deepEqual(srv.state.tasks.map((t) => t.title), ['Typed, then closed', 'No room to keep it']);
});

test('one bad change does not hold up the others', async () => {
  const { srv, b } = setup();
  const tab = await b.tab();
  await tab.cloud.signIn();
  await until(() => tab.cloud.connected());
  srv.fail = (path, body) => (body.ops?.some((o) => o.op.task?.title === 'Bad') ? { status: 400, body: { error: 'No.' } } : null);
  for (const t of ['One', 'Bad', 'Two']) tab.do(addTask(t));
  await until(() => !tab.cloud.unsent());
  assert.deepEqual(srv.state.tasks.map((t) => t.title), ['One', 'Two']);
  await until(() => tab.titles().length === 2);
  assert.deepEqual(tab.refused, ['No.']);
});

test('a refused report about a card is let go without a word', async () => {
  const { srv, b } = setup();
  const tab = await b.tab();
  await tab.cloud.signIn();
  await until(() => tab.cloud.connected());
  srv.fail = (path, body) => (body.ops?.some((o) => o.op.type === 'card.report') ? { status: 400, body: { error: 'No.' } } : null);
  tab.do({ type: 'card.report', cardId: 'c', report: {} });
  tab.do(addTask('Mine'));
  await until(() => !tab.cloud.unsent());
  assert.deepEqual([srv.state.tasks.length, tab.refused], [1, []]);
});

test('signing in: asks with a hashed secret, and stops when the answer is not for it', async () => {
  const { b } = setup();
  const tab = await b.tab({ data: { ...emptyData(), tasks: [task('Mine')] } });
  b.tabs[0].cloud.stop();
  let asked;
  const other = browser({ fetch: b.fetch, signInWindow: async (url) => { asked = new URL(url); return 'https://ext.chromiumapp.org/golden-hour?code=c&state=someone-else'; } });
  open.push(other);
  const bad = await other.tab({ data: tab.data });
  await assert.rejects(bad.cloud.signIn(), /did not finish/);
  assert.equal(asked.origin, SERVER);
  assert.match(asked.searchParams.get('challenge'), /^[\w-]{43}$/);
  assert.match(asked.searchParams.get('state'), /^[\w-]{8,200}$/);
  assert.deepEqual([other.requests.length, bad.cloud.account(), bad.titles()], [0, null, ['Mine']]);
});

test('the session token stays in the extension’s own storage', async () => {
  const { b } = setup();
  const said = [];
  const real = { ...console };
  for (const k of ['log', 'warn', 'error', 'info', 'debug']) console[k] = (...a) => said.push(a.join(' '));
  try {
    const tab = await b.tab();
    await tab.cloud.signIn();
    await until(() => tab.cloud.connected());
    tab.do(addTask('x'));
    await until(() => !tab.cloud.unsent());
    assert.equal(b.saved.cloud.token, 'secret-token');
    assert.ok(!JSON.stringify([...b.local]).includes('secret-token'));
    assert.ok(!JSON.stringify(tab.cloud.account()).includes('secret-token'));
    assert.ok(b.requests.every((r) => !r.url.includes('secret-token')));
  } finally { Object.assign(console, real); }
  assert.ok(!said.some((x) => x.includes('secret-token')));
});

test('signing out: every tab hears it, asks nothing more, and keeps what it shows', async () => {
  const { b } = setup({ poll: 30 });
  const [one, two] = [await b.tab(), await b.tab()];
  await one.cloud.signIn();
  await until(() => two.cloud.connected());
  one.do(addTask('Stays'));
  await until(() => !one.cloud.unsent());
  await one.cloud.signOut();
  await until(() => !two.cloud.account());
  await sleep(50);
  const asked = b.requests.length;
  await sleep(120);
  assert.equal(b.requests.length, asked);
  assert.deepEqual([one.titles(), two.titles(), b.saved.cloud], [['Stays'], ['Stays'], undefined]);
});

test('a session that ended: signed out once, without losing anything', async () => {
  const { srv, b } = setup({ poll: 30 });
  const [one, two] = [await b.tab(), await b.tab()];
  await one.cloud.signIn();
  await until(() => two.cloud.connected());
  srv.fail = () => ({ status: 401, body: { error: 'You are signed out. Sign in again.' } });
  one.do(addTask('Kept'));
  await until(() => !one.cloud.account() && !two.cloud.account());
  assert.equal(one.signedOut + two.signedOut, 1);
  assert.deepEqual([one.titles(), one.cloud.knows(), b.local.size > 1], [['Kept'], true, true]);
});
