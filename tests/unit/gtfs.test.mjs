// GTFS timetables and live updates, read from a small feed made by hand (tests/fixtures/transit.js). No network.
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeZip, makeUpdates, mapleCity, message } from '../fixtures/transit.js';
import { readTripUpdates, readMessage } from '../../extension/js/transit/protobuf.js';
import { openZip, readRows, readStops, pickable, splitRow, seconds, buildTimetable, scheduled, serviceDay, board, keyed } from '../../extension/js/transit/feed.js';
import { gtfsReader } from '../../extension/js/transit/gtfsreader.js';
import { nextUp } from '../../extension/js/transit/times.js';

const min = 60_000;
const NY = 'America/New_York';
const now = Date.parse('2026-12-02T08:00:00-05:00');   // a Wednesday
const at = (h, m = 0) => h * 3600 + m * 60;
const today = '20261202';
const hm = (ms) => new Date(ms).toLocaleTimeString('en-GB', { timeZone: NY, hour: '2-digit', minute: '2-digit' });

// A server for one zip (and its live updates), with or without the ability to send parts of a file.
function serve(zip, { ranges = true, live, status = {} } = {}) {
  const real = globalThis.fetch;
  const asked = [];
  globalThis.fetch = async (url, init = {}) => {
    const range = /bytes=(\d*)-(\d*)/.exec(init.headers?.Range || '');
    asked.push({ url: String(url), headers: init.headers || {}, range: init.headers?.Range });
    if (status.code) return new Response('no', { status: status.code });
    if (/live/.test(url)) return new Response(typeof live === 'function' ? live() : live);
    if (!range || !ranges) return new Response(zip, { headers: { 'content-length': String(status.size || zip.length), etag: status.tag || 'v1' } });
    const from = range[1] === '' ? Math.max(0, zip.length - Number(range[2])) : Number(range[1]);
    const to = range[1] === '' ? zip.length : Math.min(zip.length, Number(range[2]) + 1);
    return new Response(zip.slice(from, to), { status: 206, headers: { 'content-range': `bytes ${from}-${to - 1}/${zip.length}`, etag: status.tag || 'v1' } });
  };
  return { asked, status, stop: () => { globalThis.fetch = real; } };
}
async function timetable(feed, stop = 'main-e', opts) {
  const s = serve(await makeZip(feed, opts));
  try { return await buildTimetable(await openZip('https://x.org/gtfs.zip'), stop, undefined, now); } finally { s.stop(); }
}

test('csv: quotes, commas, line breaks in quotes, any cut between chunks', async () => {
  assert.deepEqual(splitRow('a,"b, ""c""",,d'), ['a', 'b, "c"', '', 'd']);
  const text = '\ufeffid,name,extra\r\n1,"Oak, at ""Mill""",x\r\n\r\n2,"Two\nlines",y\r\n3,Café';
  for (const size of [1, 7, 1000]) {
    const all = new TextEncoder().encode(text);
    const chunks = Array.from({ length: Math.ceil(all.length / size) }, (_, i) => all.slice(i * size, (i + 1) * size));
    const rows = [];
    await readRows(ReadableStream.from(chunks), ['name', 'id', 'missing'], (r) => rows.push(r));
    assert.deepEqual(rows, [['Oak, at "Mill"', '1', ''], ['Two\nlines', '2', ''], ['Café', '3', '']], `chunks of ${size}`);
  }
  assert.deepEqual([seconds('25:10:30'), seconds('8:05:00'), seconds('')], [90630, 29100, null]);
});

test('zip: parts of a file when the server can, the whole file when it can\'t, stored or packed', async () => {
  const feed = mapleCity([{ id: 't1', at: at(9) }]);
  for (const packed of [true, false]) {
    for (const ranges of [true, false]) {
      const s = serve(await makeZip(feed, { packed }), { ranges });
      const zip = await openZip('https://x.org/gtfs.zip');
      assert.equal((await readStops(zip)).length, 7);
      assert.equal(await zip.read('nope.txt'), null);
      assert.equal(s.asked.length, ranges ? 2 : 1, 'one request per list, or one for everything');
      s.stop();
    }
  }
});

