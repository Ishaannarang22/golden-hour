// Designs, data and patches, limits, what comes back from the screen, and where panels go.
import test from 'node:test';
import assert from 'node:assert/strict';
import { addSchedule, changeData, dropDesign, ensure, noteReport, placeCard, pruneExpired, putCard, removeCard, runDue, setTimeZone, showView, takeEvents } from '../../core/canvas.mjs';
import { applyClientOp, createState, publicState } from '../../core/dashboard.mjs';
import { MAX_DATA, MAX_HTML, deleteDesign, listDesigns, noteTried, publicDesigns, saveDesign, triedWords } from '../../core/designs.mjs';
import { READY } from '../../core/ready/index.mjs';
import { callTool } from '../../core/tools.mjs';
import { MAX_PATCH, applyPatch } from '../../extension/js/patch.js';
import { MARGIN, arrange, boxOf, covers, sizeOf, spotOf } from '../../extension/js/place.js';
import { host } from './core-harness.mjs';

const design = (id, more = {}) => ({ id, description: 'A test design', shape: { n: 'number' }, sample: { n: 1 }, html: '<p>Hi</p>', ...more });
const fresh = () => { const s = createState(); ensure(s); return s; };

test('patch: paths, ids, positions, adding, removing, and nothing half done', () => {
  const data = { title: 'Work', items: [{ id: 'a', text: 'One', done: false }, { id: 'b', text: 'Two' }], tags: ['x', 'y'] };
  const out = applyPatch(data, { 'items.a.done': true, 'items.b': null, 'items.+': { id: 'c', text: 'Three' }, 'items.d': { text: 'Four' }, 'tags.1': 'z', title: null, note: { by: 'Sam' } });
  assert.deepEqual(out, { items: [{ id: 'a', text: 'One', done: true }, { id: 'c', text: 'Three' }, { id: 'd', text: 'Four' }], tags: ['x', 'z'], note: { by: 'Sam' } });
  assert.equal(data.items.length, 2, 'what it was given stays as it was');
  assert.deepEqual(applyPatch(data, { 'items.a': { text: 'New' } }).items[0], { id: 'a', text: 'New' }, 'a replaced item keeps its id');
  assert.deepEqual(applyPatch(data, { 'items.gone': null }), data, 'already gone is fine');
  assert.throws(() => applyPatch(data, { 'items.zz.done': true }), /nothing to change at "items\.zz"; it has 2 items: a, b/);
  assert.throws(() => applyPatch(data, { '__proto__.x': 1 }), /not a path/);
  assert.throws(() => applyPatch(data, { 'items..x': 1 }), /not a path/);
  assert.throws(() => applyPatch(data, [1]), /must be an object/);
  assert.throws(() => applyPatch(data, Object.fromEntries(Array.from({ length: MAX_PATCH + 1 }, (_, i) => [`k${i}`, i]))), /up to 50/);
  assert.equal({}.x, undefined);
});

test('designs: save, improve, use, and delete only when no card needs it', () => {
  const s = fresh();
  assert.equal(saveDesign(s, design('jar'), 'Claude').created, true);
  putCard(s, { id: 'bike', design: 'jar', data: { n: 3 } }, 'ChatGPT');
  const better = saveDesign(s, { id: 'jar', html: '<b>Hi</b>' }, 'ChatGPT');
  assert.deepEqual([better.created, better.design.version, better.usedBy, better.design.description], [false, 2, ['bike'], 'A test design']);
  assert.equal(s.cards[0].kind, 'design');
  assert.equal(publicDesigns(s).find((d) => d.id === 'jar').html, '<b>Hi</b>');
  assert.throws(() => deleteDesign(s, 'jar'), /Still used by bike/);
  removeCard(s, 'bike');
  assert.equal(publicDesigns(s).find((d) => d.id === 'jar').html, undefined, 'only designs on screen travel whole');
  assert.equal(deleteDesign(s, 'jar'), true);
  assert.equal(deleteDesign(s, 'jar'), false);
});

