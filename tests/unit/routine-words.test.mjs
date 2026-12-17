import test from 'node:test';
import assert from 'node:assert/strict';
import { cronWords, clockWords, sinceWords } from '../../extension/js/routine.js';

const words = (cases, opts) => { for (const [when, said] of cases) assert.equal(cronWords(when, opts), said, when); };

test('routine words: everyday times read plainly', () => {
  words([
    ['30 7 * * 1-5', 'Weekdays at 7:30 AM'],
    ['0 9 * * *', 'Every day at 9:00 AM'],
    ['0 18 * * 0', 'Sundays at 6:00 PM'],
    ['0 18 * * 7', 'Sundays at 6:00 PM'],
    ['0 0 * * *', 'Every day at 12:00 AM'],
    ['0 12 * * 6,0', 'Weekends at 12:00 PM'],
    ['  15   8 * *   2  ', 'Tuesdays at 8:15 AM'],
  ]);
});

test('routine words: 24-hour clock', () => {
  words([['30 7 * * 1-5', 'Weekdays at 07:30'], ['5 18 * * *', 'Every day at 18:05'], ['0 9-17 * * 1-5', 'Weekdays, every hour from 09:00 to 17:00']], { clock24: true });
  assert.equal(clockWords(0, 5), '12:05 AM');
  assert.equal(clockWords(0, 5, true), '00:05');
});

test('routine words: lists of days and times', () => {
  words([
    ['0 8 * * 1,3,5', 'Mondays, Wednesdays and Fridays at 8:00 AM'],
    ['0 8 * * 0,1', 'Mondays and Sundays at 8:00 AM'],
    ['0 8 * * 0-4', 'Sunday to Thursday at 8:00 AM'],
    ['0 8 * * 5-7', 'Friday to Sunday at 8:00 AM'],
    ['0 9,13,17 * * *', 'Every day at 9:00 AM, 1:00 PM and 5:00 PM'],
    ['0,30 9 * * 1-5', 'Weekdays at 9:00 AM and 9:30 AM'],
  ]);
});

test('routine words: steps and hourly runs', () => {
  words([
    ['0 * * * *', 'Every hour'],
    ['15 * * * *', 'Every hour at :15'],
    ['*/15 * * * *', 'Every 15 minutes'],
    ['*/15 9-17 * * 1-5', 'Weekdays, every 15 minutes from 9:00 AM to 5:45 PM'],
    ['0 9-17 * * 1-5', 'Weekdays, every hour from 9:00 AM to 5:00 PM'],
    ['0 9-17/2 * * *', 'Every 2 hours from 9:00 AM to 5:00 PM'],
    ['0 */4 * * *', 'Every 4 hours'],
    ['* * * * *', 'Every minute'],
  ]);
});

test('routine words: days of the month and months', () => {
  words([
    ['0 9 1 * *', 'On the 1st of every month at 9:00 AM'],
    ['0 9 1,15,22 * *', 'On the 1st, 15th and 22nd of every month at 9:00 AM'],
    ['0 9 25 12 *', 'On December 25 at 9:00 AM'],
    ['0 9 1 1,7 *', 'On the 1st of January and July at 9:00 AM'],
    ['0 9 * 12 *', 'Every day in December at 9:00 AM'],
    ['30 7 * 6-8 1-5', 'Weekdays in June, July and August at 7:30 AM'],
  ]);
});

test('routine words: anything else comes back as the expression, truthfully', () => {
  words([
    ['0 9 1 * 1', 'On a custom schedule (0 9 1 * 1)'],     // either the 1st or Mondays
    ['0,7,20 9-11 * * *', 'On a custom schedule (0,7,20 9-11 * * *)'],
    ['61 9 * * *', 'On a custom schedule (61 9 * * *)'],
    ['0 9 * *', 'On a custom schedule (0 9 * *)'],
    ['every morning', 'On a custom schedule (every morning)'],
  ]);
  assert.equal(cronWords(undefined), 'On a custom schedule ()');
});

test('routine words: when a check-in happened', () => {
  const now = new Date(2026, 11, 16, 15, 0).getTime();
  const at = (...a) => new Date(...a).getTime();
  assert.equal(sinceWords(at(2026, 11, 16, 9, 10), { now }), '9:10 AM');
  assert.equal(sinceWords(at(2026, 11, 16, 9, 10), { now, clock24: true }), '09:10');
  assert.equal(sinceWords(at(2026, 11, 15, 23, 59), { now }), 'yesterday at 11:59 PM');
  assert.equal(sinceWords(at(2026, 11, 12, 21, 5), { now, clock24: true }), 'Saturday at 21:05');
  assert.equal(sinceWords(at(2026, 11, 3, 9, 0), { now }), 'Dec 3');
});
