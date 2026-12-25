// A tiny protobuf reader: just enough to read GTFS-Realtime trip updates, with no library.

const utf8 = new TextDecoder();

// Calls on(field, value, bytes) for each field of a message. A varint arrives as a number (exact up to 2^53, and signed),
// a nested message, string or bytes as a Uint8Array view; fixed-size numbers are skipped, since trip updates have none we use.
export function readMessage(buf, on) {
  let i = 0;
  const varint = () => {
    let lo = 0;
    let hi = 0;
    for (let shift = 0; shift < 70; shift += 7) {
      if (i >= buf.length) throw new Error('cut short');
      const b = buf[i++];
      if (shift < 28) lo += (b & 127) * 2 ** shift;
      else hi += (b & 127) * 2 ** (shift - 28);
      if (b < 128) return hi >= 2 ** 35 ? lo + (hi - 2 ** 36) * 2 ** 28 : lo + hi * 2 ** 28;   // the top bit is the sign (64-bit two's complement)
    }
    throw new Error('bad number');
  };
  while (i < buf.length) {
    const tag = varint();
    const type = tag % 8;
    const field = Math.floor(tag / 8);
    if (type === 0) on(field, varint());
    else if (type === 2) {
      const len = varint();
      if (len < 0 || i + len > buf.length) throw new Error('cut short');
      on(field, buf.subarray(i, i + len));
      i += len;
    } else if (type === 1 || type === 5) i += type === 1 ? 8 : 4;
    else throw new Error('not a protobuf');
  }
}
const str = (v) => utf8.decode(v);

// FeedMessage -> { at, trips: [{ id, route, date, start, status, vehicle, delay, stops: [{ seq, stop, time, delay, status }] }] }.
// wanted(tripId, routeId, status) says which trips are worth reading in full, so a city's whole feed stays cheap.
// Trip status: 0 scheduled, 1 added, 2 unscheduled, 3 canceled, 7 deleted. Stop status: 0 scheduled, 1 skipped, 2 no data.
export function readTripUpdates(buf, wanted = () => true) {
  let at = 0;
  let header = false;
  const trips = [];
  readMessage(buf, (f, v) => {
    if (f === 1) { header = true; readMessage(v, (g, x) => { if (g === 3) at = x * 1000; }); }
    if (f !== 2) return;
    let update;
    let gone = false;
    readMessage(v, (g, x) => { if (g === 2) gone = !!x; if (g === 3) update = x; });
    if (update && !gone) {
      const trip = tripUpdate(update, wanted);
      if (trip) trips.push(trip);
    }
  });
  if (!header) throw new Error('not a realtime feed');
  return { at, trips };
}
function tripUpdate(buf, wanted) {
  const t = { id: '', route: '', date: '', start: '', status: 0, vehicle: null, delay: null, stops: [] };
  const raw = [];
  readMessage(buf, (f, v) => {
    if (f === 1) readMessage(v, (g, x) => { if (g === 1) t.id = str(x); if (g === 2) t.start = str(x); if (g === 3) t.date = str(x); if (g === 4) t.status = x; if (g === 5) t.route = str(x); });
    if (f === 2) raw.push(v);
    if (f === 3) { let id = ''; let label = ''; readMessage(v, (g, x) => { if (g === 1) id = str(x); if (g === 2) label = str(x); }); t.vehicle = label || id || null; }
    if (f === 5) t.delay = v;
  });
  if (!wanted(t.id, t.route, t.status)) return null;
  for (const v of raw) {
    const s = { seq: null, stop: '', time: null, delay: null, status: 0 };
    let arrival;
    let leave;
    const event = (m) => { const e = {}; readMessage(m, (g, x) => { if (g === 1) e.delay = x; if (g === 2) e.time = x * 1000; }); return e; };
    readMessage(v, (g, x) => { if (g === 1) s.seq = x; if (g === 2) arrival = event(x); if (g === 3) leave = event(x); if (g === 4) s.stop = str(x); if (g === 5) s.status = x; });
    s.time = leave?.time || arrival?.time || null;
    s.delay = leave?.delay ?? arrival?.delay ?? null;
    t.stops.push(s);
  }
  return t;
}
