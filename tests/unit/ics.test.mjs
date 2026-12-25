import test from 'node:test';
import assert from 'node:assert/strict';
import { parseICS, meetingService, safeUrl } from '../../extension/js/ics.js';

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

const iso = (e) => new Date(e.start).toISOString().slice(0, 16);
const LA = 'TZID=America/Los_Angeles';
const days = (from, n) => ({ fromMs: Date.parse(`${from}T00:00Z`), toMs: Date.parse(`${from}T00:00Z`) + n * 86_400_000 });

test('daylight saving: a repeating event keeps its wall-clock time, and an overnight one its length on the clock', () => {
  const daily = parseICS(ics(['UID:a', `DTSTART;${LA}:20260301T090000`, `DTEND;${LA}:20260301T100000`, 'RRULE:FREQ=DAILY']), days('2026-03-07', 2));
  assert.deepEqual(daily.map(iso), ['2026-03-07T17:00', '2026-03-08T16:00'], '9 AM before and after the clocks go forward');
  const [night] = parseICS(ics(['UID:n', `DTSTART;${LA}:20260301T230000`, `DTEND;${LA}:20260302T070000`, 'RRULE:FREQ=WEEKLY;BYDAY=SA']), days('2026-03-07', 3));
  assert.equal(night.end - night.start, 7 * 3_600_000, '11 PM to 7 AM is an hour shorter that night');
  const at = (tz, wall) => iso(parseICS(ics(['UID:x', `DTSTART;TZID=${tz}:${wall}`]), days(`${wall.slice(0, 4)}-${wall.slice(4, 6)}-${wall.slice(6, 8)}`, 2))[0]);
  assert.equal(at('America/Los_Angeles', '20260308T023000'), '2026-03-08T10:30', 'a skipped time moves on an hour');
  assert.equal(at('America/Los_Angeles', '20261101T013000'), '2026-11-01T08:30', 'a repeated time is the first one');
  assert.equal(at('Europe/Berlin', '20261025T023000'), '2026-10-25T00:30', 'also east of Greenwich');
});

test('zones the computer does not know use the rules in the file', () => {
  const file = (name) => `BEGIN:VCALENDAR
BEGIN:VTIMEZONE
TZID:${name}
BEGIN:STANDARD
DTSTART:16010101T020000
TZOFFSETFROM:-0700
TZOFFSETTO:-0800
RRULE:FREQ=YEARLY;INTERVAL=1;BYDAY=1SU;BYMONTH=11
END:STANDARD
BEGIN:DAYLIGHT
DTSTART:16010101T020000
TZOFFSETFROM:-0800
TZOFFSETTO:-0700
RRULE:FREQ=YEARLY;INTERVAL=1;BYDAY=2SU;BYMONTH=3
END:DAYLIGHT
END:VTIMEZONE
BEGIN:VEVENT
UID:a
SUMMARY:Sync
DTSTART;TZID="${name}":20260301T090000
DTEND;TZID="${name}":20260301T093000
RRULE:FREQ=MONTHLY
END:VEVENT
END:VCALENDAR`;
  for (const name of ['Pacific Standard Time', '(UTC-08:00) Pacific Time (US & Canada); custom']) {
    const out = parseICS(file(name), { fromMs: Date.UTC(2026, 1, 1), toMs: Date.UTC(2026, 11, 31) }).map(iso);
    assert.deepEqual([out[0], out[1], out.at(-1)], ['2026-03-01T17:00', '2026-04-01T16:00', '2026-12-01T17:00'], name);
  }
});

test('exceptions: moved into the window, cancelled, and invited to one meeting of a series', () => {
  const series = ['UID:s', 'SUMMARY:Series', 'DTSTART:20260101T100000Z', 'DTEND:20260101T110000Z', 'RRULE:FREQ=WEEKLY'];
  const out = parseICS(ics(series,
    ['UID:s', 'SUMMARY:Moved up', 'RECURRENCE-ID:20260409T100000Z', 'DTSTART:20260311T100000Z', 'DTEND:20260311T110000Z'],
    ['UID:s', 'STATUS:CANCELLED', 'RECURRENCE-ID:20260312T100000Z', 'DTSTART:20260312T100000Z'],
    ['UID:other', 'SUMMARY:Just this one', 'RECURRENCE-ID:20260313T100000Z', 'DTSTART:20260313T120000Z'],
  ), days('2026-03-10', 10));
  assert.deepEqual(out.map((e) => [iso(e), e.title]), [['2026-03-11T10:00', 'Moved up'], ['2026-03-13T12:00', 'Just this one'], ['2026-03-19T10:00', 'Series']]);
});

