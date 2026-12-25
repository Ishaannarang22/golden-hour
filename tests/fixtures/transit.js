// Hand-made transit data for the tests: a tiny GTFS feed for the made-up town of Maple City, and what is needed to write
// one (a zip and a protobuf writer). Plain JavaScript, so the unit tests (Node) and the UI tests (page) share it.

const bytes = (s) => new TextEncoder().encode(s);
const join = (parts) => { const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0)); let i = 0; for (const p of parts) { out.set(p, i); i += p.length; } return out; };

// ---------- zip ----------
const deflate = async (data) => new Uint8Array(await new Response(new Blob([data]).stream().pipeThrough(new CompressionStream('deflate-raw'))).arrayBuffer());
// files: { name: text }. An extra part in each file's own header, as real zips have, which the table of contents doesn't mention.
export async function makeZip(files, { packed = true, extra = 9 } = {}) {
  const locals = [];
  const central = [];
  let at = 0;
  for (const [name, text] of Object.entries(files)) {
    const raw = bytes(text);
    const body = packed ? await deflate(raw) : raw;
    const n = bytes(name);
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(8, packed ? 8 : 0, true);
    local.setUint16(26, n.length, true);
    local.setUint16(28, extra, true);
    const c = new DataView(new ArrayBuffer(46));
    c.setUint32(0, 0x02014b50, true);
    c.setUint16(10, packed ? 8 : 0, true);
    c.setUint32(20, body.length, true);
    c.setUint32(24, raw.length, true);
    c.setUint16(28, n.length, true);
    c.setUint32(42, at, true);
    const entry = join([new Uint8Array(local.buffer), n, new Uint8Array(extra), body]);
    locals.push(entry);
    central.push(new Uint8Array(c.buffer), n);
    at += entry.length;
  }
  const dir = join(central);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, locals.length, true);
  end.setUint16(10, locals.length, true);
  end.setUint32(12, dir.length, true);
  end.setUint32(16, at, true);
  return join([...locals, dir, new Uint8Array(end.buffer)]);
}

// ---------- protobuf ----------
function varint(n) {
  let v = BigInt.asUintN(64, BigInt(n));
  const out = [];
  do { out.push(Number(v & 127n) | (v > 127n ? 128 : 0)); v >>= 7n; } while (v);
  return Uint8Array.from(out);
}
// fields: [number, value] pairs; a value is a number, a string, or more fields.
export const message = (fields) => join(fields.filter(([, v]) => v != null).flatMap(([f, v]) => {
  if (typeof v === 'number') return [varint(f * 8), varint(v)];
  const body = typeof v === 'string' ? bytes(v) : message(v);
  return [varint(f * 8 + 2), varint(body.length), body];
}));
// trips: [{ id, route, date, status, vehicle, delay, stops: [{ seq, stop, time (ms), delay, status }] }]
export const makeUpdates = (trips, at) => message([
  [1, [[1, '2.0'], [3, Math.round(at / 1000)]]],
  ...trips.map((t, i) => [2, [[1, `e${i}`], [3, [
    [1, [[1, t.id], [3, t.date], [4, t.status], [5, t.route]]],
    ...(t.stops || []).map((s) => [2, [[1, s.seq], [3, s.time || s.delay != null ? [[1, s.delay], [2, s.time && Math.round(s.time / 1000)]] : null], [4, s.stop], [5, s.status]]]),
    [3, t.vehicle ? [[1, `id-${t.vehicle}`], [2, t.vehicle]] : null],
    [5, t.delay],
  ]]]]),
]);

// ---------- Maple City ----------
const hms = (s) => [s / 3600, (s / 60) % 60, s % 60].map((x) => String(Math.floor(x)).padStart(2, '0')).join(':');
// trips: [{ id, route = 'r1', service = 'daily', headsign = 'Harbor', at: seconds at Main St }]. Each runs Depot, Main St, Harbor.
export const mapleCity = (trips, { zone = 'America/New_York', dates = '', frequencies } = {}) => ({
  'agency.txt': `agency_id,agency_name,agency_timezone\nmc,Maple City Transit,${zone}\n`,
  'stops.txt': '\ufeffstop_id,stop_name,stop_lat,stop_lon,location_type,parent_station,platform_code\r\n'
    + 'depot,Depot,40.000,-75.000,0,,\r\nmain-e,"Main St, at 5th Eastbound",40.010,-75.000,0,,\r\nmain-w,"Main St, at 5th Westbound",40.0102,-75.000,0,,\r\n'
    + 'station,Harbor Station,40.020,-75.000,1,,\r\nharbor-1,Harbor Station,40.020,-75.000,0,station,1\r\nharbor-2,Harbor Station,40.0201,-75.000,0,station,2\r\ncafe,Café Łódź,41,-76,0,,\r\ngate,Entrance,40.02,-75,2,station,\r\n',
  'routes.txt': 'route_id,route_short_name,route_long_name,route_color,route_text_color\nr1,10,Harbor Line,0066CC,FFFFFF\nr2,,Night Owl,FFFF99,FFFFFF\nr3,99,Unused,000000,FFFFFF\n',
  'calendar.txt': 'service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date\ndaily,1,1,1,1,1,1,1,20200101,20991231\nweekend,0,0,0,0,0,1,1,20200101,20991231\nover,1,1,1,1,1,1,1,20200101,20200201\n',
  'calendar_dates.txt': `service_id,date,exception_type\n${dates}`,
  'trips.txt': `route_id,service_id,trip_id,trip_headsign\n${trips.map((t) => `${t.route || 'r1'},${t.service || 'daily'},${t.id},${t.headsign ?? 'Harbor'}`).join('\n')}\n`,
  'stop_times.txt': `trip_id,arrival_time,departure_time,stop_id,stop_sequence,pickup_type\n${trips.flatMap((t) => [
    `${t.id},${hms(t.at - 600)},${hms(t.at - 600)},depot,1,0`, `${t.id},${hms(t.at)},${hms(t.at)},main-e,2,${t.pickup ?? 0}`, `${t.id},${hms(t.at + 600)},${hms(t.at + 600)},harbor-1,3,0`]).join('\n')}`,
  ...(frequencies && { 'frequencies.txt': `trip_id,start_time,end_time,headway_secs\n${frequencies}\n` }),
});
