// The bus panel's providers, with small hand-made replies in the shape each kind of server sends. No network.
import test from 'node:test';
import assert from 'node:assert/strict';
import { nextUp, countdown, ago, splitStopName, oppositeStop, matchStops, nearest, distanceWords, departure, inkOn, TransitError } from '../../extension/js/transit/times.js';
import { PRESETS, agencyOf, matchAgencies, originsOf, cleanAgency, guessType, infopointBase, migrateTransit } from '../../extension/js/transit/agencies.js';
import * as ip from '../../extension/js/transit/infopoint.js';
import * as oba from '../../extension/js/transit/onebusaway.js';
import { providerFor } from '../../extension/js/transit/provider.js';
import { checkTransit, agentProvider, NO_TRANSIT, MAX_DEPARTURES } from '../../extension/js/transit/agent.js';
import { createStopSearch } from '../../extension/js/transit/findstops.js';
import { makeZip, mapleCity } from '../fixtures/transit.js';

const now = Date.UTC(2026, 11, 2, 0, 30);
const min = 60_000;
const SHAPE = ['at', 'color', 'headsign', 'key', 'lateMin', 'live', 'route', 'routeName', 'scheduled', 'textColor', 'vehicle'];
// Answers fetch from a table of [pattern, body or function], for one test.
async function withFetch(table, fn) {
  const real = globalThis.fetch;
  const asked = [];
  globalThis.fetch = async (url, init) => {
    asked.push({ url: String(url), headers: init?.headers });
    const hit = table.find(([re]) => re.test(String(url)));
    if (!hit) return new Response('not found', { status: 404 });
    const body = typeof hit[1] === 'function' ? hit[1](String(url)) : hit[1];
    return body instanceof Response ? body : new Response(JSON.stringify(body));
  };
  try { return await fn(asked); } finally { globalThis.fetch = real; }
}

// ---------- shared ----------
test('times: countdown, how long ago, and the next departures that have not left', () => {
  assert.deepEqual([20_000, 272_000, 23 * min, 65 * min].map((ms) => countdown(now + ms, now)), ['Now', '4:32', '23 min', '1h 05m']);
  assert.deepEqual([2000, 40_000, 12 * min, 200 * min, 3000 * min].map((ms) => ago(now - ms, now)), ['just now', '40s ago', '12 min ago', '3h ago', '2 days ago']);
  const list = [5, -5, 1, 9].map((m) => ({ at: now + m * min }));
  assert.deepEqual(nextUp(list, now, 2).map((d) => (d.at - now) / min), [1, 5]);
});

test('stops: direction, the other side of the street, search and nearest', () => {
  assert.deepEqual(splitStopName('Oak Blvd at Mill Inbound'), { name: 'Oak Blvd at Mill', direction: 'Inbound' });
  assert.deepEqual(splitStopName('Oak Transit Center'), { name: 'Oak Transit Center', direction: '' });
  const stops = [
    { id: '1', name: 'Oak Blvd at Mill', direction: 'Inbound' }, { id: '2', name: 'Oak Blvd at Mill', direction: 'Outbound' },
    { id: '3', name: 'E. College Ave at S. Allen Street', direction: '' }, { id: '4', name: 'Allen St at Calder', direction: '', code: '7788' }, { id: '5', name: 'Kraków Główny', direction: '' },
  ];
  assert.equal(oppositeStop(stops, stops[0]).id, '2');
  assert.equal(oppositeStop(stops, stops[2]), null);
  const ids = (q, n) => matchStops(stops, q, n).map((s) => s.id);
  assert.deepEqual(ids('allen college'), ['3'], 'every word, any order');
  assert.deepEqual(ids('allen'), ['4', '3'], 'names that start with it first');
  assert.deepEqual(ids('krakow glowny'), ['5'], 'accents do not matter');
  assert.deepEqual(ids('oak outbound'), ['2']);
  assert.deepEqual(ids('7788'), ['4'], 'the number on the sign');
  assert.deepEqual(ids('  '), []);
  assert.equal(ids('a', 2).length, 2);
  const near = nearest([{ id: 'far', lat: 41, lon: -75 }, { id: 'b', lat: 40.01, lon: -75 }, { id: 'a', lat: 40.001, lon: -75 }, { id: 'none', lat: NaN, lon: NaN }], 40, -75);
  assert.deepEqual(near.map((s) => [s.id, s.meters]), [['a', 111], ['b', 1112]]);
  assert.deepEqual([distanceWords(111, false), distanceWords(1112, false), distanceWords(111, true), distanceWords(1112, true)], ['110 m', '1.1 km', '360 ft', '0.7 mi']);
});

