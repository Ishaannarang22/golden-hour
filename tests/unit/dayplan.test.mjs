// Runs in New York time, so the days the clocks change are known.
process.env.TZ = 'America/New_York';
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  HOUR, MIN, bars, busyUntil, countdown, dayDiff, dayStart, freeGaps, headline, hourRange, isLong, lanes, monthDays, onDay, plan, segment, span, weekOf, weekStart,
} from '../../extension/js/dayplan.js';

const at = (d, h = 0, m = 0) => new Date(2026, 2, d, h, m).getTime();   // March 2026; the clocks go forward on Sunday the 8th
const ev = (title, start, end, extra) => ({ id: title, title, start, end, allDay: false, free: false, ...extra });
const names = (list) => list.map((e) => (e.e || e).title);

test('days: 23 hours long when the clocks go forward, and counted by the calendar', () => {
  assert.equal(dayStart(at(8), 1) - dayStart(at(8)), 23 * HOUR);
  assert.equal(dayDiff(at(9, 1), at(7, 23)), 2);
  assert.equal(dayStart(at(10, 15)), at(10));
});

test('a day holds what touches it: across midnight, several days, no length', () => {
  const night = ev('night', at(4, 23), at(5, 2));
  const trip = ev('trip', at(3), at(6), { allDay: true });
  const flight = ev('flight', at(4, 9), at(5, 12));
  const ping = ev('ping', at(5), at(5));
  const until = ev('ends at midnight', at(4, 22), at(5));
  const { long, timed } = onDay([night, trip, flight, ping, until], at(5));
  assert.deepEqual([names(long), names(timed)], [['trip', 'flight'], ['night', 'ping']]);
  assert.ok(isLong(flight), 'over 24 hours goes across the top');
  assert.deepEqual(names(onDay([trip], at(6)).long), [], 'the end day is not included');
});

test('plan: past, now, next and later', () => {
  const list = [ev('a', at(5, 8), at(5, 9)), ev('b', at(5, 9), at(5, 11)), ev('c', at(5, 12), at(5, 13)), ev('d', at(5, 12), at(5, 12, 30)), ev('e', at(5, 15), at(5, 16))];
  const p = plan(list, at(5, 10));
  assert.deepEqual([p.past, p.now, p.next, p.later].map(names), [['a'], ['b'], ['c', 'd'], ['e']]);
  assert.deepEqual(plan([], at(5)), { past: [], now: [], next: [], later: [] });
  assert.deepEqual(names(plan(list, at(5, 9)).now), ['b'], 'back to back: the first is over the moment the second starts');
});

test('free gaps: overlaps merge, short breaks and free or all-day events do not count', () => {
  const list = [ev('a', at(5, 9), at(5, 11)), ev('b', at(5, 10), at(5, 10, 30)), ev('c', at(5, 11, 20), at(5, 12)), ev('d', at(5, 14), at(5, 15)),
    ev('hold', at(5, 12), at(5, 14), { free: true }), ev('day', at(5), at(6), { allDay: true })];
  assert.deepEqual(freeGaps(list, at(5, 8), at(5, 18)).map((g) => [new Date(g.from).getHours(), new Date(g.to).getHours()]), [[8, 9], [12, 14], [15, 18]]);
  assert.equal(busyUntil(list, at(5, 9, 30)), at(5, 12), 'a 20 minute break does not count as free');
  assert.equal(busyUntil(list, at(5, 13)), null);
  assert.deepEqual(freeGaps([], at(5, 8), at(5, 9)), [{ from: at(5, 8), to: at(5, 9) }]);
});

test('headline: about to start beats running, running beats later, never all-day', () => {
  const list = [ev('day', at(5), at(6), { allDay: true }), ev('long', at(5, 9), at(5, 17)), ev('short', at(5, 10), at(5, 10, 30)), ev('next', at(5, 11), at(5, 12))];
  assert.equal(headline(list, at(5, 10, 10)).title, 'short');
  assert.equal(headline(list, at(5, 10, 52)).title, 'next');
  assert.equal(headline(list, at(5, 8)).title, 'long');
  assert.equal(headline(list, at(5, 18)), null);
});

