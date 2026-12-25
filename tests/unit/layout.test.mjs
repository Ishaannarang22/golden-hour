import test from 'node:test';
import assert from 'node:assert/strict';
import { LAYOUT, checkChanges, applyChanges, currentLayout } from '../../extension/js/layout.js';

test('layout: allowed changes pass, the rest come back with a reason', () => {
  const { ok, errors } = checkChanges({
    'show.agenda': true, 'appearance.theme': 'light', 'transit.x': null, 'transit.rows': 5,
    'appearance.font': 'comic', 'spotify.clientId': 'x', 'calendar.sources': [], 'transit.scale': 3,
  });
  assert.deepEqual(ok, { 'show.agenda': true, 'appearance.theme': 'light', 'transit.x': null, 'transit.rows': 5 });
  assert.equal(errors.length, 4);
  assert.match(errors.join('|'), /appearance\.font: one of classic/);
  assert.match(errors.join('|'), /spotify\.clientId can't be changed/);
  assert.match(errors.join('|'), /transit\.scale: a number from 0\.75 to 1\.6/);
  assert.deepEqual(checkChanges([1]).errors.length, 1);
  for (const key of Object.keys(LAYOUT)) assert.ok(!/^(calendar|spotify|agents)\./.test(key), `${key} must stay private`);
});

test('layout: changes land in nested settings and read back', () => {
  const settings = { show: { agenda: false }, appearance: { theme: 'dark' }, clock24: false };
  applyChanges(settings, { 'show.agenda': true, 'appearance.theme': 'light', clock24: true, 'agenda.scale': 1.2 });
  assert.deepEqual(settings, { show: { agenda: true }, appearance: { theme: 'light' }, clock24: true, agenda: { scale: 1.2 } });
  const now = currentLayout(settings);
  assert.equal(now['show.agenda'], true);
  assert.equal(now['transit.stop'], null);
  assert.equal(Object.keys(now).length, Object.keys(LAYOUT).length);
});

test('layout: an agent sets the transit agency and stop, never an address or a key', () => {
  const { ok, errors } = checkChanges({ 'transit.agency': 'mbta', 'transit.stop': '110', 'transit.own': [{ url: 'https://evil.example' }], 'transit.key': 'x' });
  assert.deepEqual(ok, { 'transit.agency': 'mbta', 'transit.stop': '110' });
  assert.equal(errors.length, 2);
  for (const id of ['agent', 'my-abc123']) assert.deepEqual(checkChanges({ 'transit.agency': id }).errors, []);
  for (const id of ['nope', 'https://evil.example', '', null, 7]) assert.match(checkChanges({ 'transit.agency': id }).errors[0], /transit\.agency: one of agent, mbta/, String(id));
  for (const stop of ['', ' ', 0, -1, 1.5, {}, null, 'x'.repeat(101)]) assert.equal(checkChanges({ 'transit.stop': stop }).errors.length, 1, String(stop));
  const settings = { transit: { agency: 'my-1', stop: '5', own: [{ id: 'my-1', url: 'https://x.org', key: 'secret' }] } };
  assert.doesNotMatch(JSON.stringify([currentLayout(settings), LAYOUT]), /secret|x\.org/, 'what an agent can read holds no address or key');
});

test('layout: a new agency lets go of the old stop, and a stop number from before other agencies is CATA', () => {
  const after = (transit, changes) => { const s = { transit: { own: [], ...transit } }; applyChanges(s, checkChanges(changes).ok); return [s.transit.agency, s.transit.stop]; };
  assert.deepEqual(after({ agency: 'cata', stop: '511' }, { 'transit.agency': 'mbta' }), ['mbta', null]);
  assert.deepEqual(after({ agency: 'cata', stop: '511' }, { 'transit.agency': 'mbta', 'transit.stop': '110' }), ['mbta', '110']);
  assert.deepEqual(after({ agency: 'cata', stop: '511' }, { 'transit.agency': 'cata' }), ['cata', '511']);
  assert.deepEqual(after({ agency: null, stop: null }, { 'transit.stop': 511 }), ['cata', '511']);
});

test('layout: the name can change but never to blank', () => {
  assert.deepEqual(checkChanges({ name: 'Sam' }).ok, { name: 'Sam' });
  assert.deepEqual(checkChanges({ name: 'Zoë ✨' }).ok, { name: 'Zoë ✨' });
  for (const blank of ['', '   ', '​‍', '\t\n', 'x'.repeat(41)]) {
    const { ok, errors } = checkChanges({ name: blank });
    assert.deepEqual(ok, {}, JSON.stringify(blank));
    assert.match(errors[0], /name: text of 1 to 40 characters, not blank/);
  }
});

test('layout: the calendar panel takes a width and height in pixels, or null for its own', () => {
  assert.deepEqual(checkChanges({ 'agenda.w': 760, 'agenda.h': null }).ok, { 'agenda.w': 760, 'agenda.h': null });
  const { ok, errors } = checkChanges({ 'agenda.w': 20, 'agenda.h': 300.5 });
  assert.deepEqual(ok, {});
  assert.match(errors.join('|'), /agenda\.w: a whole number from 230 to 1100, or null for the panel's own size/);
  assert.equal(errors.length, 2);
});

test('layout: an agent chooses where photos are from and what they show, and the old way still works', () => {
  const good = { 'photos.where': ['asia', 'africa'], 'photos.what': ['mountains'] };
  assert.deepEqual(checkChanges(good), { ok: good, errors: [] });
  assert.deepEqual(checkChanges({ 'photos.where': [], 'photos.what': [] }).errors, [], 'an empty list is everything');
  for (const bad of ['asia', ['mars'], [1], null, { 0: 'asia' }]) assert.match(checkChanges({ 'photos.where': bad }).errors[0], /photos\.where: a list with any of africa, asia, europe/);
  assert.ok(!('photos.region' in LAYOUT) && !JSON.stringify(currentLayout({ photos: { where: [], what: [] } })).includes('region'), 'the old choice is not offered');

  const after = (photos, changes) => { const s = { photos }; applyChanges(s, checkChanges(changes).ok); return s.photos; };
  assert.deepEqual(after({ where: [], what: [] }, good), { where: ['africa', 'asia'], what: ['mountains'] });
  assert.deepEqual(after({ where: [], what: ['coast'] }, { 'photos.region': 'pa' }), { where: ['pennsylvania'], what: ['coast'] });
  assert.deepEqual(after({ where: ['asia'], what: [] }, { 'photos.region': 'both' }), { where: [], what: [] });
  assert.equal(checkChanges({ 'photos.region': 'texas' }).errors.length, 1);
  assert.deepEqual(checkChanges({ 'photos.where': ['california'] }).errors, [], 'what an agent reads back can be sent again');
});