test('designs: clear errors and limits', () => {
  const s = fresh();
  assert.throws(() => saveDesign(s, { id: 'My Design' }), /id must be short lower-case words/);
  assert.throws(() => saveDesign(s, { id: 'half', html: '<p>' }), /needs description, shape, sample/);
  assert.throws(() => saveDesign(s, design('x', { html: 'x'.repeat(MAX_HTML + 1) })), /the most is 120000/);
  assert.throws(() => saveDesign(s, design('x', { html: '<script src="https://a.example/x.js"></script>' })), /never load/);
  assert.throws(() => saveDesign(s, design('x', { html: '<iframe></iframe>' })), /cannot hold another page/);
  assert.throws(() => saveDesign(s, design('x', { sample: [1] })), /sample must be an object/);
  assert.throws(() => putCard(s, { design: 'nope' }), /No design called nope\. There are: work-board/);
  assert.throws(() => putCard(s, { design: 'steps', data: { a: 'x'.repeat(MAX_DATA) } }), /the most is 60000/);
  for (let i = 0; i < 5; i++) saveDesign(s, design(`big-${i}`, { html: 'x'.repeat(115_000) }));
  assert.throws(() => saveDesign(s, design('big-5', { html: 'x'.repeat(115_000) })), /together can hold 600000/);
  s.designs = [];
  for (let i = 0; i < 40; i++) saveDesign(s, design(`d-${i}`));
  assert.throws(() => saveDesign(s, design('one-more')), /already 40 saved designs/);
  assert.ok(saveDesign(s, { id: 'd-3', html: '<i>' }).design.version === 2, 'improving still works when full');
});

test('designs: what ships is ordinary: whole, usable, and the person\'s copy wins until deleted', () => {
  assert.ok(READY.length >= 6);
  for (const d of READY) {
    const s = fresh();
    assert.ok(saveDesign(s, { ...d, id: `copy-${d.id}` }).created, d.id);
    assert.doesNotMatch(d.html + d.description, /—|\p{Extended_Pictographic}/u, d.id);
  }
  const s = fresh();
  putCard(s, { id: 'c', design: 'steps', data: {} }, 'A');
  assert.throws(() => deleteDesign(s, 'steps'), /comes with Golden Hour/);
  const copy = saveDesign(s, { id: 'steps', html: '<p>Mine</p>' }, 'A');
  assert.equal(copy.copied, true);
  assert.equal(listDesigns(s).filter((d) => d.id === 'steps').length, 1);
  dropDesign(s, 'steps');
  assert.equal(s.cards.length, 1, 'the one that ships takes over again');
  saveDesign(s, design('mine'), 'A');
  putCard(s, { id: 'm', design: 'mine' }, 'A');
  dropDesign(s, 'mine');
  assert.deepEqual(s.cards.map((c) => c.id), ['c']);
  assert.equal(takeEvents(s, { agent: 'A' }).at(-1).type, 'dismiss');
});

test('cards: patches, the same again is not news, and a card that changes kind drops its data', () => {
  const s = fresh();
  putCard(s, { id: 'w', design: 'work-board', data: { items: [{ id: 'a', text: 'One', status: 'todo' }] } }, 'A');
  const { updatedAt } = s.cards[0];
  s.cards[0].updatedAt = 'before';
  putCard(s, { id: 'w', data: { items: [{ id: 'a', text: 'One', status: 'todo' }] } }, 'A');
  assert.equal(s.cards[0].updatedAt, 'before');
  putCard(s, { id: 'w', patch: { 'items.a.status': 'done' } }, 'A');
  assert.equal(s.cards[0].data.items[0].status, 'done');
  assert.ok(s.cards[0].updatedAt >= updatedAt);
  assert.throws(() => putCard(s, { id: 'new', patch: { a: 1 } }), /No card with id new to patch/);
  putCard(s, { id: 'w', kind: 'text', text: 'Plain' }, 'A');
  assert.equal(s.cards[0].data, undefined);
  assert.throws(() => putCard(s, { id: 'w', patch: { a: 1 } }), /patch changes the data of a design or html card/);
});