test('route colors: a pair nobody can read together gets a readable text color', () => {
  assert.equal(departure({ key: 'a', at: now, color: 'FF6600', textColor: 'FFFFFF' }).textColor, '#ffffff');
  assert.equal(departure({ key: 'a', at: now, color: 'FFFF99', textColor: 'FFFFFF' }).textColor, '#1d1f1e');
  assert.equal(departure({ key: 'a', at: now, color: 'url(x)' }).color, '#5f8a6c');
  assert.equal(inkOn('#000000'), '#ffffff');
});

// ---------- agencies ----------
test('agencies: every one on the list is complete and needs no key', () => {
  assert.equal(new Set(PRESETS.map((a) => a.id)).size, PRESETS.length);
  for (const a of PRESETS) {
    assert.ok(a.name && a.place && a.url.startsWith('https://') && !a.key, a.id);
    assert.doesNotMatch(a.id, /^my-|^agent$/);
    assert.ok(a.open || originsOf(a).every((o) => /^https:\/\/[\w.-]+\/\*$/.test(o)), a.id);
  }
  assert.deepEqual(matchAgencies(PRESETS, 'krakow').map((a) => a.id), ['krakow']);
  assert.deepEqual(matchAgencies(PRESETS, 'boston').map((a) => a.id), ['mbta']);
  assert.equal(agencyOf({ own: [] }, 'nope'), null);
  assert.equal(agencyOf({ agency: 'my-1', own: [{ id: 'my-1', name: 'Mine' }] }).name, 'Mine');
});

test('permission is asked for the agency\'s own addresses only', () => {
  assert.deepEqual(originsOf({ type: 'gtfs', url: 'https://a.example/x.zip', realtime: 'https://b.example:8443/rt' }), ['https://a.example/*', 'https://b.example/*']);
  assert.deepEqual(originsOf({ type: 'gtfs', url: 'https://a.example/x.zip', realtime: 'https://a.example/rt' }), ['https://a.example/*']);
  assert.deepEqual(originsOf(agencyOf({}, 'cata')), [], 'open to any page: nothing to ask');
  assert.deepEqual(originsOf(agencyOf({}, 'agent')), []);
});

test('adding an agency: links are tidied, mistakes explained', () => {
  const ok = (form) => { const r = cleanAgency(form, 'my-1'); assert.ok(!r.error, r.error); return r.agency; };
  assert.equal(ok({ name: 'Maple', type: 'infopoint', url: 'https://bus.example.org/InfoPoint/Map' }).url, 'https://bus.example.org/InfoPoint/rest');
  assert.equal(infopointBase('https://bus.example.org/live/infopoint/'), 'https://bus.example.org/live/InfoPoint/rest');
  assert.equal(ok({ name: 'Maple', type: 'onebusaway', url: 'oba.example.org/api/where/', key: 'k' }).url, 'https://oba.example.org');
  assert.deepEqual(ok({ name: ' Maple ', type: 'gtfs', url: 'https://x.org/gtfs.zip', realtime: 'https://x.org/tu.pb', key: 'k', keyName: 'X-Key', keyIn: 'header' }),
    { id: 'my-1', name: 'Maple', place: '', type: 'gtfs', url: 'https://x.org/gtfs.zip', realtime: 'https://x.org/tu.pb', key: 'k', keyName: 'X-Key', keyIn: 'header' });
  const bad = (form) => cleanAgency(form).field;
  assert.equal(bad({ type: 'gtfs', url: 'https://x.org' }), 'name');
  assert.equal(bad({ name: 'M', type: 'ftp', url: 'https://x.org' }), 'type');
  for (const url of ['', 'nonsense', 'javascript:alert(1)', 'file:///etc/passwd', 'https://user:pass@x.org/']) assert.equal(bad({ name: 'M', type: 'gtfs', url }), 'url', url);
  assert.equal(bad({ name: 'M', type: 'onebusaway', url: 'https://x.org' }), 'key');
  assert.equal(bad({ name: 'M', type: 'gtfs', url: 'https://x.org', realtime: 'zzz' }), 'realtime');
  assert.equal(bad({ name: 'M', type: 'gtfs', url: 'https://x.org', key: 'k', keyName: 'a b' }), 'keyName');
  assert.deepEqual(['https://a.org/InfoPoint/', 'https://api.onebusaway.org', 'https://a.org/feed.zip', 'https://a.org'].map(guessType), ['infopoint', 'onebusaway', 'gtfs', '']);
});

