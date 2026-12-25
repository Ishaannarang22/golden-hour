import test from 'node:test';
import assert from 'node:assert/strict';
import { putCard, removeCard, addEvent, takeEvents, ensure, addSchedule, runDue, pruneExpired, setTimeZone, showView, endView, settleView, KEEPABLE } from '../../core/canvas.mjs';
import { nextCron, parseCron, isTimeZone, localDate, wallTime } from '../../core/time.mjs';

const at = (y, m, d, h, mi) => new Date(y, m - 1, d, h, mi);

test('cron: weekdays at 9 skips the weekend', () => {
  assert.equal(nextCron('0 9 * * 1-5', at(2026, 11, 28, 10, 0)).toString(), at(2026, 11, 30, 9, 0).toString());
});
test('cron: steps, ranges and lists', () => {
  assert.equal(nextCron('*/15 * * * *', at(2026, 11, 29, 4, 50)).getMinutes(), 0);
  assert.equal(nextCron('30 8 1 * *', at(2026, 11, 29, 4, 50)).toString(), at(2026, 12, 1, 8, 30).toString());
  assert.equal(nextCron('0 9,17 * * *', at(2026, 11, 29, 10, 0)).getHours(), 17);
  assert.equal(nextCron('0 18 * * 7', at(2026, 11, 29, 4, 50)).getDay(), 0, 'day 7 means Sunday');
});
test('cron: rejects bad input', () => {
  assert.throws(() => parseCron('61 * * * *'));
  assert.throws(() => parseCron('* * *'));
  assert.throws(() => nextCron('0 0 31 2 *'), /never runs/);
});

test('cards: create, update in place, validate, remove', () => {
  const s = {}; ensure(s);
  const a = putCard(s, { id: 'x', title: 'One' }, 'Bot');
  assert.equal(a.created, true);
  assert.equal(s.cards[0].place, 'stack');
  assert.equal(s.cards[0].agent, 'Bot');
  const b = putCard(s, { id: 'x', title: 'Two' }, 'Bot');
  assert.equal(b.created, false);
  assert.equal(s.cards.length, 1);
  assert.equal(s.cards[0].title, 'Two');
  assert.throws(() => putCard(s, { place: 'moon' }), /place/);
  assert.throws(() => putCard(s, { kind: 'chart', chart: { type: 'pie' } }), /chart.type/);
  assert.throws(() => putCard(s, { actions: [1, 2, 3, 4, 5] }), /actions/);
  assert.ok(removeCard(s, 'x'));
  assert.equal(s.cards.length, 0);
});
test('cards: ttl expires and is pruned', () => {
  const s = {}; ensure(s);
  putCard(s, { id: 'old', expiresAt: new Date(Date.now() - 1000).toISOString() });
  putCard(s, { id: 'new', ttlMinutes: 10 });
  assert.ok(pruneExpired(s));
  assert.deepEqual(s.cards.map((c) => c.id), ['new']);
});
test('events: actions, checks, removeOnAction, delivered once per agent', () => {
  const s = {}; ensure(s);
  putCard(s, { id: 'q', actions: [{ id: 'yes' }], removeOnAction: true }, 'A');
  putCard(s, { id: 'l', kind: 'list', items: [{ id: 'i1', text: 'x', done: false }] }, 'B');
  addEvent(s, { cardId: 'l', type: 'check', itemId: 'i1', value: true });
  assert.equal(s.cards.find((c) => c.id === 'l').items[0].done, true);
  addEvent(s, { cardId: 'q', type: 'action', action: 'yes' });
  assert.equal(s.cards.some((c) => c.id === 'q'), false);
  assert.equal(takeEvents(s, { agent: 'a', peek: true }).length, 1);
  assert.equal(takeEvents(s, { agent: 'A' }).length, 1);
  assert.equal(takeEvents(s, { agent: 'A' }).length, 0, 'delivered events are not repeated');
  assert.equal(takeEvents(s, { agent: 'B' }).length, 1);
});
test('schedules: one-off runs once, cron keeps going, bad input rejected', () => {
  const s = {}; ensure(s);
  addSchedule(s, { at: new Date(Date.now() - 1000).toISOString(), do: { type: 'task', title: 't' } }, 'A');
  addSchedule(s, { cron: '* * * * *', do: { type: 'message', text: 'hi' } }, 'A');
  s.schedules[1].nextRun = new Date(Date.now() - 1000).toISOString();
  const ran = [];
  assert.ok(runDue(s, (x) => ran.push(x.do.type)));
  assert.deepEqual(ran.sort(), ['message', 'task']);
  assert.equal(s.schedules.length, 1);
  assert.ok(new Date(s.schedules[0].nextRun) > new Date());
  assert.throws(() => addSchedule(s, { do: { type: 'task' } }), /exactly one/);
  assert.throws(() => addSchedule(s, { at: 'soon', do: { type: 'task' } }), /valid/);
  assert.throws(() => addSchedule(s, { at: new Date().toISOString(), do: { type: 'dance' } }), /do.type/);
});