test('zip: too big, not a zip, not a timetable, gone', async () => {
  const good = await makeZip(mapleCity([]));
  const fails = async (zip, opts, kind) => { const s = serve(zip, opts); await assert.rejects(openZip('https://x.org/a.zip'), { kind }); s.stop(); };
  await fails(good, { ranges: false, status: { size: 200e6 } }, 'big');
  await fails(new TextEncoder().encode('<html>Sorry</html>'), {}, 'format');
  await fails(await makeZip({ 'readme.txt': 'hi' }), {}, 'format');
  await fails(good, { status: { code: 404 } }, 'format');
  await fails(good, { status: { code: 403 } }, 'key');
});

test('stops: a station stands for its platforms; entrances are left out', async () => {
  const s = serve(await makeZip(mapleCity([])));
  const list = pickable(await readStops(await openZip('https://x.org/a.zip')));
  s.stop();
  assert.deepEqual(list.map((x) => [x.id, x.name, x.direction]), [['depot', 'Depot', ''], ['main-e', 'Main St, at 5th', 'Eastbound'], ['main-w', 'Main St, at 5th', 'Westbound'], ['station', 'Harbor Station', ''], ['cafe', 'Café Łódź', '']]);
});

test('timetable: only this stop, only the days ahead, no last stops or drop-off only', async () => {
  const feed = mapleCity([{ id: 'a', at: at(9) }, { id: 'drop', at: at(9, 5), pickup: 1 }, { id: 'sat', at: at(10), service: 'weekend' }, { id: 'old', at: at(11), service: 'over' }, { id: 'owl', at: at(24, 30), route: 'r2', headsign: '' }]);
  const t = await timetable(feed);
  assert.deepEqual(t.trips.map((x) => x[0]), ['a', 'sat', 'owl']);
  assert.equal(t.zone, NY);
  assert.deepEqual(Object.keys(t.routes).sort(), ['r1', 'r2']);
  assert.ok(t.services.daily.includes(today) && !t.services.weekend.includes(today) && t.services.weekend.includes('20261205'));
  assert.deepEqual((await timetable(feed, 'harbor-1')).trips, [], 'the end of the line is not a departure');
  assert.equal((await timetable(feed, 'station')).ids.length, 3, 'a station and its platforms');
  await assert.rejects(timetable(feed, 'nowhere'), { kind: 'stop' });
  const drawn = nextUp(board(t, null, now), now, 9);
  assert.deepEqual(drawn.map((d) => [hm(d.at), d.route, d.headsign, d.live]), [['09:00', '10', 'Harbor', false], ['00:30', 'Night Owl', 'Night Owl', false]]);
  assert.equal(drawn[1].textColor, '#1d1f1e', 'white on pale yellow becomes readable');
});

test('days: added and removed dates, late trips after midnight, and the hour the clocks change', async () => {
  const t = await timetable(mapleCity([{ id: 'a', at: at(9) }, { id: 's', at: at(9, 30), service: 'weekend' }, { id: 'late', at: at(24, 30) }], { dates: `daily,${today},2\nweekend,${today},1\n` }));
  const list = (when) => scheduled(t, when).sort((a, b) => a.at - b.at).map((d) => `${d.trip} ${hm(d.at)}`);
  assert.deepEqual(list(now), ['s 09:30'], 'a holiday: weekend service, no daily one');
  assert.ok(list(Date.parse('2026-12-02T00:10:00-05:00')).includes('late 00:30'), "yesterday's last bus runs after midnight");
  // Clocks go forward on 2026-03-08 in New York: 9:00 is still 9:00, though the day has 23 hours.
  const spring = serviceDay(NY, Date.parse('2026-03-08T12:00:00-04:00'), 0);
  assert.equal(new Date(spring.start + at(9) * 1000).toISOString(), '2026-03-08T13:00:00.000Z');
  assert.deepEqual([spring.date, spring.weekday], ['20260308', 6]);
  assert.equal(serviceDay('Asia/Tokyo', Date.parse('2026-12-01T20:00:00Z'), 0).date, '20261202');
});

