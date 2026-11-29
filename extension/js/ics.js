// Minimal iCalendar (.ics) parser with time zones and common RRULEs.
// Shared by the dashboard and the bridge server (plain ES module, no DOM).

const DAY = 86_400_000;
const WEEKDAYS = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];

function unfold(text) {
  return text.replace(/\r\n/g, '\n').replace(/\n[ \t]/g, '').split('\n');
}

function parseLine(line) {
  const i = line.indexOf(':');
  if (i < 0) return null;
  const [name, ...rawParams] = line.slice(0, i).split(';');
  const params = Object.fromEntries(rawParams.map((p) => {
    const [k, v = ''] = p.split('=');
    return [k.toUpperCase(), v.replace(/^"|"$/g, '')];
  }));
  return { name: name.toUpperCase(), params, value: line.slice(i + 1) };
}

const unescape = (s) => s.replace(/\\n/gi, '\n').replace(/\\([,;\\])/g, '$1');

// Offset (ms) of a time zone at a given UTC instant.
function tzOffset(utcMs, tz) {
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
    }).formatToParts(new Date(utcMs));
    const g = (t) => Number(parts.find((p) => p.type === t).value);
    return Date.UTC(g('year'), g('month') - 1, g('day'), g('hour'), g('minute'), g('second')) - utcMs;
  } catch {
    return -new Date(utcMs).getTimezoneOffset() * 60_000;
  }
}

// Wall-clock components in `tz` (or local time when tz is null) -> UTC ms.
function wallToUtc(c, tz) {
  if (!tz) return new Date(c.y, c.m, c.d, c.h, c.mi, c.s).getTime();
  const guess = Date.UTC(c.y, c.m, c.d, c.h, c.mi, c.s);
  const first = guess - tzOffset(guess, tz);
  return guess - tzOffset(first, tz);
}

function parseDate(prop) {
  const v = prop.value.trim();
  const m = v.match(/^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z)?)?$/);
  if (!m) return null;
  const c = { y: +m[1], m: +m[2] - 1, d: +m[3], h: +(m[4] || 0), mi: +(m[5] || 0), s: +(m[6] || 0) };
  const allDay = !m[4];
  const tz = m[7] ? 'UTC' : prop.params.TZID || null;
  return { c, allDay, tz: allDay ? null : tz };
}

function parseRule(s) {
  return Object.fromEntries(s.split(';').map((kv) => kv.split('=')).map(([k, v]) => [k.toUpperCase(), v]));
}

function addDays(c, n) {
  const d = new Date(Date.UTC(c.y, c.m, c.d + n));
  return { ...c, y: d.getUTCFullYear(), m: d.getUTCMonth(), d: d.getUTCDate() };
}
const dow = (c) => new Date(Date.UTC(c.y, c.m, c.d)).getUTCDay();

// Yields wall-clock starts for a recurring event, up to `untilMs` (UTC).
function* expand(start, rule, untilMs) {
  const freq = rule.FREQ;
  const interval = Number(rule.INTERVAL || 1);
  const count = rule.COUNT ? Number(rule.COUNT) : Infinity;
  const until = rule.UNTIL ? (() => { const p = parseDate({ value: rule.UNTIL, params: {} }); return wallToUtc(p.c, p.tz || start.tz); })() : Infinity;
  const byDay = rule.BYDAY ? rule.BYDAY.split(',') : null;
  const byMonthDay = rule.BYMONTHDAY ? rule.BYMONTHDAY.split(',').map(Number) : null;
  const toUtc = (c) => wallToUtc(c, start.tz);
  let n = 0;

  const emitIf = function* (c) {
    const t = toUtc(c);
    if (t < toUtc(start.c)) return false;
    if (t > until || n >= count || t > untilMs) return 'stop';
    n++;
    yield c;
    return true;
  };

  if (freq === 'DAILY' || (freq === 'WEEKLY' && !byDay)) {
    const step = freq === 'DAILY' ? interval : 7 * interval;
    for (let c = start.c; ; c = addDays(c, step)) {
      const r = yield* emitIf(c);
      if (r === 'stop') return;
    }
  }
  if (freq === 'WEEKLY') {
    const days = byDay.map((d) => WEEKDAYS.indexOf(d.slice(-2)));
    const weekStart = addDays(start.c, -dow(start.c));
    for (let w = 0; ; w += interval) {
      const base = addDays(weekStart, w * 7);
      for (let i = 0; i < 7; i++) {
        if (!days.includes(i)) continue;
        const r = yield* emitIf(addDays(base, i));
        if (r === 'stop') return;
      }
      if (toUtc(base) > untilMs || w > 5000) return;
    }
  }
  if (freq === 'MONTHLY' || freq === 'YEARLY') {
    for (let k = 0; k < 2400; k += interval) {
      const months = freq === 'MONTHLY' ? k : k * 12;
      const y = start.c.y + Math.floor((start.c.m + months) / 12);
      const m = (start.c.m + months) % 12;
      const daysIn = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
      let candidates = [];
      if (byMonthDay) candidates = byMonthDay.map((d) => (d < 0 ? daysIn + d + 1 : d));
      else if (byDay) {
        for (const spec of byDay) {
          const wd = WEEKDAYS.indexOf(spec.slice(-2));
          const nth = Number(spec.slice(0, -2) || 0);
          const all = [];
          for (let d = 1; d <= daysIn; d++) if (new Date(Date.UTC(y, m, d)).getUTCDay() === wd) all.push(d);
          if (!nth) candidates.push(...all); else candidates.push(nth > 0 ? all[nth - 1] : all[all.length + nth]);
        }
      } else candidates = [start.c.d];
      const firstOfMonth = { ...start.c, y, m, d: 1 };
      if (toUtc(firstOfMonth) > untilMs) return;
      for (const d of candidates.filter(Boolean).sort((a, b) => a - b)) {
        if (d > daysIn) continue;
        const r = yield* emitIf({ ...start.c, y, m, d });
        if (r === 'stop') return;
      }
    }
  }
}