// Time zones: explicit instants and zones, so these pass on any machine and any day.
const utc = (iso) => new Date(iso).toISOString();
test('cron in a time zone: Los Angeles winter and summer, India half hour, weekdays by local day', () => {
  assert.equal(utc(nextCron('30 7 * * *', new Date('2026-01-15T00:00:00Z'), 'America/Los_Angeles')), '2026-01-15T15:30:00.000Z');
  assert.equal(utc(nextCron('30 7 * * *', new Date('2026-07-15T00:00:00Z'), 'America/Los_Angeles')), '2026-07-15T14:30:00.000Z');
  assert.equal(utc(nextCron('0 9 * * *', new Date('2026-01-15T00:00:00Z'), 'Asia/Kolkata')), '2026-01-15T03:30:00.000Z');
  // Friday 10:00 in Tokyo is still Friday 01:00 UTC: the next weekday 9:00 is Monday in Tokyo.
  assert.equal(utc(nextCron('0 9 * * 1-5', new Date('2026-01-16T01:00:00Z'), 'Asia/Tokyo')), '2026-01-19T00:00:00.000Z');
});
test('cron in a time zone: DST nights', () => {
  // 2:30 does not exist on 8 March 2026 in Los Angeles: it runs an hour later, at 3:30 PDT, then normally.
  const skipped = nextCron('30 2 * * *', new Date('2026-03-08T08:00:00Z'), 'America/Los_Angeles');
  assert.equal(utc(skipped), '2026-03-08T10:30:00.000Z');
  assert.equal(utc(nextCron('30 2 * * *', skipped, 'America/Los_Angeles')), '2026-03-09T09:30:00.000Z');
  // 1:30 happens twice on 1 November 2026: it runs once, the first time.
  const twice = nextCron('30 1 * * *', new Date('2026-11-01T07:00:00Z'), 'America/Los_Angeles');
  assert.equal(utc(twice), '2026-11-01T08:30:00.000Z');
  assert.equal(utc(nextCron('30 1 * * *', twice, 'America/Los_Angeles')), '2026-11-02T09:30:00.000Z');
  assert.equal(utc(nextCron('0 * * * *', new Date('2026-11-01T08:30:00Z'), 'America/Los_Angeles')), '2026-11-01T10:00:00.000Z');
});
test('time zone: dates, schedules pick up the saved zone, bad zones are ignored', () => {
  assert.equal(localDate(Date.parse('2026-01-15T02:00:00Z'), 'America/Los_Angeles'), '2026-01-14');
  assert.equal(localDate(Date.parse('2026-01-15T02:00:00Z'), 'Asia/Kolkata'), '2026-01-15');
  const hourIn = (iso, tz) => new Date(wallTime(Date.parse(iso), tz)).getUTCHours();
  const s = {}; ensure(s);
  assert.equal(s.timeZone, '');
  assert.equal(setTimeZone(s, 'Mars/Olympus_Mons'), false);
  assert.equal(setTimeZone(s, ''), false);
  assert.equal(s.timeZone, '');
  addSchedule(s, { cron: '0 9 * * *', do: { type: 'message', text: 'hi' } }, 'A');
  assert.ok(setTimeZone(s, 'Asia/Kolkata'));
  assert.equal(setTimeZone(s, 'Asia/Kolkata'), false, 'no change');
  assert.equal(hourIn(s.schedules[0].nextRun, 'Asia/Kolkata'), 9, 'an existing schedule moves to the new zone');
  addSchedule(s, { cron: '30 7 * * *', do: { type: 'message', text: 'hi' } }, 'A');
  assert.equal(hourIn(s.schedules[1].nextRun, 'Asia/Kolkata'), 7);
  s.schedules[1].nextRun = new Date(Date.now() - 1000).toISOString();
  runDue(s, () => {});
  assert.equal(hourIn(s.schedules[1].nextRun, 'Asia/Kolkata'), 7, 'the next run stays in the zone');
  assert.ok(isTimeZone('Europe/Berlin') && !isTimeZone('Nowhere/Town') && !isTimeZone(42));
});