test('headways: a trip that runs every 10 minutes', async () => {
  const t = await timetable(mapleCity([{ id: 'loop', at: at(6, 10) }], { frequencies: 'loop,08:00:00,08:30:00,600' }));
  assert.deepEqual(nextUp(board(t, null, now), now, 9).map((d) => hm(d.at)), ['08:10', '08:20', '08:30']);
});

// ---------- live times ----------
test('protobuf: numbers of every size and sign, unknown fields skipped, broken data refused', () => {
  const got = {};
  readMessage(message([[1, 300], [2, -90], [3, 1796171731], [4, 'hi'], [2000, 7]]), (f, v) => { got[f] = v; });
  assert.deepEqual([got[1], got[2], got[3], new TextDecoder().decode(got[4]), got[2000]], [300, -90, 1796171731, 'hi', 7]);
  assert.doesNotThrow(() => readMessage(Uint8Array.from([0x0d, 1, 2, 3, 4, 0x11, 1, 2, 3, 4, 5, 6, 7, 8]), () => assert.fail('fixed numbers are skipped')));
  assert.throws(() => readMessage(Uint8Array.from([0x0a, 50, 1]), () => {}), /cut short/);
  assert.throws(() => readTripUpdates(new TextEncoder().encode('<html></html>')));
  assert.throws(() => readTripUpdates(new Uint8Array(0)), /not a realtime feed/);
  assert.deepEqual(readTripUpdates(makeUpdates([], now)), { at: now, trips: [] });
});

test('live: exact times, delays that carry on, passed, skipped, canceled and extra trips', async () => {
  const t = await timetable(mapleCity(['time', 'delay', 'carry', 'whole', 'passed', 'skipped', 'canceled', 'nodata', 'plain', 'yesterday'].map((id, i) => ({ id, at: at(9, i) }))));
  const nine = Date.parse('2026-12-02T09:00:00-05:00');
  const update = readTripUpdates(makeUpdates([
    { id: 'time', date: today, vehicle: '412', stops: [{ seq: 1, stop: 'depot', delay: 0 }, { seq: 2, stop: 'main-e', time: nine + 4 * min }] },
    { id: 'delay', stops: [{ stop: 'main-e', delay: -120 }] },
    { id: 'carry', stops: [{ seq: 1, stop: 'depot', delay: 300 }] },
    { id: 'whole', delay: 60 },
    { id: 'passed', stops: [{ seq: 3, stop: 'harbor-1', time: nine }] },
    { id: 'skipped', stops: [{ seq: 2, stop: 'main-e', status: 1 }] },
    { id: 'canceled', status: 3 },
    { id: 'nodata', stops: [{ seq: 2, stop: 'main-e', status: 2 }] },
    { id: 'yesterday', date: '20261201', status: 3 },
    { id: 'extra', route: 'r1', status: 1, stops: [{ seq: 1, stop: 'main-e', time: nine + 30 * min }, { seq: 2, stop: 'depot', time: nine + 40 * min }] },
    { id: 'ends-here', route: 'r1', status: 1, stops: [{ seq: 1, stop: 'main-e', time: nine + 31 * min }] },
  ], now));
  const drawn = Object.fromEntries(nextUp(board(t, update, now), now, 99).filter((d) => d.at < nine + 60 * min).map((d) => [d.key.split(':')[0], [hm(d.at), d.live, d.lateMin, d.vehicle]]));
  assert.deepEqual(drawn, {
    time: ['09:04', true, 4, '412'], delay: ['08:59', true, -2, null], carry: ['09:07', true, 5, null], whole: ['09:04', true, 1, null],
    nodata: ['09:07', false, 0, null], plain: ['09:08', false, 0, null], yesterday: ['09:09', false, 0, null], extra: ['09:30', true, 0, null],
  });
});

