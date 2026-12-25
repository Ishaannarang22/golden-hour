// What a GTFS agency can answer, on top of feed.js: stop search, and departures at one stop from a timetable that is
// read once and kept. `store` ({ get, set }) keeps that one stop's timetable between visits; the feed is never kept.
import { openZip, readStops, pickable, shape, buildTimetable, liveUpdates, board, keyed } from './feed.js';
import { TransitError, matchStops, nearest, nextUp } from './times.js';

const DAY = 86_400_000;
const IDLE = 5 * 60_000;

export function gtfsReader(agency, store) {
  let zip = null;
  let stops = null;
  let table = null;      // { stop, tag, checked, table }
  let building = null;
  let refresh = null;
  let timer;

  // The open zip (its table of contents, or the whole file when the server only sends that) is let go when idle.
  function open() {
    clearTimeout(timer);
    timer = setTimeout(() => { zip = null; stops = null; }, IDLE);
    timer.unref?.();
    if (!zip) {
      const { url, headers } = keyed(agency, agency.url);
      const mine = openZip(url, headers);
      zip = mine;
      mine.catch(() => { if (zip === mine) zip = null; });
    }
    return zip;
  }
  function allStops() {
    if (!stops) {
      const mine = open().then(readStops);
      stops = mine;
      mine.catch(() => { if (stops === mine) stops = null; });
    }
    return stops;
  }
  const build = (id, onProgress) => {
    if (building?.id === id) { building.listeners.push(onProgress); return building.done; }
    const mine = { id, listeners: [onProgress] };
    building = mine;
    let shown = 0;
    mine.done = open().then(async (z) => {
      const made = { stop: id, tag: z.tag, checked: Date.now(), table: await buildTimetable(z, id, (p) => { if (p - shown >= 0.02) { shown = p; mine.listeners.forEach((f) => f?.(p)); } }) };
      await store?.set(made).catch(() => {});
      return made;
    }).finally(() => { if (building === mine) building = null; });
    return mine.done;
  };
  // The kept timetable, looked at again once a day: read afresh when the agency has published a new one or it is running out.
  async function timetable(id, onProgress) {
    if (table?.stop !== id) table = await store?.get(id).catch(() => null) || null;
    if (table?.stop !== id) table = await build(id, onProgress);
    const age = Date.now() - table.checked;
    if (age > 6 * DAY) table = await build(id, onProgress).catch((e) => { if (age > 7 * DAY) throw e; return table; });
    else if (age > DAY && !refresh) {
      refresh = build(id).then((t) => { if (table?.stop === id) table = t; }).catch(() => { table.checked += DAY / 24; }).finally(() => { refresh = null; });
    }
    return table.table;
  }

  return {
    search: async (query, n) => matchStops(pickable(await allStops()), query, n),
    near: async (lat, lon, n) => nearest(pickable(await allStops()), lat, lon, n),
    async stop(id) {
      if (table?.stop === id) return { stop: table.table.stop, other: null };
      const kept = await store?.get(id).catch(() => null);
      if (kept) return { stop: kept.table.stop, other: null };
      const hit = (await allStops()).find((s) => s.id === id);
      if (!hit) throw new TransitError('stop');
      return { stop: shape(hit), other: null };
    },
    async departures(id, onProgress) {
      const t = await timetable(id, onProgress);
      let update = null;
      let trouble = '';
      if (agency.realtime) update = await liveUpdates(agency, t).catch((e) => { trouble = e.kind || 'reach'; return null; });
      return { list: nextUp(board(t, update), Date.now(), 200), at: Date.now(), live: !!update, trouble };
    },
  };
}