test('settings from before other agencies: a CATA stop keeps working, everything else is untouched', () => {
  assert.deepEqual(migrateTransit({ agency: null, stop: 511, own: [], x: 0.2, y: 0.4, scale: 1.3, rows: 5 }), { agency: 'cata', stop: '511', own: [], x: 0.2, y: 0.4, scale: 1.3, rows: 5 });
  assert.deepEqual(migrateTransit({ agency: null, stop: null, own: [] }), { agency: null, stop: null, own: [] });
  assert.deepEqual(migrateTransit({ agency: 'mbta', stop: '110', own: [] }), { agency: 'mbta', stop: '110', own: [] });
});

// ---------- InfoPoint ----------
const dt = (ms) => `/Date(${ms}-0500)/`;
const dep = (mins, trip, late = 0, extra = {}) => ({ ETA: dt(now + (mins + late) * min), STA: dt(now + mins * min), IsCompleted: false, Trip: { TripId: trip, InternetServiceDesc: `Trip ${trip}` }, ...extra });
const ipReply = [{ StopId: 511, RouteDirections: [
  { RouteId: 43, Departures: [dep(-5, 1), dep(4, 2, 3), dep(30, 3), dep(60, 4)] },
  { RouteId: 25, Departures: [dep(10, 5), dep(2, 6, 0, { IsCompleted: true }), { ETA: null, EDT: null, STA: null }] },
  { RouteId: 44, IsDone: true, Departures: [] },
] }];
const ipRoutes = [{ RouteId: 43, RouteAbbreviation: 'V', LongName: 'Vairo', Color: 'FF6600', TextColor: 'FFFFFF' }];

test('InfoPoint: departures by live estimate, live when a tracked bus runs the trip', () => {
  assert.equal(ip.msOf('/Date(1796171731000-0500)/'), 1796171731000);
  assert.equal(ip.msOf(null), null);
  const list = nextUp(ip.departuresFrom(ipReply, ip.routeIndex(ipRoutes), [{ Name: '59', TripId: 2 }]), now);
  assert.deepEqual(list.map((d) => d.headsign), ['Trip 2', 'Trip 5', 'Trip 3']);
  assert.deepEqual(Object.keys(list[0]).sort(), SHAPE);
  assert.deepEqual([list[0].route, list[0].color, list[0].live, list[0].lateMin, list[0].vehicle], ['V', '#ff6600', true, 3, '59']);
  assert.deepEqual([list[1].route, list[1].live, list[1].vehicle], ['25', false, null], 'an unknown route shows its id');
  assert.deepEqual(ip.routeIdsIn(ipReply), [43, 25, 44]);
  assert.deepEqual(ip.departuresFrom([]), []);
});

test('InfoPoint: any agency\'s address, stops read once, the other side of the street', async () => {
  const agency = { id: 'my-1', type: 'infopoint', name: 'Maple', url: 'https://bus.example.org/InfoPoint/rest' };
  await withFetch([
    [/GetAllStops/, [{ StopId: 7, Name: 'Oak at Mill Inbound', Latitude: 40, Longitude: -75 }, { StopId: 8, Name: 'Oak at Mill Outbound', Latitude: 40, Longitude: -75 }]],
    [/GetVisibleRoutes/, ipRoutes], [/StopDepartures\/Get\/7$/, ipReply], [/GetAllVehiclesForRoutes\?routeIDs=43,25,44$/, [{ Name: '59', TripId: 2 }]],
  ], async (asked) => {
    const p = providerFor(agency);
    assert.deepEqual((await p.search('oak in')).map((s) => s.id), ['7']);
    assert.equal((await p.near(40, -75)).length, 2);
    const { stop, other } = await p.stop('7');
    assert.deepEqual([stop.id, stop.name, stop.direction, other.id], ['7', 'Oak at Mill', 'Inbound', '8']);
    assert.equal((await p.departures('7')).list.find((d) => d.live).vehicle, '59');
    assert.equal(asked.filter((a) => /GetAllStops/.test(a.url)).length, 1);
    assert.equal(p.link, 'https://bus.example.org/InfoPoint/');
  });
});

