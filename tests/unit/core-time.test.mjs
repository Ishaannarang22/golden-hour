import test from 'node:test';
import assert from 'node:assert/strict';
import { uid } from '../../core/ids.mjs';
import { dayIn, localTimeZone, safeZone, zonedFields, zonedToUtc } from '../../core/time.mjs';

test('dayIn uses the zone, not the machine clock', () => {
  const t = Date.UTC(2026, 11, 2, 4, 30); // 11:30 pm Dec 1 in New York
  assert.equal(dayIn('America/New_York', t), '2026-12-01');
  assert.equal(dayIn('UTC', t), '2026-12-02');
});

test('zonedToUtc round-trips and handles both DST changes', () => {
  assert.equal(zonedToUtc({ y: 2026, mo: 12, d: 1, h: 9, mi: 0 }, 'America/New_York'), Date.UTC(2026, 11, 1, 14, 0));
  assert.equal(zonedToUtc({ y: 2026, mo: 7, d: 1, h: 9, mi: 0 }, 'America/New_York'), Date.UTC(2026, 6, 1, 13, 0));
  assert.equal(zonedFields(Date.UTC(2026, 6, 1, 13, 0), 'America/New_York').h, 9);
});

test('zonedFields reports month, weekday and ignores seconds', () => {
  const f = zonedFields(Date.UTC(2026, 11, 1, 14, 0, 59), 'America/New_York');
  assert.deepEqual(f, { y: 2026, mo: 12, d: 1, h: 9, mi: 0, dow: 2 });
});

test('safeZone falls back to UTC and uid is url-safe', () => {
  assert.equal(safeZone('Not/AZone'), 'UTC');
  assert.equal(safeZone(undefined), 'UTC');
  assert.equal(safeZone('Europe/London'), 'Europe/London');
  assert.match(uid(), /^[A-Za-z0-9_-]{8}$/);
  assert.notEqual(uid(), uid());
});

test('localTimeZone returns a zone Intl accepts', () => {
  assert.equal(safeZone(localTimeZone()), localTimeZone());
});

test('zonedToUtc: a spring-forward gap resolves to the later instant', () => {
  assert.equal(zonedToUtc({ y: 2026, mo: 3, d: 8, h: 2, mi: 30 }, 'America/New_York'), Date.UTC(2026, 2, 8, 7, 30));
});

test('zonedToUtc: a repeated fall-back time resolves to the first occurrence', () => {
  assert.equal(zonedToUtc({ y: 2026, mo: 11, d: 1, h: 1, mi: 30 }, 'America/New_York'), Date.UTC(2026, 10, 1, 5, 30));
});

test('zonedFields reports hour 0 at midnight, not 24', () => {
  assert.equal(zonedFields(Date.UTC(2026, 11, 1, 5, 0), 'America/New_York').h, 0);
});
