// Reads an agency's GTFS timetable straight from its zip, for one stop, without keeping the feed.
// When the server can send parts of a file (most can), only the few lists we need are downloaded, one at a time;
// otherwise the zip is fetched once, up to a cap. Lists are read as a stream, row by row, so even a big city's
// timetable never sits in memory. Runs in a worker (gtfsworker.js) in the page; the bridge can call it too.
import { readTripUpdates } from './protobuf.js';
import { TransitError, get, departure, splitStopName, hex } from './times.js';

const MAX_ZIP = 80e6;          // most we download when the server only sends the whole zip
const MAX_LIST = 60e6;         // most we download of one list inside it
const TAIL = 65_557;           // the zip's table of contents ends within this many bytes of the end
const DAY = 86_400;

// ---------- the zip ----------
// Opens a zip: { files: Map(name -> entry), tag, read(name, onProgress) -> stream of its bytes, unpacked }.
export async function openZip(url, headers = {}) {
  const r = await get(url, { headers: { ...headers, Range: `bytes=-${TAIL}` }, timeout: 120_000 }).catch((e) => {
    if (e.detail === 'HTTP 416') return get(url, { headers, timeout: 120_000 });   // a zip smaller than that
    throw e;
  });
  const tag = r.headers.get('etag') || r.headers.get('last-modified') || '';
  const total = Number(/\/(\d+)$/.exec(r.headers.get('content-range') || '')?.[1]);
  let part;    // (from, to) -> bytes as a stream
  let tail;
  let size;
  if (r.status === 206 && total) {
    size = total;
    tail = new Uint8Array(await r.arrayBuffer());
    part = async (from, to) => {
      const p = await get(url, { headers: { ...headers, Range: `bytes=${from}-${to - 1}` }, timeout: 120_000 });
      if (p.status !== 206) { p.body?.cancel(); throw new TransitError('reach', 'no ranges'); }
      return p.body;
    };
  } else {
    if (r.status === 206 || Number(r.headers.get('content-length')) > MAX_ZIP) {
      r.body?.cancel();
      if (r.status !== 206) throw new TransitError('big');
      return openWhole(await get(url, { headers, timeout: 120_000 }), tag);
    }
    return openWhole(r, tag);
  }
  return contents(tail, size, part, tag);
}
async function openWhole(r, tag) {
  if (Number(r.headers.get('content-length')) > MAX_ZIP) { r.body?.cancel(); throw new TransitError('big'); }
  let got = 0;
  const capped = r.body.pipeThrough(new TransformStream({
    transform(chunk, out) { got += chunk.length; if (got > MAX_ZIP) out.error(new TransitError('big')); else out.enqueue(chunk); },
  }));
  const blob = await new Response(capped).blob().catch((e) => { throw got > MAX_ZIP ? new TransitError('big') : new TransitError('reach', e.message); });
  const tail = new Uint8Array(await blob.slice(-TAIL).arrayBuffer());
  return contents(tail, blob.size, async (from, to) => blob.slice(from, to).stream(), tag);
}

async function contents(tail, size, part, tag) {
  const view = new DataView(tail.buffer, tail.byteOffset, tail.byteLength);
  let end = tail.length - 22;
  while (end >= 0 && view.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) throw new TransitError('format', 'not a zip');
  const length = view.getUint32(end + 12, true);
  const offset = view.getUint32(end + 16, true);
  if (offset === 0xffffffff || offset + length > size) throw new TransitError('format', 'zip64');
  const tailAt = size - tail.length;
  const dir = offset >= tailAt ? tail.subarray(offset - tailAt, offset - tailAt + length)
    : new Uint8Array(await new Response(await part(offset, offset + length)).arrayBuffer());
  const d = new DataView(dir.buffer, dir.byteOffset, dir.byteLength);
  const files = new Map();
  for (let i = 0; i + 46 <= dir.length && d.getUint32(i, true) === 0x02014b50;) {
    const nameLen = d.getUint16(i + 28, true);
    const name = new TextDecoder().decode(dir.subarray(i + 46, i + 46 + nameLen)).split('/').pop().toLowerCase();
    if (!files.has(name)) files.set(name, { method: d.getUint16(i + 10, true), packed: d.getUint32(i + 20, true), at: d.getUint32(i + 42, true), nameLen });
    i += 46 + nameLen + d.getUint16(i + 30, true) + d.getUint16(i + 32, true);
  }
  if (!files.has('stop_times.txt') || !files.has('stops.txt')) throw new TransitError('format', 'not a timetable');
  return {
    files,
    tag,
    async read(name, onProgress) {
      const f = files.get(name);
      if (!f) return null;
      if (f.packed > MAX_LIST) throw new TransitError('big');
      // The file's own header (30 bytes, its name, and an extra part whose length only it knows) comes first.
      const from = await part(f.at, Math.min(size, f.at + 30 + f.nameLen + 65_535 + f.packed));
      const bytes = from.pipeThrough(unwrap(f.packed, onProgress));
      if (f.method === 0) return bytes;
      if (f.method !== 8) throw new TransitError('format', `zip method ${f.method}`);
      return bytes.pipeThrough(new DecompressionStream('deflate-raw'));
    },
  };
}
// Drops a zip entry's header and passes on exactly its packed bytes.
function unwrap(packed, onProgress) {
  let head = new Uint8Array(0);
  let skip = -1;
  let left = packed;
  return new TransformStream({
    transform(chunk, out) {
      if (skip < 0) {
        const joined = new Uint8Array(head.length + chunk.length);
        joined.set(head);
        joined.set(chunk, head.length);
        if (joined.length < 30) { head = joined; return; }
        const v = new DataView(joined.buffer);
        if (v.getUint32(0, true) !== 0x04034b50) throw new TransitError('format', 'zip entry');
        skip = 30 + v.getUint16(26, true) + v.getUint16(28, true);
        chunk = joined;
      }
      if (skip) { const n = Math.min(skip, chunk.length); skip -= n; chunk = chunk.subarray(n); }
      if (!chunk.length || !left) return;
      const take = chunk.length > left ? chunk.subarray(0, left) : chunk;
      left -= take.length;
      out.enqueue(take);
      onProgress?.((packed - left) / packed);
      if (!left) out.terminate();
    },
  });
}

