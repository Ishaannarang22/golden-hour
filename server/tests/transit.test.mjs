import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { makeZip, mapleCity } from '../../tests/fixtures/transit.js';
import { createStops } from '../src/stops.mjs';
import { start } from './harness.mjs';

const at = (min) => new Date(Date.now() + min * 60_000).toISOString();
// While work() runs, every request to another site gets answer(url).
async function outside(answer, work) {
  const real = globalThis.fetch;
  const asked = [];
  globalThis.fetch = async (url) => { asked.push(String(url)); return answer(String(url)); };
  try { await work(asked); } finally { globalThis.fetch = real; }
}

let s, sam;
let search = async () => 'not set';
before(async () => { s = await start({ stops: (q) => search(q) }); sam = await s.signIn('sam@example.com'); });
after(() => s.close());

test('bus stops: read from the agency the person has, and any agent that may look may ask', async () => {
  const zip = await makeZip(mapleCity([]));
  await outside(() => new Response(zip), async (asked) => {
    search = createStops();
    const { key } = await s.agent(sam, 'read', 'Looker');
    assert.match((await s.tool(key, 'find_bus_stops', { query: 'main' })).body.result, /hasn't chosen a transit agency/);
    await s.sendOps(sam, [], { layout: { 'transit.agency': 'mbta' } });
    const found = JSON.parse((await s.tool(key, 'find_bus_stops', { query: 'main' })).body.result);
    assert.deepEqual([found.agency, found.stops.map((x) => x.stop)], ['mbta', ['main-e', 'main-w']]);
    assert.match((await s.tool(key, 'find_bus_stops', { query: 'main', agency: 'https://evil.example/feed.zip' })).body.result, /no agency with that id/);
    assert.ok(asked.length === 1 && asked[0].startsWith('https://cdn.mbta.com/'), 'one read, from the shipped address');
  });
});

test('bus stops: while an agency is slow, the dashboard is not locked', async () => {
  let go;
  search = () => new Promise((resolve) => { go = () => resolve('No stops match.'); });
  const { key } = await s.agent(sam, 'full', 'Patient');
  const slow = s.tool(key, 'find_bus_stops', { query: 'main', agency: 'mbta' });
  while (!go) await new Promise((r) => { setTimeout(r, 5); });
  assert.equal((await s.tool(key, 'add_tasks', { tasks: [{ title: 'Meanwhile' }] })).status, 200);
  assert.ok((await s.sync(sam)).body.state.tasks.some((t) => t.title === 'Meanwhile'));
  go();
  assert.equal((await slow).body.result, 'No stops match.');
});

test('bus stops: a timetable too big for the server is refused in words, and nothing breaks', async () => {
  let sent = 0;
  const huge = () => new Response(new ReadableStream({ pull(c) { sent += 1_000_000; c.enqueue(new Uint8Array(1_000_000)); } }));
  await outside(huge, async () => {
    search = createStops();
    const { key } = await s.agent(sam, 'read', 'Big');
    const r = await s.tool(key, 'find_bus_stops', { query: 'main', agency: 'rtd-denver' });
    assert.equal(r.status, 200);
    assert.match(r.body.result, /Couldn't search RTD stops: .*too big/);
    assert.ok(sent < 50_000_000, `stopped reading, after ${sent} bytes`);
  });
});

test('bus stops: the shared cache saves a new instance from reading again, and may fail', async () => {
  const kept = new Map();
  const waiting = [];
  const cache = { get: async (k) => kept.get(k) ?? null, set: async (k, v, options) => { assert.ok(options.ttl > 0); kept.set(k, v); } };
  const zip = await makeZip(mapleCity([]));
  await outside(() => new Response(zip), async (asked) => {
    const one = createStops({ cache, later: (p) => waiting.push(p) });
    assert.equal((await one({ agency: 'mbta', query: 'main' })).stops.length, 2);
    await Promise.all(waiting);
    assert.equal((await createStops({ cache })({ agency: 'mbta', query: 'main' })).stops.length, 2);
    assert.equal(asked.length, 1);
    const down = { get: async () => { throw new Error('down'); }, set: async () => { throw new Error('down'); } };
    assert.equal((await createStops({ cache: down })({ agency: 'mbta', query: 'main' })).stops.length, 2);
  });
});

test('set_departures: an agent that may show things sends bus times, and tabs get them', async () => {
  const looker = await s.agent(sam, 'read', 'Only looks');
  assert.equal((await s.tool(looker.key, 'set_departures', { departures: [] })).status, 403);
  const { key } = await s.agent(sam, 'show', 'Dot');
  const { rev } = (await s.sync(sam)).body;
  const ok = await s.tool(key, 'set_departures', { stop: 'Main St', departures: [{ id: 'gone', route: '1', at: at(-5) }, { id: 'a', route: '10', headsign: 'Harbor', at: at(8) }] });
  assert.match(ok.body.result, /^Saved 1 departure\./);
  const { transit } = (await s.sync(sam, { rev })).body.state;
  assert.deepEqual([transit.stop, transit.source, transit.departures.map((d) => d.id)], ['Main St', 'Dot', ['a']]);
  const bad = await s.tool(key, 'set_departures', { departures: [{ route: '1', at: 'soon' }] });
  assert.equal(bad.status, 400);
  assert.match(bad.body.error, /ISO time with a zone/);
  assert.equal((await s.sync(sam)).body.state.transit.departures.length, 1, 'a refused call changes nothing');
  await s.tool(key, 'set_departures', { departures: [] });
  assert.deepEqual((await s.sync(sam)).body.state.transit, { title: '', stop: '', departures: [], updatedAt: 0, source: '' });
});

// Vercel packs the files it can follow from api/index.mjs: written-out imports and new URL('...', import.meta.url).
test('every file the function imports or reads is there and can be followed', () => {
  const seen = new Set();
  const follow = (url) => {
    if (seen.has(url.href)) return;
    seen.add(url.href);
    const code = fs.readFileSync(url, 'utf8');
    assert.doesNotMatch(code, /\bimport\((?!['"])/, `${url.pathname} imports something worked out as it runs`);
    for (const [, path] of code.matchAll(/^(?:import|export)\b[^;]*?from '(\.[^']+)'/gm)) follow(new URL(path, url));
    for (const [, path] of code.matchAll(/readFileSync\(new URL\('([^']+)', import\.meta\.url\)/g)) { const file = new URL(path, url); assert.ok(fs.statSync(file).size, path); seen.add(file.href); }
    assert.equal(code.split('readFileSync(').length, code.split(/readFileSync\(new URL\('/).length, `${url.pathname} reads a file Vercel can't see`);
  };
  follow(new URL('../api/index.mjs', import.meta.url));
  const has = (path) => [...seen].some((f) => f.endsWith(path));
  assert.ok(has('/server/src/stops.mjs') && has('/extension/js/transit/findstops.js') && has('/extension/js/transit/feed.js') && has('/core/tools.mjs'));
  assert.ok(has('/core/AGENT_GUIDE.md') && has('/extension/css/kit.css') && has('/extension/manifest.json'), 'and what agents read');
  assert.ok(!has('/transit/gtfs.js') && !has('/js/store.js'), 'nothing that belongs to a page');
});