test('table cards: limits and cleanup', () => {
  const s = {}; ensure(s);
  const { card } = putCard(s, { id: 't', kind: 'table', columns: ['Task', 2], rows: [['Ship', null], [3], []] }, 'A');
  assert.deepEqual(card.columns, ['Task', '2']);
  assert.deepEqual(card.rows, [['Ship', ''], ['3'], []], 'cells become text, short rows are fine');
  assert.throws(() => putCard(s, { kind: 'table', rows: [] }), /table needs columns/);
  assert.throws(() => putCard(s, { kind: 'table', columns: [] }), /table needs columns/);
  assert.throws(() => putCard(s, { kind: 'table', columns: Array(9).fill('c') }), /1 to 8/);
  assert.throws(() => putCard(s, { kind: 'table', columns: ['a'], rows: Array(51).fill(['x']) }), /up to 50/);
  assert.throws(() => putCard(s, { kind: 'table', columns: ['a', 'b'], rows: [['1', '2', '3']] }), /Row 1 .* up to 2 cells/);
  assert.throws(() => putCard(s, { kind: 'table', columns: ['a'], rows: ['not a row'] }), /Row 1/);
  assert.equal(putCard(s, { kind: 'table', columns: Array(8).fill('c'), rows: Array(50).fill(['x']) }).created, true);
  assert.equal(s.cards.length, 2, 'refused cards are not added');
});
test('board cards: limits, default ids and cleanup', () => {
  const s = {}; ensure(s);
  const { card } = putCard(s, { id: 'b', kind: 'board', columns: [{ title: 'Not started', items: [{ text: 'Deck', sub: 'Thu' }, { id: 'x', text: 1 }] }, { id: 'done', title: 'Done' }] }, 'A');
  assert.deepEqual(card.columns, [
    { id: '0', title: 'Not started', items: [{ id: '0', text: 'Deck', sub: 'Thu' }, { id: 'x', text: '1', sub: undefined }] },
    { id: 'done', title: 'Done', items: [] }]);
  assert.equal(card.rows, undefined);
  assert.throws(() => putCard(s, { kind: 'board' }), /board needs columns/);
  assert.throws(() => putCard(s, { kind: 'board', columns: Array(6).fill({ title: 'c' }) }), /1 to 5/);
  assert.throws(() => putCard(s, { kind: 'board', columns: ['Todo'] }), /column 1 must be an object/);
  assert.throws(() => putCard(s, { kind: 'board', columns: [{ items: Array(31).fill({ text: 'x' }) }] }), /up to 30/);
  assert.throws(() => putCard(s, { kind: 'board', columns: [{ items: ['x'] }] }), /item 1 must be an object/);
  assert.throws(() => putCard(s, { kind: 'board', columns: [{ id: 'a' }, { id: 'a' }] }), /column ids must be unique/);
  assert.throws(() => putCard(s, { kind: 'board', columns: [{ items: [{ id: 'i', text: 'x' }, { id: 'i', text: 'y' }] }] }), /item ids must be unique/);
  assert.equal(putCard(s, { kind: 'board', columns: Array(5).fill(0).map((_, i) => ({ id: `c${i}`, items: Array(30).fill(0).map((__, j) => ({ text: `${j}` })) })) }).created, true);
});
test('cards: changing kind drops columns and rows that no longer fit', () => {
  const s = {}; ensure(s);
  putCard(s, { id: 'c', kind: 'table', columns: ['A'], rows: [['1']] });
  let c = putCard(s, { id: 'c', title: 'Renamed' }).card;
  assert.deepEqual([c.kind, c.columns, c.rows], ['table', ['A'], [['1']]], 'an update without kind keeps the table');
  c = putCard(s, { id: 'c', kind: 'text', text: 'Now prose' }).card;
  assert.equal(JSON.stringify([c.columns, c.rows]), '[null,null]');
  assert.ok(!('columns' in JSON.parse(JSON.stringify(c))));
  putCard(s, { id: 'c', kind: 'table', columns: ['A'], rows: [['1']] });
  c = putCard(s, { id: 'c', kind: 'board', columns: [{ title: 'Todo', items: [{ text: 'x' }] }] }).card;
  assert.equal(c.rows, undefined, 'a board keeps no table rows');
  assert.throws(() => putCard(s, { id: 'c', kind: 'table' }), /table needs columns/, 'a table does not inherit board columns');
  assert.equal(s.cards[0].kind, 'board', 'a refused update changes nothing');
  assert.equal(putCard(s, { kind: 'text', columns: 'junk', rows: 5 }).card.columns, undefined, 'other kinds never carry them');
});
test('events: a board click comes back with its column and item', () => {
  const s = {}; ensure(s);
  putCard(s, { id: 'b', kind: 'board', columns: [{ id: 'todo', items: [{ id: 'deck', text: 'Deck' }] }] }, 'Dot');
  addEvent(s, { cardId: 'b', type: 'click', columnId: 'todo', itemId: 'deck' });
  const [e] = takeEvents(s, { agent: 'dot' });
  assert.equal(e.type, 'click');
  assert.equal(e.columnId, 'todo');
  assert.equal(e.itemId, 'deck');
  assert.equal(e.agent, 'Dot');
  assert.equal(s.cards.length, 1, 'clicking does not remove the board');
});

