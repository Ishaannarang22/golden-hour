// Time zones and cron, worked out with Intl only, so they behave the same everywhere.

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

// ---------------------------------------------------------------- time zones
// The person's zone (an IANA name the dashboard reports; '' means this machine's own zone), worked out with Intl.
const formats = new Map();
function format(tz) {
  if (formats.size > 1000) formats.clear();   // shared by everyone on a server, so it can't grow without end
  if (!formats.has(tz)) formats.set(tz, new Intl.DateTimeFormat('en-US', { timeZone: tz || undefined, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' }));
  return formats.get(tz);
}
export function isTimeZone(tz) {
  try { return typeof tz === 'string' && !!tz && !!new Intl.DateTimeFormat('en-US', { timeZone: tz }); } catch { return false; }
}
// The wall clock in `tz` at instant `ms`, to the minute, as a UTC timestamp (read it back with getUTC*).
export function wallTime(ms, tz = '') {
  const p = Object.fromEntries(format(tz).formatToParts(ms).map((x) => [x.type, Number(x.value)]));
  return Date.UTC(p.year, p.month - 1, p.day, p.hour % 24, p.minute);
}
export function localDate(ms, tz = '') {
  return new Date(wallTime(ms, tz)).toISOString().slice(0, 10);
}
// The earliest instant whose wall clock in `tz` reads `wall`. A time a DST night skips moves an hour later.
function fromWall(wall, tz) {
  const offset = (t) => wallTime(t, tz) - Math.floor(t / MIN) * MIN;
  for (let w = wall; w < wall + 3 * HOUR; w += HOUR) {
    const hits = [w - offset(w - DAY), w - offset(w + DAY)].filter((t) => wallTime(t, tz) === w);
    if (hits.length) return Math.min(...hits);
  }
  return wall;
}

// ---------------------------------------------------------------- cron
// Cron: "min hour day-of-month month day-of-week" in the person's time zone. Supports * , - and /.
// Each comma part is *, n or n-m, with an optional /step. Agents write these, so anything else is refused.
function field(spec, min, max) {
  const out = new Set();
  for (const part of spec.split(',')) {
    const m = part.match(/^(?:(\*)|(\d+)(?:-(\d+))?)(?:\/(\d+))?$/);
    const step = Number(m?.[4] || 1);
    const [a, b] = !m ? [] : m[1] ? [min, max] : [Number(m[2]), Number(m[3] ?? (m[4] ? max : m[2]))];
    if (!m || a < min || b > max || a > b || step < 1) throw new Error(`Bad cron field "${spec}"`);
    for (let v = a; v <= b; v += step) out.add(v);
  }
  return out;
}
export function parseCron(expr) {
  const f = String(expr).trim().split(/\s+/);
  if (f.length !== 5) throw new Error('cron needs 5 fields: minute hour day-of-month month day-of-week');
  const dow = field(f[4], 0, 7);   // 7 is Sunday too, also inside ranges like 1-7
  if (dow.delete(7)) dow.add(0);
  return { min: field(f[0], 0, 59), hour: field(f[1], 0, 23), dom: field(f[2], 1, 31), mon: field(f[3], 1, 12), dow, domAny: f[2] === '*', dowAny: f[4] === '*' };
}
// Steps through wall-clock minutes in `timeZone`, then turns the first match after `from` back into an instant.
export function nextCron(expr, from = new Date(), timeZone = '') {
  const c = parseCron(expr);
  const fromMs = new Date(from).getTime();
  const d = new Date(wallTime(fromMs, timeZone) + MIN);
  for (let i = 0; i < 366 * 24 * 60; i++) {
    const dayOk = c.domAny && c.dowAny ? true
      : c.domAny ? c.dow.has(d.getUTCDay())
        : c.dowAny ? c.dom.has(d.getUTCDate())
          : c.dom.has(d.getUTCDate()) || c.dow.has(d.getUTCDay());
    if (!c.mon.has(d.getUTCMonth() + 1) || !dayOk) { d.setUTCHours(0, 0, 0, 0); d.setUTCDate(d.getUTCDate() + 1); continue; }
    if (!c.hour.has(d.getUTCHours())) { d.setUTCMinutes(0); d.setUTCHours(d.getUTCHours() + 1); continue; }
    if (c.min.has(d.getUTCMinutes())) {
      const t = fromWall(d.getTime(), timeZone);
      if (t > fromMs) return new Date(t);   // the second pass of a repeated hour is skipped
    }
    d.setUTCMinutes(d.getUTCMinutes() + 1);
  }
  throw new Error('That cron expression never runs within a year');
}
