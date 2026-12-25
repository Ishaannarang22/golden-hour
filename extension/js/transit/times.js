// What every provider shares: the shape of a departure, and small pure helpers for times, stops and errors.
//
// A provider (see provider.js) turns one agency's data into these, and the panel knows nothing else:
//   stop       { id, name, lat, lon, direction? }
//   departure  { key, at, scheduled, route, routeName, color, textColor, headsign, live, lateMin, vehicle }
//              at and scheduled are epoch ms; live means a tracked vehicle; vehicle is its number, or null.

const ROUTE_COLOR = '#5f8a6c';

// "ff6600" or "#ff6600" -> "#ff6600"; anything else -> the fallback.
export const hex = (v, fallback = '') => (/^#?[0-9a-f]{6}$/i.test(v || '') ? `#${String(v).replace('#', '').toLowerCase()}` : fallback);
// How bright a color looks, 0 to 1, and how well two colors read on each other, 1 to 21.
const bright = (c) => [0.2126, 0.7152, 0.0722].reduce((sum, part, n) => {
  const v = parseInt(c.slice(1 + n * 2, 3 + n * 2), 16) / 255;
  return sum + part * (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
}, 0);
const contrast = (a, b) => { const [x, y] = [bright(a) + 0.05, bright(b) + 0.05]; return Math.max(x, y) / Math.min(x, y); };
// White or near black, whichever suits that color.
export const inkOn = (color) => (bright(color) > 0.36 ? '#1d1f1e' : '#ffffff');
export function departure(d) {
  const color = hex(d.color, ROUTE_COLOR);
  const ink = hex(d.textColor);
  const scheduled = d.scheduled ?? d.at;
  return {
    key: d.key, at: d.at, scheduled, route: String(d.route || '').normalize('NFKC').slice(0, 12), routeName: d.routeName || '', color,
    // Feeds sometimes pair two colors nobody can read together.
    textColor: ink && contrast(color, ink) >= 2.5 ? ink : inkOn(color),
    headsign: d.headsign || d.routeName || String(d.route || ''), live: !!d.live, lateMin: d.live ? Math.round((d.at - scheduled) / 60_000) || 0 : 0, vehicle: d.vehicle || null,
  };
}

// The next n departures that haven't left, soonest first.
export const nextUp = (list, now = Date.now(), n = 3) => (list || []).filter((d) => d.at >= now - 30_000).sort((a, b) => a.at - b.at).slice(0, n);

// "4:32" under ten minutes, "23 min" under an hour, then "1h 05m".
export function countdown(at, now = Date.now()) {
  const s = Math.round((at - now) / 1000);
  if (s <= 30) return 'Now';
  if (s < 600) return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min`;
  return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`;
}
export const clockTime = (at, clock24 = false) => new Date(at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', hour12: !clock24 });
// "just now", "40s ago", "12 min ago", "3h ago", "2 days ago"
export function ago(at, now = Date.now()) {
  const s = Math.max(0, Math.round((now - at) / 1000));
  if (s < 5) return 'just now';
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86_400) return `${Math.floor(s / 3600)}h ago`;
  const d = Math.floor(s / 86_400);
  return `${d} day${d > 1 ? 's' : ''} ago`;
}

// ---------- stops ----------
// Lower case, without accents or periods, so "krakow" finds Kraków and "S Allen" finds S. Allen.
export const plain = (s) => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f.]/g, '').replace(/ł/gi, 'l').toLowerCase();
const TURN = { Inbound: 'Outbound', Outbound: 'Inbound', Northbound: 'Southbound', Southbound: 'Northbound', Eastbound: 'Westbound', Westbound: 'Eastbound' };
// "Vairo Blvd at The Pointe Inbound" -> { name: "Vairo Blvd at The Pointe", direction: "Inbound" }
export function splitStopName(full = '') {
  const m = /^(.*?)\s+(Inbound|Outbound|Northbound|Southbound|Eastbound|Westbound)\b(.*)$/.exec(full);
  return m ? { name: `${m[1]}${m[3]}`.trim(), direction: m[2] } : { name: full, direction: '' };
}
// The stop across the street: the same name, the other way.
export function oppositeStop(stops, stop) {
  const other = TURN[stop?.direction];
  return (other && stops.find((s) => s.name === stop.name && s.direction === other)) || null;
}