test('views: layouts, card counts, keep and time limits', () => {
  const s = {}; ensure(s);
  for (const id of ['a', 'b', 'c', 'd', 'e']) putCard(s, { id }, 'Dot');
  const now = Date.parse('2026-12-01T08:00:00Z');
  const v = showView(s, { id: 'm', title: 'Morning', layout: 'single', cards: ['a'] }, 'Dot', now);
  assert.deepEqual(v, { id: 'm', title: 'Morning', layout: 'single', cards: ['a'], keep: ['clock'], until: '2026-12-01T09:00:00.000Z', agent: 'Dot', startedAt: '2026-12-01T08:00:00.000Z' });
  assert.equal(s.view, v);
  assert.throws(() => showView(s, { layout: 'wall', cards: ['a'] }, 'Dot', now), /layout must be one of single, columns, normal, full, grid/);
  assert.throws(() => showView(s, { layout: 'single', cards: ['a', 'b'] }, 'Dot', now), /exactly 1 card/);
  assert.throws(() => showView(s, { layout: 'single' }, 'Dot', now), /exactly 1 card/);
  assert.throws(() => showView(s, { layout: 'columns', cards: ['a'] }, 'Dot', now), /2 to 4 cards/);
  assert.throws(() => showView(s, { layout: 'columns', cards: ['a', 'b', 'c', 'd', 'e'] }, 'Dot', now), /2 to 4 cards/);
  assert.throws(() => showView(s, { layout: 'normal', cards: ['a', 'b', 'c', 'd', 'e'] }, 'Dot', now), /up to 4 cards/);
  assert.throws(() => showView(s, { layout: 'columns', cards: ['a', 'zz'] }, 'Dot', now), /^Error: No card with id zz\. Put it first\.$/);
  assert.throws(() => showView(s, { layout: 'normal', keep: ['clock', 'tokens'] }, 'Dot', now), /keep can list only clock, greeting/);
  assert.throws(() => showView(s, { layout: 'normal', minutes: 721 }, 'Dot', now), /at most 12 hours/);
  assert.throws(() => showView(s, { layout: 'normal', until: '2026-12-01T20:00:01Z' }, 'Dot', now), /at most 12 hours/);
  assert.throws(() => showView(s, { layout: 'normal', until: '2026-12-01T07:59:00Z' }, 'Dot', now), /in the future/);
  assert.throws(() => showView(s, { layout: 'normal', until: 'later' }, 'Dot', now), /valid date-time/);
  assert.throws(() => showView(s, { layout: 'normal', minutes: -5 }, 'Dot', now), /minutes/);
  assert.equal(s.view.id, 'm', 'a refused view leaves the current one');
  const w = showView(s, { layout: 'normal', keep: ['clock', 'weather', 'clock'], minutes: 720 }, 'Dot', now);
  assert.deepEqual([w.cards, w.keep, w.until], [[], ['clock', 'weather'], '2026-12-01T20:00:00.000Z']);
  assert.equal(showView(s, { layout: 'columns', cards: ['a', 'b', 'a', 'c'] }, 'Dot', now).cards.length, 3, 'repeated ids count once');
  assert.ok(KEEPABLE.includes('agenda') && KEEPABLE.length === 16);
});
test('views: a new view replaces quietly, ending by time, by emptiness and by the person tells the agent', () => {
  const s = {}; ensure(s);
  for (const id of ['a', 'b']) putCard(s, { id }, 'Dot');
  const now = Date.parse('2026-12-01T08:00:00Z');
  showView(s, { id: 'one', layout: 'single', cards: ['a'] }, 'Dot', now);
  showView(s, { id: 'two', layout: 'columns', cards: ['a', 'b'], minutes: 30 }, 'Dot', now);
  assert.equal(s.events.length, 0, 'replacing says nothing');
  assert.equal(settleView(s, now + 29 * 60_000), false);
  assert.ok(settleView(s, now + 30 * 60_000));
  assert.equal(s.view, null);
  assert.deepEqual(takeEvents(s, { agent: 'dot' }).map(({ type, viewId, by, agent }) => ({ type, viewId, by, agent })), [{ type: 'view-ended', viewId: 'two', by: 'time', agent: 'Dot' }]);
  // All its cards gone: dismissed, removed or expired.
  showView(s, { id: 'three', layout: 'columns', cards: ['a', 'b'] }, 'Dot', now);
  removeCard(s, 'a');
  assert.equal(settleView(s, now), false, 'one card is enough to keep it');
  removeCard(s, 'b');
  assert.ok(settleView(s, now));
  assert.equal(takeEvents(s, { agent: 'Dot' })[0].by, 'empty');
  putCard(s, { id: 'c', expiresAt: new Date(Date.now() + 60_000).toISOString() }, 'Dot');
  showView(s, { id: 'four', layout: 'single', cards: ['c'] }, 'Dot');
  s.cards[0].expiresAt = new Date(Date.now() - 1).toISOString();
  pruneExpired(s);
  assert.ok(settleView(s));
  assert.equal(takeEvents(s, { agent: 'Dot' })[0].by, 'empty');
  // A normal view with no cards ends only by time.
  showView(s, { id: 'five', layout: 'normal' }, 'Dot', now);
  assert.equal(settleView(s, now), false);
  assert.ok(endView(s, 'person'));
  assert.equal(takeEvents(s, { agent: 'Dot' })[0].by, 'person');
  showView(s, { id: 'six', layout: 'normal' }, 'Dot', now);
  assert.ok(endView(s));
  assert.equal(endView(s, 'person'), false, 'nothing to end');
  assert.equal(takeEvents(s, { agent: 'Dot' }).length, 0, 'clearing it yourself says nothing');
});