// ---------- OneBusAway ----------
const obaData = { entry: { arrivalsAndDepartures: [
  { tripId: '1_t1', serviceDate: 1, stopSequence: 3, routeId: '1_67', routeShortName: '67', tripHeadsign: 'Harbor', predicted: true, predictedDepartureTime: now + 9 * min, scheduledDepartureTime: now + 5 * min, vehicleId: '1_4021', departureEnabled: true, status: 'default' },
  { tripId: '1_t2', serviceDate: 1, stopSequence: 3, routeId: '1_72', routeShortName: '72', tripHeadsign: 'Depot', predicted: false, predictedDepartureTime: 0, scheduledDepartureTime: now + 7 * min, vehicleId: '' },
  { tripId: '1_t3', serviceDate: 1, stopSequence: 9, routeId: '1_72', scheduledDepartureTime: now + 8 * min, departureEnabled: false },
  { tripId: '1_t4', serviceDate: 1, stopSequence: 3, routeId: '1_72', scheduledDepartureTime: now + 8 * min, status: 'CANCELED' },
] }, references: { routes: [{ id: '1_67', color: '0066CC', textColor: 'FFFFFF', longName: 'Harbor Line' }] } };

test('OneBusAway: live and scheduled departures; arrivals only and canceled ones left out', () => {
  const list = nextUp(oba.departuresFrom(obaData), now, 9);
  assert.deepEqual(list.map((d) => [d.route, d.headsign, d.live, d.lateMin, d.vehicle]), [['72', 'Depot', false, 0, null], ['67', 'Harbor', true, 4, '4021']]);
  assert.deepEqual(Object.keys(list[1]).sort(), SHAPE);
  assert.equal(list[1].color, '#0066cc');
});

test('OneBusAway: sends the key, and says so when it is refused, busy or can\'t search', async () => {
  const agency = { id: 'my-2', type: 'onebusaway', name: 'Maple', url: 'https://oba.example.org', key: 'a key&' };
  const ok = (data) => ({ code: 200, data });
  await withFetch([
    [/search\/stop\.json\?input=oak/, ok({ list: [{ id: '1_9', code: '9', name: 'Oak St', direction: 'N', lat: 40, lon: -75 }] })],
    [/stops-for-location/, ok({ list: [{ id: '1_far', name: 'Far', lat: 40.005, lon: -75 }, { id: '1_9', name: 'Oak St', lat: 40.001, lon: -75 }] })],
    [/arrivals-and-departures-for-stop\/1_9\.json/, ok(obaData)],
  ], async (asked) => {
    const p = providerFor(agency);
    assert.deepEqual(await p.search('oak'), [{ id: '1_9', name: 'Oak St', lat: 40, lon: -75, direction: 'Northbound', code: '9' }]);
    assert.deepEqual((await p.near(40, -75)).map((s) => s.id), ['1_9', '1_far']);
    assert.equal((await p.departures('1_9')).list.length, 2);
    assert.ok(asked.every((a) => new URL(a.url).searchParams.get('key') === 'a key&'));
    await assert.rejects(p.departures('1_zz'), { kind: 'stop' });
  });
  const p = oba.onebusaway(agency);
  await withFetch([[/./, () => new Response('{"code":401}', { status: 401 })]], () => assert.rejects(p.search('x'), { kind: 'key' }));
  await withFetch([[/./, { code: 429, text: 'rate limit exceeded' }]], () => assert.rejects(p.search('x'), { kind: 'busy' }));
  await withFetch([[/./, () => new Response('<html>')]], () => assert.rejects(p.search('x'), { kind: 'format' }));
  await withFetch([], () => assert.rejects(p.search('x'), { kind: 'search' }));
});

