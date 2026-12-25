// Any agency with a public GTFS timetable, with live times when it has a GTFS-Realtime address too.
// The reading (feed.js) happens in a worker, so a big timetable never slows the page.
import { TransitError } from './times.js';
import { gtfsReader } from './gtfsreader.js';

let worker = null;
let lastId = 0;
const waiting = new Map();

function ask(op, agency, args, onProgress) {
  if (!worker) {
    worker = new Worker(new URL('./gtfsworker.js', import.meta.url), { type: 'module' });
    worker.addEventListener('message', ({ data: m }) => {
      const w = waiting.get(m.id);
      if (!w) return;
      if ('progress' in m) { w.onProgress?.(m.progress); return; }
      waiting.delete(m.id);
      if (m.error) w.reject(new TransitError(m.error.kind, m.error.detail)); else w.resolve(m.result);
    });
    worker.addEventListener('error', () => {   // it couldn't start or ran out of memory: a fresh one next time
      waiting.forEach((w) => w.reject(new TransitError('big')));
      waiting.clear();
      worker = null;
    });
  }
  return new Promise((resolve, reject) => {
    waiting.set(++lastId, { resolve, reject, onProgress });
    worker.postMessage({ id: lastId, op, agency, args });
  });
}

export function gtfs(agency) {
  if (typeof Worker === 'undefined') return { every: 30_000, link: '', ...gtfsReader(agency) };   // in Node, for the tests
  return {
    every: 30_000,
    link: '',
    search: (query, n, onProgress) => ask('search', agency, [query, n], onProgress),
    near: (lat, lon, n, onProgress) => ask('near', agency, [lat, lon, n], onProgress),
    stop: (id, onProgress) => ask('stop', agency, [id], onProgress),
    departures: (id, onProgress) => ask('departures', agency, [id], onProgress),
  };
}
