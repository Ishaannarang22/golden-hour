// The calendar's arithmetic: what falls on a day, what is on now and next, the free gaps, and where events sit in a
// timeline. Pure: no DOM, no settings. Events are the ones parseICS returns; days are local midnights in ms.

export const MIN = 60_000;
export const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
export const GAP = 30 * MIN;    // shorter breaks are not worth calling free

// Local midnight of the day `ms` is in, moved by n days (by the calendar, so days of 23 and 25 hours work).
export function dayStart(ms, n = 0) {
  const d = new Date(ms);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n).getTime();
}
export const dayDiff = (a, b) => Math.round((dayStart(a) - dayStart(b)) / DAY);

// Shown across the top of a day instead of at an hour.
export const isLong = (e) => e.allDay || e.end - e.start >= DAY;
export const isPast = (e, now) => e.end <= now && e.start < now;
export const isNow = (e, now) => e.start <= now && e.end > now;
// An event without a length belongs to the moment it starts.
const touches = (e, from, to) => e.start < to && (e.end > from || e.start >= from);

export function onDay(events, day) {
  const to = dayStart(day, 1);
  const hits = events.filter((e) => touches(e, day, to));
  return { long: hits.filter(isLong), timed: hits.filter((e) => !isLong(e)) };
}

// Today in parts: what is over, on now, next (everything starting at that time) and later.
export function plan(timed, now) {
  const ahead = timed.filter((e) => !isPast(e, now) && !isNow(e, now));
  const next = ahead.filter((e) => e.start === ahead[0].start);
  return { past: timed.filter((e) => isPast(e, now)), now: timed.filter((e) => isNow(e, now)), next, later: ahead.slice(next.length) };
}

const busy = (e) => !isLong(e) && !e.free && e.end > e.start;
// Free stretches of at least `min` between `from` and `to`.
export function freeGaps(events, from, to, min = GAP) {
  const out = [];
  let at = from;
  for (const e of events.filter((x) => busy(x) && touches(x, from, to)).sort((a, b) => a.start - b.start)) {
    if (e.start - at >= min) out.push({ from: at, to: e.start });
    at = Math.max(at, e.end);
  }
  if (to - at >= min) out.push({ from: at, to });
  return out;
}
// When you are next free, if something is on now: the end of it and of whatever follows without a real break.
export function busyUntil(events, now) {
  if (!events.some((e) => busy(e) && isNow(e, now))) return null;
  return freeGaps(events, now, dayStart(now, 2))[0]?.from ?? null;
}

// The one event worth naming: about to start, otherwise on now (the one that ends first), otherwise the next one.
export function headline(events, now) {
  const timed = events.filter((e) => !isLong(e));
  const next = timed.find((e) => e.start > now);
  if (next && next.start - now <= 10 * MIN) return next;
  return timed.filter((e) => isNow(e, now)).sort((a, b) => a.end - b.end)[0] || next || null;
}

// ---------- timeline ----------
// Where an event sits in a day, in minutes on the clock. `before` and `after` say it runs on past midnight.
export function segment(e, day) {
  const to = dayStart(day, 1);
  const clock = (ms) => { const d = new Date(ms); return d.getHours() * 60 + d.getMinutes(); };
  const from = e.start <= day ? 0 : clock(e.start);
  return { e, from, to: Math.max(from, e.end >= to ? 1440 : clock(e.end)), before: e.start < day, after: e.end > to };
}

// Overlapping events side by side: each segment gets its column, the number of columns around it, and how many it can
// spread over. Nothing is drawn shorter than `min` minutes, so that is what counts as overlapping.
export function lanes(segments, min = 0) {
  const list = segments.map((s) => ({ ...s, end: Math.max(s.to, s.from + min) })).sort((a, b) => a.from - b.from || b.end - a.end);
  const meets = (a, b) => a.from < b.end && b.from < a.end;
  let group = [];
  let edge = -1;
  const close = () => {
    const cols = Math.max(0, ...group.map((s) => s.col + 1));
    for (const s of group) {
      s.cols = cols;
      s.span = 1;
      while (s.col + s.span < cols && !group.some((o) => o.col === s.col + s.span && meets(o, s))) s.span++;
    }
  };
  for (const s of list) {
    if (s.from >= edge) { close(); group = []; }
    s.col = 0;
    while (group.some((o) => o.col === s.col && meets(o, s))) s.col++;
    group.push(s);
    edge = Math.max(edge, s.end);
  }
  close();
  return list;
}

// The hours worth showing: a working day, stretched to hold every event and the present.
export function hourRange(segments, nowMin = null) {
  const from = Math.min(9, ...segments.map((s) => Math.floor(s.from / 60)), ...(nowMin == null ? [] : [Math.floor(nowMin / 60)]));
  const to = Math.max(18, ...segments.map((s) => Math.ceil(s.to / 60)), ...(nowMin == null ? [] : [Math.floor(nowMin / 60) + 1]));
  return [Math.max(0, from), Math.min(24, to)];
}

// All-day and multi-day events over n days: { e, col, span, row, before, after }, packed into as few rows as fit.
export function bars(events, first, n) {
  const end = dayStart(first, n);
  const rows = [];
  return events.filter((e) => isLong(e) && touches(e, first, end)).sort((a, b) => a.start - b.start || b.end - a.end).map((e) => {
    const col = Math.max(0, dayDiff(e.start, first));
    const last = Math.min(n - 1, dayDiff(e.end - 1, first));
    let row = 0;
    while (rows[row] > col) row++;
    rows[row] = last + 1;
    return { e, col, span: last - col + 1, row, before: e.start < first, after: e.end > end };
  });
}

// ---------- month ----------
// The first day of the week where the person lives, 0 for Sunday.
export function weekStart(locale) {
  try {
    const l = new Intl.Locale(locale);
    return (l.getWeekInfo?.() ?? l.weekInfo).firstDay % 7;
  } catch {
    return 0;
  }
}
export const weekOf = (day, first) => dayStart(day, -((new Date(day).getDay() - first + 7) % 7));
// Whole weeks covering a month: the days to draw, in order.
export function monthDays(ms, first) {
  const d = new Date(ms);
  const from = weekOf(new Date(d.getFullYear(), d.getMonth(), 1).getTime(), first);
  const last = new Date(d.getFullYear(), d.getMonth() + 1, 0).getTime();
  const out = [];
  while (dayStart(from, out.length) <= last || out.length % 7) out.push(dayStart(from, out.length));
  return out;
}

// ---------- words ----------
export function span(ms) {
  const m = Math.round(ms / MIN);
  if (m < 60) return `${m} min`;
  return `${Math.floor(m / 60)}h${m % 60 ? ` ${m % 60}m` : ''}`;
}
// Time left until something: minutes and seconds under ten minutes, like the bus times.
export function countdown(ms) {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return s < 600 ? `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}` : span(Math.ceil(ms / MIN) * MIN);
}