// Stops whose name has every word typed (in any order, ignoring case, accents and periods), names that start with it first.
export function matchStops(stops, query, n = 6) {
  const words = plain(query).split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const first = words.join(' ');
  return (stops || [])
    .map((stop) => ({ stop, text: plain(`${stop.name} ${stop.direction || ''}`) }))
    .filter((x) => words.every((w) => x.text.includes(w)) || x.stop.id === query.trim() || x.stop.code === query.trim())
    .sort((a, b) => Number(!a.text.startsWith(first)) - Number(!b.text.startsWith(first)))
    .slice(0, n).map((x) => x.stop);
}

export function meters(aLat, aLon, bLat, bLon) {
  const r = Math.PI / 180;
  const x = (bLon - aLon) * r * Math.cos(((aLat + bLat) / 2) * r);
  return Math.hypot(x, (bLat - aLat) * r) * 6_371_000;
}
// The closest stops within 3 km, each with how far it is.
export const nearest = (stops, lat, lon, n = 6) => stops.filter((s) => Number.isFinite(s.lat) && Number.isFinite(s.lon))
  .map((s) => ({ ...s, meters: Math.round(meters(lat, lon, s.lat, s.lon)) }))
  .filter((s) => s.meters <= 3000).sort((a, b) => a.meters - b.meters).slice(0, n);
export const distanceWords = (m, miles) => (miles ? (m < 160 ? `${Math.round((m * 3.281) / 10) * 10} ft` : `${(m / 1609).toFixed(1)} mi`) : m < 1000 ? `${Math.round(m / 10) * 10} m` : `${(m / 1000).toFixed(1)} km`);

// ---------- errors, in words anyone understands ----------
const WORDS = {
  offline: 'You’re offline. Times come back when you’re connected.',
  reach: 'The agency isn’t answering right now.',
  key: 'The agency didn’t accept the key. Check it in Settings > Bus.',
  busy: 'The agency is getting too many requests. Trying again soon.',
  stop: 'The agency doesn’t know this stop anymore. Pick it again.',
  format: 'That link isn’t the kind of data we expected.',
  big: 'This agency’s timetable is too big to read here.',
  search: 'This agency can’t be searched by name. Use “Near me” instead.',
};
export class TransitError extends Error {
  constructor(kind, detail = '') { super(WORDS[kind] || WORDS.reach); this.kind = WORDS[kind] ? kind : 'reach'; this.detail = detail; }
}
// One request. Every failure comes out as a TransitError; `missing` says what a 404 means there.
export async function get(url, { timeout = 8000, missing = 'format', ...init } = {}) {
  let r;
  try {
    r = await fetch(url, { signal: AbortSignal.timeout(timeout), ...init });
  } catch (e) {
    throw new TransitError(globalThis.navigator?.onLine === false ? 'offline' : 'reach', e.message);
  }
  if (r.ok) return r;
  throw new TransitError({ 401: 'key', 403: 'key', 429: 'busy', 404: missing }[r.status] || 'reach', `HTTP ${r.status}`);
}
// Reads a reply as 'json' or 'blob', but no further than `max` bytes.
export async function capped(r, max, as) {
  const big = new TransitError('big');
  if (Number(r.headers.get('content-length')) > max) { r.body?.cancel(); throw big; }
  let got = 0;
  const body = r.body.pipeThrough(new TransformStream({
    transform(chunk, out) { got += chunk.length; if (got > max) out.error(big); else out.enqueue(chunk); },
  }));
  return new Response(body)[as]().catch((e) => { throw got > max ? big : new TransitError(e instanceof SyntaxError ? 'format' : 'reach', e.message); });
}
export const getJSON = async (url, { max = 60e6, ...opts } = {}) => capped(await get(url, opts), max, 'json');