test('keys: in a header or the link, never to another server', () => {
  const a = { type: 'gtfs', url: 'https://files.org/g.zip', realtime: 'https://api.org/tu?x=1', key: 'se cret', keyName: 'k', keyIn: 'query' };
  assert.equal(keyed(a, a.realtime).url, 'https://api.org/tu?x=1&k=se+cret');
  assert.deepEqual(keyed(a, a.url), { url: a.url, headers: {} });
  assert.deepEqual(keyed({ ...a, keyIn: 'header' }, a.realtime), { url: a.realtime, headers: { k: 'se cret' } });
  assert.equal(keyed({ ...a, realtime: undefined }, a.url).url, 'https://files.org/g.zip?k=se+cret');
});

// ---------- the reader: one read, kept ----------
// A bus every 20 minutes all day in UTC, so there is always one ahead whatever time the test runs.
const allDay = () => mapleCity(Array.from({ length: 72 }, (_, i) => ({ id: `t${i}`, at: i * 1200 + 600 })), { zone: 'UTC' });
function memory() { let kept = null; return { get: async (stop) => (kept?.stop === stop ? structuredClone(kept) : null), set: async (made) => { kept = structuredClone(made); }, age: (ms) => { kept.checked -= ms; }, peek: () => kept }; }

test('reader: the timetable is read once and kept for the next visit; without live times it is the timetable', async () => {
  const s = serve(await makeZip(allDay()));
  const store = memory();
  const agency = { type: 'gtfs', url: 'https://x.org/gtfs.zip' };
  const seen = [];
  const r = await gtfsReader(agency, store).departures('main-e', (p) => seen.push(p));
  assert.equal(r.live, false);
  assert.equal(r.trouble, '');
  assert.ok(r.list.length > 60 && r.list.every((d) => !d.live));
  assert.ok(seen.at(-1) > 0, 'progress while reading');
  assert.ok(JSON.stringify(store.peek()).length < 20_000 && !JSON.stringify(store.peek()).includes('depot'), 'only what this stop needs is kept');
  const before = s.asked.length;
  const again = gtfsReader(agency, store);
  assert.equal((await again.departures('main-e')).list.length, r.list.length);
  assert.equal((await again.stop('main-e')).stop.name, 'Main St, at 5th');
  assert.equal(s.asked.length, before, 'nothing downloaded the second time');
  store.age(6.5 * 86_400_000);
  await gtfsReader(agency, store).departures('main-e');
  assert.ok(s.asked.length > before, 'read again before its days run out');
  s.stop();
});

test('reader: live times when they answer, the timetable alone when they don\'t', async () => {
  let live = () => makeUpdates(Array.from({ length: 72 }, (_, i) => ({ id: `t${i}`, delay: 120 })), Date.now());
  const s = serve(await makeZip(allDay()), { live: () => live() });
  const reader = gtfsReader({ type: 'gtfs', url: 'https://x.org/gtfs.zip', realtime: 'https://x.org/live.pb' });
  const r = await reader.departures('main-e');
  assert.ok(r.live && r.list[0].live && r.list[0].lateMin === 2);
  live = () => new TextEncoder().encode('<html>maintenance</html>');
  const down = await reader.departures('main-e');
  assert.deepEqual([down.live, down.trouble, down.list.length > 60], [false, 'format', true]);
  assert.deepEqual((await reader.search('main')).map((x) => x.id), ['main-e', 'main-w']);
  assert.equal((await reader.near(40.0101, -75)).length, 4);
  s.stop();
});