// ---------- the lists (CSV) ----------
export function splitRow(line) {
  if (!line.includes('"')) return line.split(',');
  const out = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === '"') { if (quoted && line[i + 1] === '"') { field += '"'; i++; } else quoted = !quoted; }
    else if (c === ',' && !quoted) { out.push(field); field = ''; }
    else field += c;
  }
  out.push(field);
  return out;
}
const closed = (s) => { let n = 0; for (let i = s.indexOf('"'); i >= 0; i = s.indexOf('"', i + 1)) n++; return n % 2 === 0; };

// Calls onRow(values, line) for each row, values in the order of `columns` ('' when the feed has no such column).
export async function readRows(stream, columns, onRow) {
  if (!stream) return;
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let pick = null;
  let rest = '';
  const row = (line) => {
    if (line.endsWith('\r')) line = line.slice(0, -1);
    if (!line) return;
    const cells = splitRow(line);
    if (!pick) { const names = cells.map((c) => c.replace(/^\ufeff/, '').trim()); pick = columns.map((c) => names.indexOf(c)); return; }
    onRow(pick.map((i) => (i < 0 ? '' : (cells[i] ?? '').trim())));
  };
  for (;;) {
    const { done, value } = await reader.read().catch((e) => { throw e instanceof TransitError ? e : new TransitError('reach', e.message); });
    const text = rest + (done ? decoder.decode() : decoder.decode(value, { stream: true }));
    let from = 0;
    for (let i = text.indexOf('\n'); i >= 0; i = text.indexOf('\n', i + 1)) {
      const line = text.slice(from, i);
      if (line.includes('"') && !closed(line)) continue;   // a line break inside quotes
      row(line);
      from = i + 1;
    }
    rest = text.slice(from);
    if (done) break;
  }
  if (rest) row(rest);
}

// "25:10:00" -> seconds after the service day began; null when blank (a stop the agency gives no time for).
export const seconds = (s) => { const m = /^(\d+):(\d\d)(?::(\d\d))?$/.exec(s); return m ? m[1] * 3600 + m[2] * 60 + Number(m[3] || 0) : null; };

// Every stop someone can pick: a station stands for its platforms.
export async function readStops(zip) {
  const all = [];
  await readRows(await zip.read('stops.txt'), ['stop_id', 'stop_name', 'stop_lat', 'stop_lon', 'location_type', 'parent_station', 'platform_code', 'stop_code'],
    ([id, name, lat, lon, kind, parent, platform, code]) => { if (id && (kind === '' || kind === '0' || kind === '1')) all.push({ id, name, lat: parseFloat(lat), lon: parseFloat(lon), parent, platform, code }); });
  return all;
}
const known = (all) => new Set(all.map((s) => s.id));
export function pickable(all) {
  const ids = known(all);
  return all.filter((s) => !s.parent || !ids.has(s.parent)).map(shape);
}
export function shape({ id, name, lat, lon, platform, code }) {
  const split = splitStopName(name || id);
  return { id, name: split.name, lat, lon, direction: split.direction || (platform ? `Platform ${platform}` : ''), ...(code && { code }) };
}