test('rules: weekdays by day, every other week from its week start, last weekday, chosen months, UNTIL, extra dates', () => {
  const run = (from, n, ...lines) => parseICS(ics(['UID:r', ...lines]), days(from, n)).map((e) => iso(e).slice(0, 10));
  assert.deepEqual(run('2026-03-06', 4, 'DTSTART:20260302T100000Z', 'RRULE:FREQ=DAILY;BYDAY=MO,TU,WE,TH,FR'), ['2026-03-06', '2026-03-09']);
  assert.deepEqual(run('1997-08-01', 40, 'DTSTART:19970805T090000Z', 'RRULE:FREQ=WEEKLY;INTERVAL=2;COUNT=4;BYDAY=TU,SU;WKST=MO'), ['1997-08-05', '1997-08-10', '1997-08-19', '1997-08-24']);
  assert.deepEqual(run('1997-08-01', 40, 'DTSTART:19970805T090000Z', 'RRULE:FREQ=WEEKLY;INTERVAL=2;COUNT=4;BYDAY=TU,SU;WKST=SU'), ['1997-08-05', '1997-08-17', '1997-08-19', '1997-08-31']);
  assert.deepEqual(run('2026-01-01', 90, 'DTSTART:20260130T100000Z', 'RRULE:FREQ=MONTHLY;BYDAY=MO,TU,WE,TH,FR;BYSETPOS=-1'), ['2026-01-30', '2026-02-27', '2026-03-31']);
  assert.deepEqual(run('2026-01-01', 365, 'DTSTART:20201126T100000Z', 'RRULE:FREQ=YEARLY;BYMONTH=11;BYDAY=4TH'), ['2026-11-26']);
  assert.deepEqual(run('2026-03-01', 30, 'DTSTART;VALUE=DATE:20260301', 'RRULE:FREQ=DAILY;UNTIL=20260303').length, 3);
  assert.deepEqual(run('2026-03-01', 30, 'DTSTART:20260301T100000Z', 'RDATE:20260305T100000Z,20260309T100000Z'), ['2026-03-01', '2026-03-05', '2026-03-09']);
  assert.deepEqual(run('2026-01-01', 90, 'DTSTART:20260131T100000Z', 'RRULE:FREQ=MONTHLY'), ['2026-01-31', '2026-03-31'], 'months without a 31st are skipped');
});

test('hostile or odd files end quickly and stay harmless', () => {
  const t = Date.now();
  parseICS(ics(['UID:z', 'DTSTART:20260301T100000Z', 'RRULE:FREQ=DAILY;INTERVAL=0'], ['UID:y', 'DTSTART:00010101T000000Z', 'RRULE:FREQ=DAILY'],
    ['UID:h', 'DTSTART:20260301T100000Z', 'RRULE:FREQ=SECONDLY'], ['UID:n', 'DTSTART:20260301T100000Z', 'RRULE:FREQ=YEARLY;BYMONTH=2;BYMONTHDAY=30']), days('2026-03-01', 3));
  parseICS(`BEGIN:VEVENT\n${'x'.repeat(2_000_000)}\nEND:VEVENT`);
  assert.ok(Date.now() - t < 2500, `took ${Date.now() - t} ms`);
  assert.deepEqual(parseICS('<html>Sign in</html>'), []);
  assert.equal(parseICS(ics(['UID:b', 'DTSTART:20260301T100000Z', 'DTEND:20260301T090000Z']), days('2026-03-01', 1))[0].end, Date.UTC(2026, 2, 1, 10), 'never ends before it starts');
});

test('all-day events carry dates and whole days, across a clock change too', () => {
  const out = parseICS(ics(['UID:t', 'SUMMARY:Trip', 'DTSTART;VALUE=DATE:20260307', 'DTEND;VALUE=DATE:20260310'], ['UID:d', 'SUMMARY:Day', 'DTSTART;VALUE=DATE:20260301', 'RRULE:FREQ=WEEKLY']), days('2026-03-07', 3));
  const by = Object.fromEntries(out.map((e) => [e.title, e]));
  assert.deepEqual([by.Trip.day, by.Trip.endDay, by.Day.day, by.Day.endDay], ['2026-03-07', '2026-03-10', '2026-03-08', '2026-03-09']);
  assert.equal(by.Day.end, new Date(2026, 2, 9).getTime());
});

test('details: an alarm does not replace the notes, HTML becomes words, free time is marked', () => {
  const [e] = parseICS(ics(['UID:q', 'SUMMARY:Review', 'DTSTART:20260301T100000Z', 'DTEND:20260301T110000Z', 'TRANSP:TRANSPARENT', 'URL:https://example.com/event',
    'DESCRIPTION:<p>Bring <b>notes</b> &amp\\; ideas</p>From Sam <sam@example.com><br>&lt\\;img src=x&gt\\; C:\\\\new', 'BEGIN:VALARM', 'DESCRIPTION:Reminder', 'DURATION:PT5M', 'END:VALARM']), days('2026-03-01', 1));
  assert.equal(e.notes, 'Bring notes & ideas\nFrom Sam <sam@example.com>\n<img src=x> C:\\new');
  assert.deepEqual([e.end - e.start, e.free, e.link, e.url], [3_600_000, true, '', 'https://example.com/event']);
});

test('meeting links: found in any field, only from real services, only http and https', () => {
  const link = (...lines) => parseICS(ics(['UID:l', 'DTSTART:20260301T100000Z', ...lines]), days('2026-03-01', 1))[0].link;
  assert.equal(link('DESCRIPTION:Join: <a href="https://us02web.zoom.us/j/99?pwd=a&amp\\;x=1">here</a>'), 'https://us02web.zoom.us/j/99?pwd=a&x=1');
  assert.equal(link('DESCRIPTION:Dial in https://zoom.us/u/abc or (https://zoom.us/j/5).'), 'https://zoom.us/j/5');
  assert.equal(link('LOCATION:Microsoft Teams', 'X-MICROSOFT-SKYPETEAMSMEETINGURL:https://teams.microsoft.com/l/meetup-join/19%3a'), 'https://teams.microsoft.com/l/meetup-join/19%3a');
  assert.equal(link('DESCRIPTION:https://nam02.safelinks.protection.outlook.com/?url=https%3A%2F%2Fmeet.google.com%2Fabc&data=1'), 'https://meet.google.com/abc');
  assert.equal(link('DESCRIPTION:https://evil.example/?x=zoom.us/j/1 https://zoom.us.evil.example/j/1'), '');
  assert.deepEqual([meetingService('https://meet.google.com/abc'), meetingService('javascript:alert(1)//meet.google.com/a')], ['Google Meet', '']);
  assert.deepEqual([safeUrl('javascript:alert(1)'), safeUrl('data:text/html,x'), safeUrl('https://a.example/x')], ['', '', 'https://a.example/x']);
});
