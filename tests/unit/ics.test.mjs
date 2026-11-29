import test from 'node:test';
import assert from 'node:assert/strict';
import { parseICS } from '../../extension/js/ics.js';

const ics = (...events) => ['BEGIN:VCALENDAR', ...events.flatMap((e) => ['BEGIN:VEVENT', ...e, 'END:VEVENT']), 'END:VCALENDAR'].join('\r\n');
const window7 = { fromMs: Date.UTC(2026, 10, 29), toMs: Date.UTC(2026, 10, 29) + 7 * 86_400_000 };

test('time zones: 9am Los Angeles is 17:00 UTC in winter', () => {
  const [e] = parseICS(ics(['UID:a', 'SUMMARY:Standup', 'DTSTART;TZID=America/Los_Angeles:20261130T090000', 'DTEND;TZID=America/Los_Angeles:20261130T091500']), window7);
  assert.equal(new Date(e.start).toISOString(), '2026-11-30T17:00:00.000Z');
  assert.equal(e.end - e.start, 15 * 60_000);
});

test('weekly recurrence with an exclusion and a moved instance', () => {
  const out = parseICS(ics(
    ['UID:a', 'SUMMARY:Standup', 'DTSTART;TZID=America/Los_Angeles:20261123T090000', 'DTEND;TZID=America/Los_Angeles:20261123T091500',
      'RRULE:FREQ=WEEKLY;BYDAY=MO,WE,FR', 'EXDATE;TZID=America/Los_Angeles:20261202T090000'],
    ['UID:a', 'RECURRENCE-ID;TZID=America/Los_Angeles:20261204T090000', 'SUMMARY:Standup (moved)',
      'DTSTART;TZID=America/Los_Angeles:20261204T110000', 'DTEND;TZID=America/Los_Angeles:20261204T111500'],
  ), window7);
  assert.deepEqual(out.map((e) => [new Date(e.start).toISOString().slice(0, 16), e.title]), [
    ['2026-11-30T17:00', 'Standup'],
    ['2026-12-04T19:00', 'Standup (moved)'],
  ]);
});

test('all-day, duration, cancelled, folded lines, escapes and meeting links', () => {
  const out = parseICS(ics(
    ['UID:b', 'SUMMARY:Holiday', 'DTSTART;VALUE=DATE:20261130', 'DTEND;VALUE=DATE:20261201'],
    ['UID:c', 'SUMMARY:Dentist\\, then lunch', 'DTSTART:20261201T193000Z', 'DURATION:PT45M', 'LOCATION:https://zoom.us/j/1', '23'],
    ['UID:d', 'SUMMARY:Gone', 'DTSTART:20261201T100000Z', 'STATUS:CANCELLED'],
    ['UID:e', 'SUMMARY:Long title that', ' continues here', 'DTSTART:20261202T100000Z'],
  ), window7);
  const by = Object.fromEntries(out.map((e) => [e.title, e]));
  assert.equal(by.Holiday.allDay, true);
  assert.equal(by['Dentist, then lunch'].end - by['Dentist, then lunch'].start, 45 * 60_000);
  assert.ok(by['Dentist, then lunch'].link.startsWith('https://zoom.us/j/1'));
  assert.equal(by.Gone, undefined);
  assert.ok(by['Long title thatcontinues here']);
});

test('monthly by month-day and by nth weekday, with COUNT', () => {
  const out = parseICS(ics(
    ['UID:r', 'SUMMARY:Rent', 'DTSTART;VALUE=DATE:20260101', 'RRULE:FREQ=MONTHLY;BYMONTHDAY=1'],
    ['UID:m', 'SUMMARY:Review', 'DTSTART:20261001T160000Z', 'RRULE:FREQ=MONTHLY;BYDAY=1TU;COUNT=2'],
  ), { fromMs: Date.UTC(2026, 9, 1), toMs: Date.UTC(2027, 0, 31) });
  assert.equal(out.filter((e) => e.title === 'Rent').length, 4);
  assert.deepEqual(out.filter((e) => e.title === 'Review').map((e) => new Date(e.start).toISOString().slice(0, 10)), ['2026-10-06', '2026-11-03']);
});
