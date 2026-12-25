import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PHOTOS } from '../../extension/js/photos.js';
import { OLD_WHERE, WHAT, WHERE, fits, migratePhotos, photoFor, photosFor, tapped } from '../../extension/js/photochoice.js';

const choice = (p = {}) => ({ where: [], what: [], hidden: [], favorites: [], favoritesOnly: false, ...p });
const moved = (p) => { const next = { where: [], what: [], ...p }; migratePhotos(next); return next; };
const ids = (list) => list.map(([id]) => id);

test('the generated list: every photo has an id of its own, a place, credits and secure Wikimedia addresses', () => {
  assert.ok(PHOTOS.length >= 200, `${PHOTOS.length} photos`);
  assert.equal(new Set(PHOTOS.map((p) => p.id)).size, PHOTOS.length, 'ids are unique');
  assert.equal(new Set(PHOTOS.map((p) => p.page)).size, PHOTOS.length, 'no photo is in twice');
  for (const p of PHOTOS) {
    assert.match(p.id, /^[a-z0-9-]{3,60}$/);
    assert.ok(p.title.trim().length > 3 && p.title.length <= 80, `${p.id}: a place`);
    assert.ok(p.author.trim() && p.author !== 'Unknown' && !/[<>]/.test(p.author), `${p.id}: a photographer`);
    assert.match(p.license, /^(CC0|Public domain|CC BY(-SA)? \d\.\d( [a-z]{2,3})?)$/, p.id);
    assert.ok(ids(WHERE).includes(p.region), `${p.id}: ${p.region}`);
    assert.ok(!p.area || (ids(OLD_WHERE).includes(p.area) && p.region === 'north-america'), `${p.id}: ${p.area}`);
    assert.ok(ids(WHAT).includes(p.category) && p.category !== 'mine', `${p.id}: ${p.category}`);
    for (const url of [p.src, p.preview]) assert.match(url, /^https:\/\/(thumb|upload)\.wikimedia\.org\/wikipedia\/commons\//, p.id);
    assert.match(p.page, /^https:\/\/commons\.wikimedia\.org\/wiki\/File:/, p.id);
    assert.ok(p.w >= 3840 && p.h >= 2100 && p.w / p.h >= 1.3 && p.w / p.h <= 2, `${p.id}: ${p.w}x${p.h}`);
  }
});

test('every part of the world and every kind of scene is well covered', () => {
  for (const [id] of WHERE) assert.ok(PHOTOS.filter((p) => p.region === id).length >= 15, id);
  for (const [id] of OLD_WHERE) assert.ok(PHOTOS.filter((p) => p.area === id).length >= 30, id);
  for (const [id] of WHAT) assert.ok(id === 'mine' || PHOTOS.filter((p) => p.category === id).length >= 8, id);
});

test('photos next to each other are from different parts of the world, so Next travels', () => {
  const longest = PHOTOS.reduce((n, p, i) => ({ run: p.region === PHOTOS[i - 1]?.region ? n.run + 1 : 1, max: Math.max(n.max, p.region === PHOTOS[i - 1]?.region ? n.run + 1 : 1) }), { run: 0, max: 0 }).max;
  assert.ok(longest <= 2, `${longest} in a row`);
});

test('a choice of places and scenes: any number, and nothing chosen is everything', () => {
  assert.equal(photosFor(PHOTOS, choice()).length, PHOTOS.length);
  const two = photosFor(PHOTOS, choice({ where: ['africa', 'asia'] }));
  assert.deepEqual([...new Set(two.map((p) => p.region))].sort(), ['africa', 'asia']);
  const coast = photosFor(PHOTOS, choice({ where: ['europe'], what: ['coast'] }));
  assert.ok(coast.length && coast.every((p) => p.region === 'europe' && p.category === 'coast'));
  const mine = { id: 'mine-1', category: 'mine', mine: true };
  assert.ok(fits(mine, choice({ where: ['africa'] })), 'your own photos belong everywhere');
  assert.ok(!fits(mine, choice({ what: ['coast'] })) && fits(mine, choice({ what: ['mine'] })));
});

test('a choice with no photos still gives photos: the place wins over the scene, and hidden ones stay hidden', () => {
  const all = [{ id: 'a', region: 'asia', category: 'coast' }, { id: 'b', region: 'asia', category: 'cities' }, { id: 'c', region: 'africa', category: 'desert' }];
  const got = (p, list = all) => photosFor(list, choice(p)).map((x) => x.id);
  assert.deepEqual(got({ where: ['asia'], what: ['desert'] }), ['a', 'b']);
  assert.deepEqual(got({ where: ['asia'], what: ['desert'], hidden: ['a'] }), ['b']);
  assert.deepEqual(got({ where: ['oceania'] }), ['a', 'b', 'c']);
  assert.deepEqual(got({ what: ['mine'] }), ['a', 'b', 'c'], 'only your photos, before you added any');
  assert.deepEqual(got({ where: ['asia'], favoritesOnly: true }), ['a', 'b'], 'no favorites there yet');
  assert.deepEqual(got({ where: ['asia'], favoritesOnly: true, favorites: ['b', 'c'] }), ['b']);
  assert.deepEqual(got({ hidden: ['a', 'b', 'c'] }), ['a', 'b', 'c'], 'even with everything hidden');
  for (const [where] of WHERE) for (const [what] of WHAT) assert.ok(photosFor(PHOTOS, choice({ where: [where], what: [what] })).every((p) => p.region === where), `${where}, ${what}`);
});

test('tapping: adds, takes out, and all of them or none is everything', () => {
  const options = [['a'], ['b'], ['c']];
  assert.deepEqual(tapped([], 'a', options), ['a']);
  assert.deepEqual(tapped(['a'], 'b', options), ['a', 'b']);
  assert.deepEqual(tapped(['a', 'b'], 'a', options), ['b']);
  assert.deepEqual(tapped(['b'], 'b', options), []);
  assert.deepEqual(tapped(['a', 'b'], 'c', options), []);
});

test('choices saved before: one state keeps showing just that state, both becomes the whole world', () => {
  for (const [region, area, n] of [['ca', 'california', 63], ['pa', 'pennsylvania', 39]]) {
    const p = moved({ region, off: [], favorites: ['x'], hidden: ['y'] });
    assert.deepEqual(p, { where: [area], what: [], favorites: ['x'], hidden: ['y'] });
    const list = photosFor(PHOTOS, choice(p));
    assert.ok(list.length > n * 0.8 && list.every((ph) => ph.area === area), `${list.length} from ${area}`);
  }
  assert.deepEqual(moved({ region: 'both', off: [] }), { where: [], what: [] });
  assert.deepEqual(moved({ region: 'mars', off: 7 }), { where: [], what: [] }, 'nonsense is everything');
});

test('choices saved before: places switched off stay off, unless only part of a kind of scene was', () => {
  const off = (p) => { const { what } = moved(p); return what.length ? ids(WHAT).filter((id) => !what.includes(id)) : []; };
  assert.deepEqual(off({ region: 'both', off: ['desert', 'mine'] }), ['desert', 'mine']);
  assert.deepEqual(off({ region: 'both', off: ['goldengate'] }), []);
  assert.deepEqual(off({ region: 'ca', off: ['goldengate', 'sf'] }), ['cities'], 'Philadelphia was never offered there');
  assert.deepEqual(off({ region: 'pa', off: ['philly', 'pittsburgh', 'greenery'] }), ['forests', 'cities']);
  assert.deepEqual(off({ region: 'both', off: ['lakes'] }), ['lakes']);
  assert.deepEqual(off({ region: 'both', off: [], categories: ['parks', 'coast'] }), ['lakes', 'waterfalls', 'forests', 'desert', 'mine'], 'the oldest way: the places that were on');
});

test('a new choice is left alone, without what this version does not know', () => {
  assert.deepEqual(moved({ where: ['asia', 'atlantis', 'africa'], what: ['coast', 'moons'] }), { where: ['africa', 'asia'], what: ['coast'] });
  assert.deepEqual(moved({ where: null, what: 'coast?' }), { where: [], what: [] });
  const part = { motion: false };
  migratePhotos(part);
  assert.deepEqual(part, { motion: false });
});

test('the photo of the day: the same all day, and every part of the world comes up about as often', () => {
  assert.equal(photoFor(PHOTOS, '2026-1-5'), photoFor(PHOTOS, '2026-1-5'));
  const days = Array.from({ length: 1200 }, (_, i) => photoFor(PHOTOS, `day-${i}`));
  for (const [id, label] of WHERE) {
    const share = days.filter((p) => p.region === id).length / days.length;
    assert.ok(share > 0.1 && share < 0.24, `${label}: ${share}`);
  }
  assert.ok(new Set(days).size > PHOTOS.length * 0.8, 'nearly every photo comes up');
  const mine = [{ id: 'mine-1', mine: true }, { id: 'mine-2', mine: true }];
  assert.ok(mine.includes(photoFor(mine, 'x')), 'only your own photos');
});

test('setup: the photos picked for its scenes and place buttons are all in the list, from every part of the world', () => {
  const source = readFileSync(new URL('../../extension/js/onboarding.js', import.meta.url), 'utf8');
  const [, picks, thumbs] = source.match(/const PICKS = (\{[\s\S]*?\n\});[\s\S]*?const THUMBS = (\{[\s\S]*?\n\});/).map((x) => (x[0] === '{' ? new Function(`return ${x}`)() : x));
  const photo = (id) => PHOTOS.find((p) => p.id === id) || assert.fail(`${id} is not in the list`);
  for (const [scene, list] of Object.entries(picks)) {
    const got = list.map(photo);
    for (const [id] of WHERE) assert.ok(got.some((p) => p.region === id), `${scene}: ${id}`);
    for (const [id] of OLD_WHERE) assert.ok(got.some((p) => p.area === id), `${scene}: ${id}`);
  }
  for (const [id] of WHERE) assert.equal(photo(thumbs[id]).region, id);
  photo(thumbs['']);
});
