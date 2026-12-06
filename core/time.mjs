// Time zone helpers built on Intl only, so they behave the same in Node, browsers and Workers.

export function localTimeZone() {
  return Intl.DateTimeFormat().resolvedOptions().timeZone;
}

export function safeZone(tz) {
  if (!tz) return 'UTC';
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return tz;
  } catch {
    return 'UTC';
  }
}

const formatters = new Map();
function formatterFor(tz) {
  let f = formatters.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      weekday: 'short',
    });
    formatters.set(tz, f);
  }
  return f;
}

const DOW = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

// Wall-clock fields of an instant in a zone. Seconds are ignored.
export function zonedFields(ms, tz) {
  const p = {};
  for (const { type, value } of formatterFor(tz).formatToParts(new Date(ms))) p[type] = value;
  return { y: +p.year, mo: +p.month, d: +p.day, h: +p.hour, mi: +p.minute, dow: DOW[p.weekday] };
}

export function dayIn(tz, ms = Date.now()) {
  const { y, mo, d } = zonedFields(ms, tz);
  return `${String(y).padStart(4, '0')}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

// Epoch ms of a wall-clock time in a zone. A repeated (fall-back) time resolves to its first
// occurrence. A time inside a spring-forward gap resolves to the later instant, so a job
// scheduled for that wall time never runs before it.
export function zonedToUtc({ y, mo, d, h, mi }, tz) {
  const guess = Date.UTC(y, mo - 1, d, h, mi);
  const off = (ms) => {
    const f = zonedFields(ms, tz);
    return Date.UTC(f.y, f.mo - 1, f.d, f.h, f.mi) - Math.floor(ms / 60_000) * 60_000;
  };
  const DAY = 86_400_000;
  const candidates = [...new Set([off(guess - DAY), off(guess + DAY)])].map((o) => guess - o).sort((a, b) => a - b);
  const exact = candidates.find((t) => off(t) === guess - t);
  return exact ?? candidates[candidates.length - 1];
}
