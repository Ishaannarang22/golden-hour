import test from 'node:test';
import assert from 'node:assert/strict';
import { LAYOUT, checkChanges, applyChanges, currentLayout } from '../../extension/js/layout.js';

test('layout: allowed changes pass, the rest come back with a reason', () => {
  const { ok, errors } = checkChanges({
    'show.agenda': true, 'appearance.theme': 'light', 'transit.x': null, 'transit.rows': 5,
    'appearance.font': 'comic', 'bridge.token': 'x', 'calendar.sources': [], 'transit.scale': 3,
  });
  assert.deepEqual(ok, { 'show.agenda': true, 'appearance.theme': 'light', 'transit.x': null, 'transit.rows': 5 });
  assert.equal(errors.length, 4);
  assert.match(errors.join('|'), /appearance\.font: one of classic/);
  assert.match(errors.join('|'), /bridge\.token can't be changed/);
  assert.match(errors.join('|'), /transit\.scale: a number from 0\.75 to 1\.6/);
  assert.deepEqual(checkChanges([1]).errors.length, 1);
  for (const key of Object.keys(LAYOUT)) assert.ok(!/^(bridge|calendar|spotify|agents)\./.test(key), `${key} must stay private`);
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