test('cards: together they stay under the limit, but one that shrinks always fits', () => {
  const s = fresh();
  for (let i = 0; i < 6; i++) putCard(s, { id: `h${i}`, html: 'x'.repeat(115_000) }, 'A');
  assert.throws(() => putCard(s, { id: 'h6', html: 'x'.repeat(115_000) }, 'A'), /hold too much together/);
  s.cards.push({ id: 'old', kind: 'html', html: 'x'.repeat(119_000) });   // from a version without this limit
  putCard(s, { id: 'old', html: 'x'.repeat(100_000) }, 'A');
  assert.equal(s.cards.at(-1).html.length, 100_000);
  // A long log of large answers loses its oldest, never its newest.
  for (let i = 0; i < 80; i++) applyClientOp(s, { type: 'card.event', cardId: 'h0', eventType: 'reply', value: `${i} ${'y'.repeat(9000)}` });
  assert.ok(JSON.stringify(s.events).length < 210_000);
  assert.ok(s.events.at(-1).value.startsWith('79 ') && s.events.at(-1).value.length < 4100);
});

test('the person changes data: applied, told once with everything in a row, and dropped when it no longer fits', () => {
  const s = fresh();
  putCard(s, { id: 'w', design: 'work-board', data: { items: [{ id: 'a', status: 'todo' }, { id: 'b', status: 'todo' }] } }, 'A');
  applyClientOp(s, { type: 'card.data', cardId: 'w', patch: { 'items.a.status': 'doing' } });
  applyClientOp(s, { type: 'card.data', cardId: 'w', patch: { 'items.b.status': 'done' } });
  applyClientOp(s, { type: 'card.data', cardId: 'w', patch: { 'items.a.status': 'done' } });
  assert.deepEqual(s.cards[0].data.items.map((x) => x.status), ['done', 'done']);
  const events = takeEvents(s, { agent: 'A' });
  assert.equal(events.length, 1);
  assert.deepEqual(events[0].patch, { 'items.b.status': 'done', 'items.a.status': 'done' });
  assert.equal(changeData(s, 'w', { 'items.gone.status': 'done' }), false);
  assert.equal(changeData(s, 'nope', { a: 1 }), false);
  assert.equal(takeEvents(s, { agent: 'A' }).length, 0);
});

test('reports: a new problem is one event, a stale report is ignored, and they go with the card', () => {
  const s = fresh();
  const { card } = putCard(s, { id: 'h', html: '<p>' }, 'A');
  const wide = { width: 300, height: 90, text: 'Hi', problems: [{ kind: 'wide', message: '400 px in 300 px' }, { kind: 'made-up', message: 'x' }] };
  assert.equal(noteReport(s, 'h', wide, 'another time'), false);
  applyClientOp(s, { type: 'card.report', cardId: 'h', of: card.updatedAt, report: wide });
  applyClientOp(s, { type: 'card.report', cardId: 'h', of: card.updatedAt, report: { ...wide, width: 310 } });
  const [e, ...more] = takeEvents(s, { agent: 'A' });
  assert.equal(more.length, 0);
  assert.equal(e.problem, 'it is wider than its place: 400 px in 300 px');
  assert.deepEqual([s.reports.h.width, s.reports.h.problems.length], [310, 1]);
  assert.equal('reports' in publicState(s), false);
  s.cards[0].expiresAt = new Date(0).toISOString();
  pruneExpired(s);
  assert.deepEqual(s.reports, {});
});

test('tries: kept for the version that was tried, and put in words', () => {
  const s = fresh();
  saveDesign(s, design('jar'), 'A');
  const tries = [{ with: 'sample', width: 300, height: 80, text: 'Hi', problems: [] }, { with: 'no data', width: 300, height: 0, problems: [{ kind: 'error', message: 'x is undefined' }] }];
  noteTried(s, { id: 'jar', version: 7, tries });
  assert.equal(s.designs[0].tried, undefined);
  noteTried(s, { id: 'jar', version: 1, tries });
  assert.match(triedWords(s.designs[0].tried), /80 px tall at 300 wide\.\nWith no data, 300 px wide: it threw an error: x is undefined\.\nIt reads: "Hi"/);
});

