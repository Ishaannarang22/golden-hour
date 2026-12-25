// Runs gtfsreader.js away from the page. One message in, one answer out, with progress while a timetable is read.
// The chosen stop's timetable is kept in IndexedDB ('gh-transit'), one at a time.
import { gtfsReader } from './gtfsreader.js';

const request = (r) => new Promise((resolve, reject) => { r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });
let db;
const table = async (mode) => {
  db ||= new Promise((resolve, reject) => {
    const r = indexedDB.open('gh-transit', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('timetable');
    r.onsuccess = () => { r.result.onversionchange = () => { r.result.close(); db = null; }; resolve(r.result); };
    r.onerror = () => reject(r.error);
  });
  return (await db).transaction('timetable', mode).objectStore('timetable');
};
const store = (agency) => ({
  async get(stop) { const kept = await request((await table('readonly')).get('stop')); return kept?.of === agency.url && kept.stop === stop ? kept : null; },
  async set(made) { await request((await table('readwrite')).put({ ...made, of: agency.url }, 'stop')); },
});

const readers = new Map();
function reader(agency) {
  const key = JSON.stringify(agency);
  if (!readers.has(key)) { readers.clear(); readers.set(key, gtfsReader(agency, store(agency))); }
  return readers.get(key);
}

addEventListener('message', async ({ data: { id, op, agency, args } }) => {
  try {
    postMessage({ id, result: await reader(agency)[op](...args, (progress) => postMessage({ id, progress })) });
  } catch (e) {
    postMessage({ id, error: { kind: e.kind || 'format', detail: e.detail || e.message } });
  }
});