test('overlap layout: side by side, spreading into free columns, starting over after a break', () => {
  const day = at(5);
  const s = (t, a, b) => segment(ev(t, at(5, 0, a), at(5, 0, b)), day);
  const got = Object.fromEntries(lanes([s('a', 540, 660), s('b', 540, 600), s('c', 570, 630), s('d', 600, 660), s('e', 700, 730)]).map((x) => [x.e.title, [x.col, x.cols, x.span]]));
  assert.deepEqual(got, { a: [0, 3, 1], b: [1, 3, 1], c: [2, 3, 1], d: [1, 3, 1], e: [0, 1, 1] });
  const wide = lanes([s('a', 0, 60), s('b', 0, 60), s('c', 0, 60), s('d', 50, 120), s('x', 70, 110)]);
  assert.equal(wide.find((x) => x.e.title === 'x').span, 3, 'takes the empty columns next to it');
  const [p, q] = lanes([s('p', 540, 545), s('q', 550, 600)], 20);
  assert.deepEqual([p.col, q.col, p.cols], [0, 1, 2], 'drawn at least 20 minutes tall, so they would touch');
  // Dozens at once: no two that overlap ever share a column.
  const many = lanes(Array.from({ length: 60 }, (_, i) => s(`m${i}`, (i * 37) % 900, ((i * 37) % 900) + 15 + ((i * 13) % 120))));
  for (const a of many) for (const b of many) if (a !== b && a.from < b.end && b.from < a.end) assert.ok(a.col + a.span <= b.col || b.col + b.span <= a.col, `${a.e.title} and ${b.e.title}`);
});

test('segments: clipped at midnight, on the clock when the hour is missing', () => {
  const night = ev('night', at(4, 23), at(5, 2));
  assert.deepEqual((({ from, to, before, after }) => ({ from, to, before, after }))(segment(night, at(4))), { from: 1380, to: 1440, before: false, after: true });
  assert.deepEqual((({ from, to, before, after }) => ({ from, to, before, after }))(segment(night, at(5))), { from: 0, to: 120, before: true, after: false });
  assert.equal(segment(ev('m', at(8, 9), at(8, 10)), at(8)).from, 540, '9 AM sits at nine on a 23 hour day');
  assert.deepEqual(hourRange([segment(night, at(5))]), [0, 18]);
  assert.deepEqual(hourRange([], 23 * 60 + 30), [9, 24]);
});

test('all-day bars: span their days, clipped to the ones shown, in few rows', () => {
  const list = [ev('trip', at(3), at(6), { allDay: true }), ev('mon', at(6), at(7), { allDay: true }), ev('week', at(1), at(15), { allDay: true }), ev('clock', at(7), at(9), { allDay: true })];
  assert.deepEqual(bars(list, at(4), 5).map((b) => [b.e.title, b.col, b.span, b.row, b.before, b.after]),
    [['week', 0, 5, 0, true, true], ['trip', 0, 2, 1, true, false], ['mon', 2, 1, 1, false, false], ['clock', 3, 2, 1, false, false]]);
});

test('month: whole weeks from the local first day, which differs by place', () => {
  assert.deepEqual([weekStart('en-US'), weekStart('de-DE'), weekStart('ar-EG'), weekStart('not a locale')], [0, 1, 6, 0]);
  const sun = monthDays(at(15), 0);
  assert.deepEqual([sun.length, sun[0], sun.at(-1)], [35, at(1), new Date(2026, 3, 4).getTime()]);
  assert.equal(monthDays(at(15), 1).length, 42, 'six weeks from Monday');
  assert.equal(weekOf(at(1), 1), new Date(2026, 1, 23).getTime());
});

test('words: lengths and countdowns', () => {
  assert.deepEqual([span(45 * MIN), span(60 * MIN), span(135 * MIN)], ['45 min', '1h', '2h 15m']);
  assert.deepEqual([countdown(9 * MIN + 5000), countdown(10 * MIN), countdown(59 * MIN + 1), countdown(-5)], ['9:05', '10 min', '1h', '0:00']);
});