test('tools: the answer says where to look, and list_cards and get_design say how it came out', async () => {
  let ctx = host();
  const put = (card = {}) => callTool('put_card', { card: { id: 'c', design: 'steps', data: {}, ...card } }, ctx);
  const onScreen = async () => JSON.parse(await callTool('list_cards', {}, ctx))[0].onScreen;
  assert.match(await put(), /within seconds\.\nGive it half a minute, then list_cards says how it came out \(onScreen\)/);
  assert.equal(await onScreen(), undefined, 'nobody has drawn it yet');
  ctx.state.cards[0].updatedAt = new Date(Date.now() - 5000).toISOString();
  noteReport(ctx.state, 'c', { width: 320, height: 140, text: 'Bike $340', problems: [] }, ctx.state.cards[0].updatedAt);
  assert.deepEqual([(await onScreen()).width, (await onScreen()).text], [320, 'Bike $340']);
  assert.match(await put({ data: { n: 1 }, place: 'overlay' }), /opens when the person clicks its pill/);
  assert.equal(await onScreen(), undefined, 'and not for an older version of the card');
  assert.doesNotMatch(await callTool('put_card', { card: { id: 't', text: 'Hi' } }, ctx), /onScreen/, 'plain cards need no look');

  assert.match(await callTool('save_design', design('jar'), ctx), /Saved design jar \(version 1\)\.\nAn open dashboard is trying it now.*get_design/);
  assert.equal(ctx.sent.at(-1).type, 'design.try');
  const read = async () => JSON.parse(await callTool('get_design', { id: 'jar' }, ctx));
  assert.deepEqual([(await read()).html, (await read()).tried], ['<p>Hi</p>', undefined]);
  noteTried(ctx.state, { id: 'jar', version: 1, tries: [{ with: 'sample', width: 300, height: 80, text: 'Hi', problems: [] }] });
  assert.match((await read()).tried, /80 px tall at 300 wide/);
  assert.match(await callTool('delete_design', { id: 'jar' }, ctx), /Deleted design jar/);

  ctx = host({ tabs: 0 });
  assert.doesNotMatch(await put(), /onScreen/, 'no dashboard, nothing to look at yet');
  assert.match(await callTool('save_design', design('jar'), ctx), /No dashboard is open to try it on/);
});

test('views: full and grid', () => {
  const s = fresh();
  for (const id of ['a', 'b', 'c']) putCard(s, { id }, 'A');
  assert.deepEqual(showView(s, { layout: 'full', cards: ['a'] }).keep, []);
  const v = showView(s, { layout: 'grid', areas: ['a a b', 'a a .', 'c c c'] });
  assert.deepEqual([v.cards, v.areas], [['a', 'b', 'c'], ['a a b', 'a a .', 'c c c']]);
  assert.throws(() => showView(s, { layout: 'grid' }), /needs areas/);
  assert.throws(() => showView(s, { layout: 'grid', areas: ['a b', 'b a'] }), /has to fill one rectangle/);
  assert.throws(() => showView(s, { layout: 'grid', areas: ['a b', 'a'] }), /same number of cells/);
  assert.throws(() => showView(s, { layout: 'grid', areas: ['a z'] }), /No card with id z/);
});

test('boxes: checked, and the person\'s own spot is kept, limited and given back', () => {
  const s = fresh();
  assert.deepEqual(putCard(s, { id: 'p', place: 'panel', box: { x: 0, y: 1, w: 0.5 } }, 'A').card.box, { x: 0, y: 1, w: 0.5 });
  assert.throws(() => putCard(s, { place: 'panel', box: { x: 2 } }), /box\.x must be from 0 to 1/);
  assert.throws(() => putCard(s, { place: 'panel', box: { w: 0 } }), /box\.w must be pixels/);
  applyClientOp(s, { type: 'card.place', cardId: 'p', box: { x: 0.9, y: 0.1, w: 300, over: 1 } });
  putCard(s, { id: 'p', box: { x: 0, y: 0 } }, 'A');
  assert.equal(s.spots.p.x, 0.9);
  assert.equal(s.spots.p.over, true);
  removeCard(s, 'p');
  assert.ok(s.spots.p, 'kept, in case the card comes back tomorrow');
  assert.equal(placeCard(s, 'p', { x: 'left' }), false);
  for (let i = 0; i < 120; i++) placeCard(s, `p${i}`, { x: 0.5, y: 0.5 });
  assert.equal(Object.keys(s.spots).length, 100);
  placeCard(s, 'p119', null);
  assert.equal(s.spots.p119, undefined);
});