test('errors read as plain sentences and never show the address or key', async () => {
  for (const kind of ['offline', 'reach', 'key', 'busy', 'stop', 'format', 'big', 'search', 'anything else']) assert.match(new TransitError(kind, 'https://x?key=secret').message, /^[A-Z].*\.$/);
  assert.doesNotMatch(new TransitError('reach', 'secret').message, /secret/);
});

// ---------- the agent's own departures ----------
const iso = (m) => new Date(now + m * min).toISOString();
test('agent departures: tidied, sorted, and what is wrong is said', () => {
  const { value, errors } = checkTransit({
    title: 'Maple City', stop: ' Main  St ', source: 'Friday', extra: '<b>', departures: [
      { id: 'b', route: 10, headsign: 'Harbor', at: iso(20), scheduled: iso(18), live: true, color: 'FF6600' },
      { id: 'a', route: '10', headsign: 'Depot', at: '2026-12-01T19:35:00-05:00' },
      { id: 'a', route: '11', headsign: 'Twice', at: iso(30) },
      { route: '12', headsign: 'No zone', at: '2026-12-01T19:35:00' },
      { route: '12', headsign: 'Words', at: 'in 5 minutes' },
      { at: iso(5) },
      { route: '13', headsign: 'Bad color', at: iso(40), color: 'red', scheduled: 'x' },
      null,
    ],
  }, { now });
  assert.deepEqual(value, { title: 'Maple City', stop: 'Main St', source: 'Friday', updatedAt: now, departures: [
    { id: 'a', route: '10', headsign: 'Depot', at: iso(5) },
    { id: 'b', route: '10', headsign: 'Harbor', at: iso(20), scheduled: iso(18), live: true, color: '#ff6600' },
    { id: `13:Bad color:${now + 40 * min}`, route: '13', headsign: 'Bad color', at: iso(40) },
  ] });
  assert.equal(errors.length, 7);
  assert.match(errors[1], /departure 4: at must be an ISO time with a zone/);
  assert.deepEqual(checkTransit(value, { now }), { value, errors: [] }, 'checking twice changes nothing');
});

test('agent departures: nothing usable, an empty list, limits and who sent it', () => {
  for (const bad of [null, 'x', [], {}, { departures: 'soon' }]) assert.equal(checkTransit(bad).value, null);
  assert.deepEqual(checkTransit({ departures: [] }, { now, source: 'Friday' }), { value: { title: '', stop: '', departures: [], updatedAt: now, source: 'Friday' }, errors: [] });
  const many = checkTransit({ departures: Array.from({ length: 99 }, (_, i) => ({ id: i, route: '1', at: iso(i) })) }, { now });
  assert.equal(many.value.departures.length, MAX_DEPARTURES);
  assert.equal(checkTransit({ departures: [], updatedAt: now + 9e9 }, { now }).value.updatedAt, now, 'never from the future');
});

test('agent provider: the same shape as any other, with how old it is', async () => {
  const at = Date.now();
  let data = { transit: NO_TRANSIT };
  const p = agentProvider(() => data.transit);
  assert.deepEqual((await p.departures()).at, 0, 'nothing sent yet');
  data = { transit: { stop: 'Main St', source: 'Friday', updatedAt: at - 5 * min, departures: [{ id: 'x', route: '10', headsign: 'Harbor', at: new Date(at + 9 * min).toISOString(), scheduled: new Date(at + 5 * min).toISOString(), live: true }] } };
  const r = await p.departures();
  assert.deepEqual([r.at, r.source, r.live, r.list[0].lateMin], [at - 5 * min, 'Friday', true, 4]);
  assert.deepEqual(Object.keys(r.list[0]).sort(), SHAPE);
  assert.equal((await p.stop()).stop.name, 'Main St');
});