test('cron: 7 is Sunday inside ranges and lists too', () => {
  const days = (expr) => [...parseCron(expr).dow].sort();
  assert.deepEqual(days('0 9 * * 1-7'), [0, 1, 2, 3, 4, 5, 6]);
  assert.deepEqual(days('0 9 * * 0-7'), [0, 1, 2, 3, 4, 5, 6]);
  assert.deepEqual(days('0 9 * * 5-7'), [0, 5, 6]);
  assert.deepEqual(days('0 9 * * 1,7'), [0, 1]);
  assert.equal(utc(nextCron('0 9 * * 1-7', new Date('2026-12-05T12:00:00Z'), 'UTC')), '2026-12-06T09:00:00.000Z', 'Sunday runs');
});
test('cron: malformed fields are refused', () => {
  for (const expr of ['-5 * * * *', '1,,2 * * * *', '5- * * * *', '1-2-3 * * * *', '*/ * * * *', '*/0 * * * *', '5-1 * * * *', 'a * * * *', '1.5 * * * *', '0 9 * * 8', ',5 * * * *']) {
    assert.throws(() => parseCron(expr), /Bad cron field/, expr);
  }
  assert.deepEqual([...parseCron('5/20 * * * *').min], [5, 25, 45], 'a start with a step runs to the end');
});
test('views: odd input gets a plain answer; id and title are capped', () => {
  const s = {}; ensure(s);
  putCard(s, { id: 'a' }, 'Dot');
  for (const layout of ['constructor', 'toString', '__proto__', 'hasOwnProperty']) {
    assert.throws(() => showView(s, { layout, cards: ['a'] }, 'Dot'), /^Error: layout must be one of single, columns, normal, full, grid$/, layout);
  }
  assert.throws(() => showView(s, { id: 'x'.repeat(61), layout: 'single', cards: ['a'] }, 'Dot'), /id can be up to 60 characters/);
  const v = showView(s, { id: 'x'.repeat(60), title: 't'.repeat(500), layout: 'single', cards: ['a'] }, 'Dot');
  assert.deepEqual([v.id.length, v.title.length], [60, 120]);
});
test('views: ending a view by id leaves a newer one alone', () => {
  const s = {}; ensure(s);
  putCard(s, { id: 'a' }, 'Dot');
  showView(s, { id: 'old', layout: 'single', cards: ['a'] }, 'Dot');
  showView(s, { id: 'new', layout: 'single', cards: ['a'] }, 'Dot');
  assert.equal(endView(s, 'person', 'old'), false);
  assert.equal(s.view.id, 'new');
  assert.equal(takeEvents(s, { agent: 'Dot' }).length, 0);
  assert.equal(endView(s, 'person', 'new', '2020-01-01T00:00:00.000Z'), false, 'an end for an earlier showing of the same id');
  assert.equal(s.view.id, 'new');
  assert.ok(endView(s, 'person', 'new', s.view.startedAt));
  assert.deepEqual(takeEvents(s, { agent: 'Dot' }).map((e) => [e.viewId, e.by]), [['new', 'person']]);
});
test('ids never start with a dash', () => {
  const s = {}; ensure(s);
  for (let i = 0; i < 300; i++) assert.match(addSchedule(s, { at: '2027-01-01T00:00:00Z', do: { type: 'message', text: 'x' } }, 'A').id, /^\w/);
});
test('events go to whoever put the card, whatever name it shows', () => {
  const s = {}; ensure(s);
  putCard(s, { id: 'b', title: 'Board', agent: 'Dot', owner: 'Someone else' }, 'Your agent');
  assert.deepEqual([s.cards[0].agent, s.cards[0].owner], ['Dot', 'Your agent'], 'shown as Dot, owned by the caller, never by a name in the card');
  putCard(s, { id: 'b', title: 'Board, updated' }, 'Your agent');
  assert.deepEqual([s.cards[0].agent, s.cards[0].owner], ['Dot', 'Your agent'], 'an update by the same caller keeps both');
  addEvent(s, { cardId: 'b', type: 'click', columnId: 'c', itemId: 'i' });
  addEvent(s, { cardId: 'b', type: 'dismiss' });
  assert.equal(takeEvents(s, { agent: 'Dot' }).length, 0, 'not to the display name');
  assert.deepEqual(takeEvents(s, { agent: 'your agent' }).map((e) => [e.type, e.agent]), [['click', 'Your agent'], ['dismiss', 'Your agent']]);
  // A card saved before owners were recorded still reaches the agent it names.
  s.cards.push({ id: 'old', agent: 'Claude', kind: 'text' });
  addEvent(s, { cardId: 'old', type: 'dismiss' });
  assert.equal(takeEvents(s, { agent: 'Claude' }).length, 1);
});