// ---------- one stop's timetable ----------
// { stop, ids, zone, trips: [[tripId, route, service, headsign, seconds, sequence]], routes: {id: {abbr, name, color, text}},
//   services: {id: [dates it runs]}, every: {tripId: [[from, to, headway, offset]]} }
// Only trips that run in the next AHEAD days are kept, so a busy station stays small; gtfsworker.js reads it again before then.
export const AHEAD = 8;
export async function buildTimetable(zip, stopId, onProgress, now = Date.now()) {
  const all = await readStops(zip);
  const me = all.find((s) => s.id === stopId);
  if (!me) throw new TransitError('stop');
  const ids = new Set([stopId, ...all.filter((s) => s.parent === stopId).map((s) => s.id)]);

  let zone = '';
  await readRows(await zip.read('agency.txt'), ['agency_timezone'], ([z]) => { zone ||= z; });
  zone = realZone(zone);

  // stop_times is the long one. Keep this stop's rows; the last stop of a trip isn't a departure.
  const found = new Map();
  let trip = '';
  let first = null;
  let pending = [];
  const settle = () => { if (pending.at(-1)?.last) pending.pop(); if (pending.length) found.set(trip, (found.get(trip) || []).concat(pending)); pending = []; };
  await readRows(await zip.read('stop_times.txt', onProgress), ['trip_id', 'stop_id', 'departure_time', 'arrival_time', 'stop_sequence', 'pickup_type'],
    ([id, stop, leaves, arrives, seq, pickup]) => {
      if (id !== trip) { settle(); trip = id; first = null; }
      first ??= seconds(leaves || arrives);
      if (pending.length) pending.at(-1).last = false;
      if (!ids.has(stop) || pickup === '1') return;
      const at = seconds(leaves || arrives);
      if (at != null) pending.push({ at, seq: Number(seq), first, last: true });
    });
  settle();

  const days = Array.from({ length: AHEAD + 2 }, (_, i) => serviceDay(zone, now, i - 1));   // yesterday's late trips count too
  const dates = new Set(days.map((d) => d.date));
  const runs = new Map();   // service -> the dates it runs, among those
  await readRows(await zip.read('calendar.txt'), ['service_id', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday', 'start_date', 'end_date'], ([id, ...v]) => {
    runs.set(id, new Set(days.filter((d) => v[d.weekday] === '1' && v[7] <= d.date && d.date <= v[8]).map((d) => d.date)));
  });
  await readRows(await zip.read('calendar_dates.txt'), ['service_id', 'date', 'exception_type'], ([id, date, kind]) => {
    if (!dates.has(date)) return;
    if (!runs.has(id)) runs.set(id, new Set());
    runs.get(id)[kind === '1' ? 'add' : 'delete'](date);
  });

  const trips = [];
  const routes = {};
  const services = {};
  await readRows(await zip.read('trips.txt'), ['trip_id', 'route_id', 'service_id', 'trip_headsign'], ([id, route, service, headsign]) => {
    if (!found.has(id)) return;
    routes[route] = null;   // named even when it doesn't run this week, for extra trips
    if (!runs.get(service)?.size) return;
    services[service] = [...runs.get(service)];
    for (const t of found.get(id)) trips.push([id, route, service, headsign, t.at, t.seq]);
  });
  const every = {};
  await readRows(await zip.read('frequencies.txt'), ['trip_id', 'start_time', 'end_time', 'headway_secs'], ([id, from, to, gap]) => {
    if (found.has(id) && Number(gap) >= 30) (every[id] ||= []).push([seconds(from), seconds(to), Number(gap), found.get(id)[0].first ?? 0]);
  });
  await readRows(await zip.read('routes.txt'), ['route_id', 'route_short_name', 'route_long_name', 'route_color', 'route_text_color'], ([id, short, long, color, text]) => {
    if (id in routes) routes[id] = { abbr: short || long, name: short ? long : '', color: hex(color), text: hex(text) };
  });
  return { stop: shape(me), ids: [...ids], zone, trips, routes, services, every };
}
function realZone(zone) {
  try { new Intl.DateTimeFormat('en', { timeZone: zone }); return zone || 'UTC'; } catch { return 'UTC'; }
}