const LINK = /https?:\/\/[^\s<>"]*(?:zoom\.us|meet\.google\.com|teams\.microsoft\.com|webex\.com|whereby\.com)[^\s<>"]*/i;

// Parse an .ics document into concrete event instances between fromMs and toMs.
export function parseICS(text, { fromMs = Date.now() - DAY, toMs = Date.now() + 7 * DAY, calendar = '' } = {}) {
  const lines = unfold(text);
  const raw = [];
  let cur = null;
  for (const line of lines) {
    if (line === 'BEGIN:VEVENT') { cur = { exdates: new Set() }; continue; }
    if (line === 'END:VEVENT') { if (cur) raw.push(cur); cur = null; continue; }
    if (!cur) continue;
    const p = parseLine(line);
    if (!p) continue;
    if (p.name === 'DTSTART') cur.start = parseDate(p);
    else if (p.name === 'DTEND') cur.end = parseDate(p);
    else if (p.name === 'DURATION') cur.duration = p.value;
    else if (p.name === 'SUMMARY') cur.title = unescape(p.value);
    else if (p.name === 'LOCATION') cur.location = unescape(p.value);
    else if (p.name === 'DESCRIPTION') cur.description = unescape(p.value);
    else if (p.name === 'UID') cur.uid = p.value;
    else if (p.name === 'RRULE') cur.rule = parseRule(p.value);
    else if (p.name === 'STATUS') cur.status = p.value;
    else if (p.name === 'RECURRENCE-ID') cur.recurrenceId = parseDate(p);
    else if (p.name === 'EXDATE') {
      p.value.split(',').forEach((v) => {
        const d = parseDate({ value: v, params: p.params });
        if (d) cur.exdates.add(wallToUtc(d.c, d.tz));
      });
    } else if (p.name === 'X-GOOGLE-CONFERENCE' || p.name === 'URL') cur.link = p.value;
  }

  // Overrides (RECURRENCE-ID) replace the matching generated instance.
  const overrides = new Map();
  for (const e of raw) {
    if (e.recurrenceId && e.uid) overrides.set(`${e.uid}|${wallToUtc(e.recurrenceId.c, e.recurrenceId.tz)}`, e);
  }

  const out = [];
  const durationOf = (e) => {
    if (e.end) return wallToUtc(e.end.c, e.end.tz) - wallToUtc(e.start.c, e.start.tz);
    const m = (e.duration || '').match(/P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?/);
    if (m && e.duration) return ((+m[1] || 0) * 24 * 60 + (+m[2] || 0) * 60 + (+m[3] || 0)) * 60_000;
    return e.start.allDay ? DAY : 3600_000;
  };
  const push = (e, startUtc, dur) => {
    if (e.status === 'CANCELLED') return;
    const endUtc = startUtc + dur;
    if (endUtc < fromMs || startUtc > toMs) return;
    const link = e.link || (e.location || '').match(LINK)?.[0] || (e.description || '').match(LINK)?.[0] || '';
    out.push({
      id: `${e.uid || e.title}|${startUtc}`,
      title: e.title || '(No title)', start: startUtc, end: endUtc, allDay: e.start.allDay,
      location: e.location || '', link, calendar,
    });
  };

  for (const e of raw) {
    if (!e.start || e.recurrenceId) continue;
    const dur = durationOf(e);
    if (!e.rule) { push(e, wallToUtc(e.start.c, e.start.tz), dur); continue; }
    for (const c of expand(e.start, e.rule, toMs)) {
      const t = wallToUtc(c, e.start.tz);
      if (e.exdates.has(t)) continue;
      const ov = overrides.get(`${e.uid}|${t}`);
      if (ov) { if (ov.start) push(ov, wallToUtc(ov.start.c, ov.start.tz), durationOf(ov)); continue; }
      push(e, t, dur);
    }
  }
  return out.sort((a, b) => a.start - b.start);
}
