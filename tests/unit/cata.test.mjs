import test from 'node:test';
import assert from 'node:assert/strict';
import { msOf, upcoming, countdown, oppositeStop, splitStopName, routeIndex, routeIdsIn, matchStops } from '../../extension/js/cata.js';

const now = Date.UTC(2026, 11, 2, 0, 30);
const dt = (ms) => `/Date(${ms}-0500)/`;
const dep = (mins, trip, late = 0, extra = {}) => ({ ETA: dt(now + (mins + late) * 60_000), STA: dt(now + mins * 60_000), IsCompleted: false, Trip: { TripId: trip, InternetServiceDesc: `Trip ${trip}` }, ...extra });
const reply = [{ StopId: 511, RouteDirections: [
  { RouteId: 43, Departures: [dep(-5, 1), dep(4, 2, 3), dep(30, 3), dep(60, 4)] },
  { RouteId: 25, Departures: [dep(10, 5), dep(2, 6, 0, { IsCompleted: true })] },
  { RouteId: 44, IsDone: true, Departures: [] },
] }];
const routes = routeIndex([{ RouteId: 43, RouteAbbreviation: 'V', LongName: 'Vairo', Color: 'FF6600', TextColor: 'FFFFFF' }]);

test('dates: InfoPoint /Date(ms-offset)/ is epoch ms', () => {
  assert.equal(msOf('/Date(1796171731000-0500)/'), 1796171731000);
  assert.equal(msOf(null), null);
});

test('next three: soonest first by live estimate, skipping departed and completed', () => {
  const list = upcoming(reply, { now, routes, vehicles: [{ Name: '59', TripId: 2 }] });
  assert.deepEqual(list.map((d) => d.headsign), ['Trip 2', 'Trip 5', 'Trip 3']);
  assert.equal(list[0].route, 'V');
  assert.equal(list[0].color, '#FF6600');
  assert.equal(list[0].live, true);
  assert.equal(list[0].lateMin, 3);
  assert.equal(list[0].bus, '59');
  assert.equal(list[1].route, '25', 'unknown route falls back to its id');
  assert.equal(list[1].live, false);
  assert.deepEqual(routeIdsIn(reply), [43, 25, 44]);
});

test('countdown: Now, m:ss under ten minutes, minutes under an hour, then hours', () => {
  assert.equal(countdown(now + 20_000, now), 'Now');
  assert.equal(countdown(now + 272_000, now), '4:32');
  assert.equal(countdown(now + 23 * 60_000, now), '23 min');
  assert.equal(countdown(now + 65 * 60_000, now), '1h 05m');
});

test('stops: the other side of the street and the name without its direction', () => {
  const stops = [{ StopId: 511, Name: 'Vairo Blvd at The Pointe Inbound' }, { StopId: 512, Name: 'Vairo Blvd at The Pointe Outbound' }, { StopId: 9, Name: 'Pattee Transit Center' }];
  assert.equal(oppositeStop(stops, 511).StopId, 512);
  assert.equal(oppositeStop(stops, 512).StopId, 511);
  assert.equal(oppositeStop(stops, 9), null);
  assert.deepEqual(splitStopName('Vairo Blvd at The Pointe Inbound'), { place: 'Vairo Blvd at The Pointe', direction: 'Inbound' });
  assert.deepEqual(splitStopName('Pattee Transit Center'), { place: 'Pattee Transit Center', direction: '' });
});

test('stop search: every word, any order, ignoring case and periods; prefix matches first', () => {
  const stops = [{ Name: 'S Atherton near S Allen Street' }, { Name: 'E. College Ave at S. Allen Street' }, { Name: 'Allen St at Calder Way' }, { Name: 'Pattee Transit Center Eastbound' }];
  assert.deepEqual(matchStops(stops, 'college allen').map((s) => s.Name), ['E. College Ave at S. Allen Street']);
  assert.deepEqual(matchStops(stops, 'e college').map((s) => s.Name), ['E. College Ave at S. Allen Street']);
  assert.equal(matchStops(stops, 'allen')[0].Name, 'Allen St at Calder Way');
  assert.deepEqual(matchStops(stops, '  '), []);
  assert.equal(matchStops(stops, 'allen', 2).length, 2);
});