// ---------- from the timetable to departures ----------
const pad = (n) => String(n).padStart(2, '0');
function wall(zone, at) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' }).formatToParts(at).map((x) => [x.type, Number(x.value)]));
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
}
// A service day n days from today, in the agency's zone: its date, weekday (Monday 0) and start. GTFS counts from noon
// minus 12 hours, so times stay right on the days the clocks change.
export function serviceDay(zone, now, n) {
  const d = new Date(wall(zone, now) + n * DAY * 1000);
  const noon = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 12);
  const start = noon - (wall(zone, noon) - noon) - DAY * 500;
  return { date: `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}`, weekday: (d.getUTCDay() + 6) % 7, start };
}
// Every departure from a stop between two hours ago (a late bus may still be coming) and a day from now.
export function scheduled(table, now = Date.now()) {
  const out = [];
  for (const n of [-1, 0, 1]) {
    const day = serviceDay(table.zone, now, n);
    for (const [id, route, service, headsign, secs, seq] of table.trips) {
      if (!table.services[service]?.includes(day.date)) continue;
      const add = (s, run) => {
        const at = day.start + s * 1000;
        if (at < now - 7_200_000 || at > now + DAY * 1000) return;
        out.push({ key: `${id}:${day.date}:${seq}${run ?? ''}`, trip: id, date: day.date, seq, at, route, headsign, start: run ?? null });
      };
      const loops = table.every[id];
      if (!loops) add(secs);
      else for (const [from, to, gap, offset] of loops) for (let t = from; t < to; t += gap) add(t + secs - offset, t);
    }
  }
  return out;
}

// The timetable with live updates laid over it. update: what readTripUpdates returned, or null without live times.
export function board(table, update, now = Date.now()) {
  const byTrip = new Map();
  for (const t of update?.trips || []) byTrip.set(t.id, (byTrip.get(t.id) || []).concat(t));
  const stops = new Set(table.ids);
  const draw = (d, extra) => {
    const r = table.routes[d.route] || {};
    return departure({ key: d.key, at: d.at, scheduled: d.at, route: r.abbr || d.route, routeName: r.name, color: r.color, textColor: r.text, headsign: d.headsign, ...extra });
  };
  const out = [];
  for (const d of scheduled(table, now)) {
    const t = (byTrip.get(d.trip) || []).find((x) => (!x.date || x.date === d.date) && (d.start == null || !x.start || seconds(x.start) === d.start));
    if (!t) { out.push(draw(d)); continue; }
    if (t.status === 3 || t.status === 7) continue;
    const live = expected(t, d, stops);
    if (live === 'gone') continue;
    out.push(draw(d, live == null ? {} : { at: live, live: true, vehicle: t.vehicle }));
  }
  // Extra trips that aren't in the timetable.
  for (const t of update?.trips || []) {
    if (t.status !== 1 && t.status !== 2) continue;
    if (table.trips.some((x) => x[0] === t.id)) continue;
    t.stops.forEach((s, i) => {
      if (!stops.has(s.stop) || !s.time || s.status || i === t.stops.length - 1 || s.time > now + DAY * 1000) return;
      out.push(draw({ key: `${t.id}:${s.seq ?? i}`, at: s.time, route: t.route, headsign: table.routes[t.route]?.name }, { live: true, vehicle: t.vehicle }));
    });
  }
  return out;
}
// When a trip is expected at our stop: epoch ms, 'gone' when it has passed or skips it, or null for the timetable's time.
function expected(t, d, stops) {
  const hasSeq = t.stops.some((s) => s.seq != null);
  const here = t.stops.find((s) => (s.seq != null ? s.seq === d.seq : stops.has(s.stop)));
  if (here?.status === 1) return 'gone';
  if (here?.status === 2) return null;
  if (here?.time) return here.time;
  if (here?.delay != null) return d.at + here.delay * 1000;
  if (hasSeq && !here) {
    const before = t.stops.filter((s) => s.seq != null && s.seq < d.seq);
    if (!before.length) return t.stops.length ? 'gone' : null;   // the feed only lists stops still ahead of the bus
    const last = before.at(-1);
    if (last.status === 2) return null;
    if (last.delay != null) return d.at + last.delay * 1000;     // a delay carries on to the stops after it
  }
  return t.delay != null ? d.at + t.delay * 1000 : null;
}

// ---------- live times ----------
export function keyed(agency, url) {
  // The key only goes to the live server, or to the timetable's when it is the same one (or the only one).
  const mine = agency.key && (!agency.realtime || new URL(url).origin === new URL(agency.realtime).origin);
  if (!mine) return { url, headers: {} };
  if (agency.keyIn === 'header') return { url, headers: { [agency.keyName]: agency.key } };
  const u = new URL(url);
  u.searchParams.set(agency.keyName, agency.key);
  return { url: u.href, headers: {} };
}
export async function liveUpdates(agency, table) {
  const { url, headers } = keyed(agency, agency.realtime);
  const r = await get(url, { headers, cache: 'no-cache', timeout: 15_000 });
  if (Number(r.headers.get('content-length')) > 30e6) { r.body?.cancel(); throw new TransitError('big'); }
  const buf = new Uint8Array(await r.arrayBuffer());
  const mine = new Set(table.trips.map((t) => t[0]));
  try { return readTripUpdates(buf, (id, route, status) => mine.has(id) || ((status === 1 || status === 2) && route in table.routes)); } catch (e) { throw new TransitError('format', e.message); }
}
