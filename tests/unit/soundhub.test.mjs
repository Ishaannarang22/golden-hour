// The offscreen sound hub: who owns the sound, the reload grace, closing tabs, and what every tab is told.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHub, GRACE, IDLE } from '../../extension/js/soundhub.js';

function setup() {
  const calls = [];
  let report;
  const engine = {
    start: async (id, url, o) => { calls.push(['start', id, url, o.vol, o.fade]); },
    stop: async (secs) => { calls.push(['stop', secs]); },
    setVolume: (v) => calls.push(['volume', v]),
    pause: () => calls.push(['pause']),
    onError: (fn) => { report = fn; },
  };
  let clock = 0;
  const timers = new Map();
  let next = 0;
  const later = (fn, ms) => { timers.set(++next, { fn, at: clock + ms }); return next; };
  const cancel = (id) => timers.delete(id);
  async function tick(ms) {
    clock += ms;
    for (const [id, t] of [...timers].sort((a, b) => a[1].at - b[1].at)) {
      if (t.at <= clock && timers.has(id)) { timers.delete(id); t.fn(); }
    }
    await new Promise((r) => setImmediate(r));
  }
  let closed = 0;
  const hub = createHub({ engine, close: () => { closed++; }, later, cancel });
  const tab = (id) => {
    const port = { tab: id, seen: [], post: (m) => port.seen.push(m) };
    port.last = () => port.seen.at(-1);
    hub.connect(port);
    return port;
  };
  const flush = () => new Promise((r) => setImmediate(r));
  return { hub, calls, tick, tab, flush, closed: () => closed, report: (e) => report(e) };
}
const rain = { id: 'rain', volume: 0.4 };

test('a new tab hears what is playing; playing tells every tab', async () => {
  const { hub, calls, tab, flush } = setup();
  const a = tab(1);
  assert.equal(a.last().id, null);
  const b = tab(2);
  hub.set(a, { ...rain, seq: 1 });
  await flush();
  assert.deepEqual(calls, [['start', 'rain', '', 0.4, 1.6]]);
  assert.deepEqual(a.last(), { type: 'state', seq: 1, id: 'rain', url: '', paused: false, volume: 0.4 });
  assert.equal(b.last().id, 'rain');
  assert.equal(b.last().seq, 0, 'each tab hears its own last wish number');
  assert.equal(tab(3).last().id, 'rain');
});

test('asking again for what plays changes only the volume; pausing and playing on keep the same scene', async () => {
  const { hub, calls, tab, flush } = setup();
  const a = tab(1);
  hub.set(a, rain);
  hub.set(a, { ...rain, volume: 0.2 });
  hub.set(a, { ...rain, volume: 0.2, paused: true });
  hub.set(a, { ...rain, volume: 0.2, paused: false });
  await flush();
  assert.deepEqual(calls.map((c) => c[0]), ['start', 'volume', 'pause', 'start']);
  assert.equal(a.last().paused, false);
});

test('a reload of the owner tab inside the grace never stops the sound', async () => {
  const { hub, calls, tab, tick } = setup();
  const a = tab(1);
  hub.set(a, rain);
  hub.disconnect(a);
  await tick(GRACE - 200);
  tab(1);                       // the reloaded page connects again
  await tick(GRACE * 3);
  assert.equal(hub.state().id, 'rain');
  assert.ok(!calls.some((c) => c[0] === 'stop'));
});

test('the owner tab leaving Golden Hour ends the sound after the grace and tells the others', async () => {
  const { hub, calls, tab, tick } = setup();
  const a = tab(1);
  const b = tab(2);
  hub.set(a, rain);
  hub.disconnect(a);
  await tick(GRACE - 1);
  assert.equal(hub.state().id, 'rain');
  await tick(2);
  assert.equal(hub.state().id, null);
  assert.deepEqual(calls.at(-1), ['stop', 1.2]);
  assert.equal(b.last().id, null);
});

test('closing the owner tab ends the sound at once; closing another tab does not', async () => {
  const { hub, calls, tab, flush } = setup();
  const a = tab(1);
  const b = tab(2);
  hub.set(a, rain);
  hub.disconnect(b);
  hub.closed(2);
  assert.equal(hub.state().id, 'rain');
  hub.disconnect(a);
  hub.closed(1);
  await flush();
  assert.equal(hub.state().id, null);
  assert.deepEqual(calls.at(-1), ['stop', 0.4]);
});

test('the sound follows the tab that last played it', async () => {
  const { hub, tab, tick } = setup();
  const a = tab(1);
  const b = tab(2);
  hub.set(a, rain);
  hub.set(b, { ...rain, volume: 0.6 });
  hub.disconnect(a);
  hub.closed(1);
  await tick(GRACE * 2);
  assert.equal(hub.state().id, 'rain');
  assert.equal(hub.state().owner, 2);
});

test('stopping ends it for everyone, and the document closes itself once nothing plays', async () => {
  const { hub, tab, tick, closed } = setup();
  const a = tab(1);
  const b = tab(2);
  hub.set(a, rain);
  await tick(IDLE * 2);
  assert.equal(closed(), 0, 'stays while something plays');
  hub.set(b, { id: null, seq: 4 });
  assert.equal(a.last().id, null);
  assert.equal(b.last().seq, 4);
  await tick(IDLE - 1);
  assert.equal(closed(), 0);
  hub.set(a, { id: 'ocean' });   // a new sound in time keeps it open
  await tick(IDLE * 2);
  assert.equal(closed(), 0);
  hub.set(a, { id: null });
  await tick(IDLE);
  assert.equal(closed(), 1);
});

test('a scene asked for paused waits to be played; custom streams keep their URL', async () => {
  const { hub, calls, tab, flush } = setup();
  const a = tab(1);
  hub.set(a, { id: 'custom', url: 'https://radio.example/stream', paused: true });
  await flush();
  assert.deepEqual(calls, [['stop', 0.4]]);
  hub.set(a, { id: 'custom', url: 'https://radio.example/stream' });
  hub.set(a, { id: 'custom', url: 'https://radio.example/other' });
  await flush();
  assert.deepEqual(calls.slice(1).map((c) => c.slice(0, 3)), [['start', 'custom', 'https://radio.example/stream'], ['start', 'custom', 'https://radio.example/other']]);
});

test('an error from the player goes to the owner tab only', () => {
  const { hub, tab, report } = setup();
  const a = tab(1);
  const b = tab(2);
  hub.set(a, { id: 'custom', url: 'https://radio.example/bad' });
  report({ error: 'That URL could not be played.' });
  assert.deepEqual(a.last(), { type: 'error', error: 'That URL could not be played.' });
  assert.notEqual(b.last().type, 'error');
});