const WIN = { width: 1280, height: 720 };
const CLOCK = { left: 400, top: 150, right: 880, bottom: 500 };
const inside = (r, w, h) => r.left >= MARGIN && r.top >= MARGIN && r.left + w <= WIN.width - MARGIN && r.top + h <= WIN.height - MARGIN;

test('place: any box lands on screen, clear of the clock, at any window size', () => {
  for (const win of [WIN, { width: 1920, height: 1080 }, { width: 1024, height: 640 }]) {
    const clock = { left: win.width / 2 - 200, right: win.width / 2 + 200, top: win.height * 0.2, bottom: win.height * 0.65 };
    for (const x of [0, 0.3, 0.5, 1]) for (const y of [0, 0.4, 0.5, 1]) {
      const { w, h } = sizeOf({ w: 260 }, win, 140);
      const [r] = arrange([{ id: 'p', ...spotOf({ x, y }, { w, h }, win), w, h }], { ...win, middle: [clock] });
      assert.ok(!r.fold && r.left >= MARGIN && r.left + w <= win.width - MARGIN && r.top + h <= win.height - MARGIN, `${win.width} ${x} ${y}`);
      assert.ok(!covers({ left: r.left, top: r.top, right: r.left + w, bottom: r.top + h }, [clock]), `${win.width} ${x} ${y}`);
    }
  }
});

test('place: panels keep clear of each other, no room folds, and the person may cover the clock on purpose', () => {
  const p = (id, more) => ({ id, left: 30, top: 200, w: 300, h: 160, ...more });
  const [a, b] = arrange([p('a'), p('b')], { ...WIN, middle: [CLOCK] });
  assert.ok(!covers({ ...a, right: a.left + 300, bottom: a.top + 160 }, [{ ...b, right: b.left + 300, bottom: b.top + 160 }]));
  assert.ok(inside(b, 300, 160));
  assert.deepEqual(arrange([p('huge', { w: 1200, h: 600 })], { ...WIN, middle: [CLOCK] }), [{ id: 'huge', fold: true }]);
  const [over] = arrange([p('mine', { left: 500, top: 200, mine: true, over: true })], { ...WIN, middle: [CLOCK] });
  assert.deepEqual([over.left, over.top], [500, 200]);
});

test('place: sizes in px or shares, and a box read back from where it was left', () => {
  assert.equal(sizeOf({ w: 0.5, h: 0.5 }, WIN).w, 640);
  assert.equal(sizeOf({ w: 9000 }, WIN, 100).w, WIN.width - 2 * MARGIN);
  assert.equal(sizeOf({ w: 10, h: 10 }, WIN).w, 200);
  const size = { w: 300, h: 200 };
  const box = boxOf({ left: 700, top: 90, ...size }, WIN);
  assert.deepEqual(spotOf(box, size, WIN), { left: 700, top: 90 });
});

test('state saved before designs still loads', () => {
  const s = { cards: [{ id: 'h', kind: 'html', html: '<p>Old</p>', agent: 'A', place: 'stack', updatedAt: 'x' }], events: [], schedules: [], designs: undefined };
  ensure(s);
  assert.deepEqual([s.designs, s.spots, s.reports], [[], {}, {}]);
  putCard(s, { id: 'h', data: { a: 1 } }, 'A');
  assert.deepEqual([s.cards[0].html, s.cards[0].data], ['<p>Old</p>', { a: 1 }]);
});

test('schedules: a cron with no next time within a year runs its last time and ends', () => {
  const s = fresh();
  addSchedule(s, { cron: '0 9 * * *', do: { type: 'message', text: 'Daily' } }, 'A');
  s.schedules.push({ id: 'leap', cron: '0 0 30 2 *', do: { type: 'message', text: 'Rare' }, nextRun: new Date(Date.now() - 1000).toISOString(), runs: 0 });
  assert.equal(setTimeZone(s, 'Asia/Tokyo'), true);
  const ran = [];
  assert.equal(runDue(s, (x) => ran.push(x.id)), true);
  assert.deepEqual(ran, ['leap']);
  assert.deepEqual(s.schedules.map((x) => x.cron), ['0 9 * * *']);
});