// ---------- the stop search the bridge and the server share ----------
test('find_bus_stops: from the shipped agencies only, or a clear answer', async () => {
  await withFetch([[/catabus\.com.*GetAllStops/, [{ StopId: 511, Name: 'Vairo Blvd at The Pointe Inbound' }]]], async (asked) => {
    const find = createStopSearch();
    assert.deepEqual(await find({ agency: 'cata', query: 'vairo' }), { agency: 'cata', stops: [{ stop: '511', name: 'Vairo Blvd at The Pointe', direction: 'Inbound' }] });
    assert.match(await find({ agency: 'cata', query: 'zzz' }), /No CATA stops match "zzz"/);
    assert.equal(asked.length, 1, 'the list is read once');
    assert.match(await find({ query: 'x' }), /hasn't chosen.*mbta \(MBTA, Boston/);
    assert.match(await find({ agency: 'my-abc', query: 'x' }), /stay in their browser/);
    assert.match(await find({ agency: 'agent', query: 'x' }), /set_departures/);
    for (const agency of ['https://evil.example/gtfs.zip', '__proto__', { url: 'https://evil.example' }]) assert.match(await find({ agency, query: 'x' }), /no agency with that id/);
    assert.equal(asked.length, 1, 'nothing else was ever asked');
  });
});

test('find_bus_stops: calls at once share a read, a failure rests a minute, and a kept list outlives the process', async () => {
  const kept = new Map();
  const cache = { get: async (k) => kept.get(k), set: async (k, v) => { kept.set(k, v); } };
  const zip = await makeZip(mapleCity([]));
  await withFetch([[/cdn\.mbta\.com/, () => new Response(zip)]], async (asked) => {
    const find = createStopSearch({ cache });
    const [a, b] = await Promise.all(['main eastbound', 'harbor'].map((query) => find({ agency: 'mbta', query })));
    assert.deepEqual([a.stops, b.stops[0].stop, asked.length], [[{ stop: 'main-e', name: 'Main St, at 5th', direction: 'Eastbound' }], 'station', 1]);
    assert.doesNotMatch(JSON.stringify([...kept.values()]), /lat|lon/, 'only what a search needs is kept');
    await createStopSearch({ cache })({ agency: 'mbta', query: 'main' });
    assert.equal(asked.length, 1, 'from the cache');
    const broken = { get: async () => { throw new Error('down'); }, set: async () => { throw new Error('down'); } };
    assert.equal((await createStopSearch({ cache: broken })({ agency: 'mbta', query: 'main' })).stops.length, 2, 'a cache that is down is no trouble');
  });
  await withFetch([[/./, () => new Response('no', { status: 503 })]], async (asked) => {
    const find = createStopSearch();
    for (let i = 0; i < 3; i++) assert.match(await find({ agency: 'mbta', query: 'main' }), /Couldn't search MBTA stops: The agency isn.t answering/);
    assert.equal(asked.length, 1);
  });
});

test('find_bus_stops: too much data or too long a wait ends in words, not a crash', async () => {
  const zip = await makeZip(mapleCity([]));
  const endless = () => new Response(new ReadableStream({ pull(c) { c.enqueue(new Uint8Array(100_000)); } }));   // no content-length
  const read = async (answer, limits, agency = 'mbta') => withFetch([[/./, answer]], () => createStopSearch(limits)({ agency, query: 'main' }));
  assert.match(await read(endless, { maxZip: 1e6 }), /too big to read/);
  assert.match(await read(() => new Response(zip, { headers: { 'content-length': '90000000' } }), { maxZip: 40e6 }), /too big to read/);
  assert.match(await read(() => new Response(zip), { maxList: 20 }), /too big to read/);
  assert.match(await read(endless, { maxList: 1e6 }, 'cata'), /too big to read/);
  assert.match(await read(() => new Response('<html>'), {}, 'cata'), /isn.t the kind of data/);
  const real = globalThis.fetch;
  globalThis.fetch = (url, { signal }) => new Promise((resolve, reject) => { signal.addEventListener('abort', () => reject(signal.reason)); });
  const stay = setInterval(() => {}, 1000);   // the time limit's own timer doesn't keep Node running
  try { assert.match(await createStopSearch({ timeout: 30 })({ agency: 'mbta', query: 'main' }), /isn.t answering/); } finally { globalThis.fetch = real; clearInterval(stay); }
});
