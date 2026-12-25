// iCalendar (.ics) parser: time zones, recurring events with their exceptions, and meeting links.
// Shared by the dashboard and the bridge server (plain ES module, no DOM).
// A wall-clock time is { y, m, d, h, mi, s } with m from 0; it becomes an instant (UTC ms) only with a zone.

const DAY = 86_400_000;
const WEEKDAYS = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];
const NOTES_MAX = 1500;
// A calendar link can hold anything, so the work a file can ask for has an end whatever its rules say.
const MAX_STEPS = 20_000;        // days tried for one rule (54 years of days)
const MAX_FILE_STEPS = 200_000;  // and for all the rules of a file
const MAX_EVENTS = 5000;         // events given back
const MAX_INTERVAL = 100_000;
const MAX_LIST = 62;             // days or months named in one rule
const MAX_TEXT = 20_000;         // characters read of a title, a place or notes

function unfold(text) {
  return text.replace(/\r\n?/g, '\n').replace(/\n[ \t]/g, '').split('\n');
}

// NAME;PARAM="may hold : and ;":value
function parseLine(line) {
  const m = line.match(/^((?:[^:"]|"[^"]*")+):(.*)$/s);
  const parts = m?.[1].match(/(?:[^;"]|"[^"]*")+/g);
  if (!parts) return null;
  const [name, ...rawParams] = parts;
  const params = Object.fromEntries(rawParams.map((p) => {
    const i = p.indexOf('=');
    return [p.slice(0, i).toUpperCase(), p.slice(i + 1).replace(/^"|"$/g, '')];
  }));
  return { name: name.toUpperCase(), params, value: m[2] };
}

const words = (s) => s.slice(0, MAX_TEXT).replace(/\\([\\;,nN])/g, (_, c) => (c === 'n' || c === 'N' ? '\n' : c));

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
const TAGS = /<\/?(?:a|b|i|u|p|em|hr|ul|ol|li|h[1-6]|div|span|font|strong|small|table|tbody|thead|t[rdh]|html|head|body|meta)(?=[\s>/])[^<>]*>/gi;
// Calendars often send HTML in descriptions. Keep the words and line breaks only.
function plain(s) {
  return s.replace(/<(?:br|\/p|\/div|\/li)(?=[\s>/])[^<>]*>/gi, '\n').replace(TAGS, '')
    .replace(/&(?:#(\d+)|(\w+));/g, (all, n, name) => (n ? String.fromCodePoint(Math.min(+n, 0x10ffff)) : ENTITIES[name] ?? all))
    .replace(/\n{3,}/g, '\n\n').trim();
}

// ---------- time zones ----------
const wallMs = (c) => Date.UTC(c.y, c.m, c.d, c.h, c.mi, c.s);
function fromWallMs(ms) {
  const d = new Date(ms);
  return { y: d.getUTCFullYear(), m: d.getUTCMonth(), d: d.getUTCDate(), h: d.getUTCHours(), mi: d.getUTCMinutes(), s: d.getUTCSeconds() };
}
const addDays = (c, n) => fromWallMs(wallMs(c) + n * DAY);
const dow = (c) => new Date(wallMs(c)).getUTCDay();

const formats = new Map();   // zone name -> formatter, or null for a name this computer doesn't know
function formatFor(tz) {
  if (!formats.has(tz)) {
    let f = null;
    try {
      f = new Intl.DateTimeFormat('en-US', {
        timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
      });
    } catch { /* not a zone name, such as Outlook's "Pacific Standard Time" */ }
    formats.set(tz, f);
  }
  return formats.get(tz);
}
function offsetAt(utcMs, format) {
  const p = Object.fromEntries(format.formatToParts(new Date(utcMs)).map((x) => [x.type, Number(x.value)]));
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(utcMs / 1000) * 1000;
}

// The file's own rules for a zone (VTIMEZONE), used when its name is not a known one.
function offsetFromRules(rules, c) {
  const at = wallMs(c);
  let best = null;
  for (const r of rules) {
    let onset = wallMs(r.start.c);
    if (onset > at) continue;
    if (r.rule) {
      const until = r.rule.UNTIL ? wallMs(parseDate({ value: r.rule.UNTIL, params: {} })?.c ?? c) : Infinity;
      for (const y of [c.y - 1, c.y]) {
        for (const d of daysInMonth(y, Number(r.rule.BYMONTH || r.start.c.m + 1) - 1, r.rule, r.start.c.d)) {
          const t = wallMs({ ...r.start.c, y, m: Number(r.rule.BYMONTH || r.start.c.m + 1) - 1, d });
          if (t <= at && t <= until && t > onset) onset = t;
        }
      }
    }
    if (!best || onset > best.onset) best = { onset, offset: r.to };
  }
  return best ? best.offset : rules[0].from;
}

// Wall-clock time in `tz` (in `home` when tz is null or unknown, or this computer's zone without one) -> UTC ms. A time that happens twice when clocks go back is
// the first one; a time skipped when they go forward moves on by the skipped hour.
function wallToUtc(c, tz, zones, home) {
  const wall = wallMs(c);
  const rules = tz && !formatFor(tz) && zones.get(tz);
  if (rules?.length) return wall - offsetFromRules(rules, c);
  const format = (tz && formatFor(tz)) || (home && formatFor(home));
  if (!format) return new Date(c.y, c.m, c.d, c.h, c.mi, c.s).getTime();
  const before = offsetAt(wall - DAY, format);
  const first = wall - before;
  if (offsetAt(first, format) === before) return first;
  const after = offsetAt(wall + DAY, format);
  return offsetAt(wall - after, format) === after ? wall - after : first;
}

function parseDate(prop) {
  const m = prop.value.trim().match(/^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?(Z)?)?$/);
  if (!m) return null;
  const c = { y: +m[1], m: +m[2] - 1, d: +m[3], h: +(m[4] || 0), mi: +(m[5] || 0), s: +(m[6] || 0) };
  const allDay = !m[4];
  return { c, allDay, tz: allDay ? null : m[7] ? 'UTC' : prop.params.TZID || null };
}
const dateKey = (c) => new Date(wallMs(c)).toISOString().slice(0, 10);
// Local midnight of a YYYY-MM-DD date. All-day events carry dates, so they stay on their day in any time zone.
export function localDay(key) {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y, m - 1, d).getTime();
}

function parseOffset(s) {
  const m = s.trim().match(/^([+-])(\d{2})(\d{2})(\d{2})?$/);
  return m ? (m[1] === '-' ? -1 : 1) * ((+m[2] * 60 + +m[3]) * 60 + +(m[4] || 0)) * 1000 : 0;
}
function parseDuration(s) {
  const m = (s || '').match(/^([+-])?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/);
  if (!m || m[1] === '-') return null;
  return ((+(m[2] || 0) * 7 + +(m[3] || 0)) * 86_400 + +(m[4] || 0) * 3600 + +(m[5] || 0) * 60 + +(m[6] || 0)) * 1000;
}

// ---------- recurrence ----------
function parseRule(s) {
  return Object.fromEntries(s.split(';').map((kv) => kv.split('=')).map(([k, v = '']) => [k.toUpperCase(), [...new Set(v.toUpperCase().split(','))].slice(0, MAX_LIST).join(',')]));
}
// The numbers in a list, or null when it has none, as if the list weren't there.
const numbers = (s) => { const all = (s || '').split(',').filter(Boolean).map(Number).filter(Number.isFinite); return all.length ? all : null; };

// The days of one month a monthly or yearly rule falls on, in order.
function daysInMonth(y, m, rule, fallback) {
  const count = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  const byMonthDay = numbers(rule.BYMONTHDAY)?.map((d) => (d < 0 ? count + d + 1 : d));
  let days = byMonthDay ?? (rule.BYDAY ? null : [fallback]);
  if (rule.BYDAY) {
    const hits = rule.BYDAY.split(',').flatMap((spec) => {
      const nth = parseInt(spec, 10) || 0;
      const first = 1 + ((WEEKDAYS.indexOf(spec.slice(-2)) - new Date(Date.UTC(y, m, 1)).getUTCDay() + 7) % 7);
      const all = [];
      for (let d = first; d <= count; d += 7) all.push(d);
      return nth ? [all.at(nth > 0 ? nth - 1 : nth)].filter((d) => d && Math.abs(nth) <= all.length) : all;
    });
    days = days ? days.filter((d) => hits.includes(d)) : hits;
  }
  days = [...new Set(days)].filter((d) => d >= 1 && d <= count).sort((a, b) => a - b);
  const pos = numbers(rule.BYSETPOS);
  return pos ? days.filter((_, i) => pos.includes(i + 1) || pos.includes(i - days.length)) : days;
}

// Every wall-clock day a rule lands on, in order, forever. The caller stops at the end of its window. Repeats before
// `from` (wall-clock ms) may be left out. An interval that makes no sense counts as 1.
function* occurrences(c, rule, from) {
  const interval = Math.min(MAX_INTERVAL, Math.max(1, Math.floor(Number(rule.INTERVAL)) || 1));
  const skipped = (unit) => Math.max(0, Math.floor((from - wallMs(c)) / unit / interval) - 1) * interval;
  const byDay = rule.BYDAY?.split(',').map((d) => WEEKDAYS.indexOf(d.slice(-2)));
  const byMonth = numbers(rule.BYMONTH);
  const inMonth = (x) => !byMonth || byMonth.includes(x.m + 1);
  if (rule.FREQ === 'DAILY') {
    const byMonthDay = numbers(rule.BYMONTHDAY);
    for (let x = addDays(c, skipped(DAY)); ; x = addDays(x, interval)) {
      yield inMonth(x) && (!byDay || byDay.includes(dow(x))) && (!byMonthDay || byMonthDay.includes(x.d)) ? x : { ...x, skip: true };
    }
  }
  if (rule.FREQ === 'WEEKLY') {
    const wkst = Math.max(0, WEEKDAYS.indexOf(rule.WKST || 'MO'));
    const week = addDays(c, -((dow(c) - wkst + 7) % 7));
    const days = (byDay || [dow(c)]).map((d) => (d - wkst + 7) % 7).sort((a, b) => a - b);
    for (let w = skipped(7 * DAY); ; w += interval) {
      for (const i of days) {
        const x = addDays(week, w * 7 + i);
        yield inMonth(x) ? x : { ...x, skip: true };
      }
    }
  }
  if (rule.FREQ === 'MONTHLY' || rule.FREQ === 'YEARLY') {
    const yearly = rule.FREQ === 'YEARLY';
    for (let k = skipped((yearly ? 366 : 31) * DAY); ; k += interval) {
      const months = yearly ? (byMonth || [c.m + 1]).map((m) => m - 1).sort((a, b) => a - b) : [(c.m + k) % 12];
      const y = c.y + (yearly ? k : Math.floor((c.m + k) / 12));
      for (const m of months) {
        const days = yearly || !byMonth || byMonth.includes(m + 1) ? daysInMonth(y, m, rule, c.d) : [];
        for (const d of days) yield { ...c, y, m, d };
        if (!days.length) yield { ...c, y, m, d: 1, skip: true };
      }
    }
  }
  yield c;   // a rule we don't read (hourly and the like): show the event itself
}

// ---------- links ----------
export function safeUrl(s) {
  try {
    const u = new URL(String(s).trim());
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.href : '';
  } catch {
    return '';
  }
}

const MEETINGS = [
  ['Google Meet', /^meet\.google\.com$/, /^\/\w/],
  ['Zoom', /(^|\.)(zoom\.us|zoomgov\.com)$/, /^\/(j|my|w|wc|s)\//],
  ['Teams', /^teams\.(microsoft|live)\.com$/, /^\/(l\/meetup-join|meet)\//],
  ['Webex', /(^|\.)webex\.com$/, /^\/./],
  ['Whereby', /(^|\.)whereby\.com$/, /^\/./],
  ['GoTo Meeting', /(^|\.)(gotomeeting\.com|gotomeet\.me|goto\.com)$/, /^\/./],
  ['Jitsi', /^meet\.jit\.si$/, /^\/./],
  ['FaceTime', /^facetime\.apple\.com$/, /^\/join/],
  ['Slack', /^app\.slack\.com$/, /^\/huddle\//],
  ['RingCentral', /^(v|meetings)\.ringcentral\.com$/, /^\/./],
  ['Chime', /^(app\.)?chime\.aws$/, /^\/./],
  ['BlueJeans', /(^|\.)bluejeans\.com$/, /^\/./],
  ['Skype', /^join\.skype\.com$/, /^\/./],
  ['Discord', /^(www\.)?discord\.com$/, /^\/channels\//],
];
// The service a link joins ('Zoom'), or '' when it isn't a meeting.
export function meetingService(link) {
  const url = safeUrl(link);
  if (!url) return '';
  const { hostname, pathname } = new URL(url);
  return MEETINGS.find(([, host, path]) => host.test(hostname) && path.test(pathname))?.[0] || '';
}
function meetingLink(...texts) {
  for (const text of texts) {
    for (const [raw] of (text || '').replace(/&amp;/g, '&').matchAll(/https?:\/\/[^\s<>"]+/gi)) {
      let end = raw.length;
      while (').,;]'.includes(raw[end - 1])) end -= 1;   // the sentence around the link
      let url = raw.slice(0, end);
      // Outlook wraps links it has checked.
      if (/^https:\/\/[\w.]*safelinks\.protection\.outlook\.com\//i.test(url)) url = new URL(url).searchParams.get('url') || '';
      if (meetingService(url)) return safeUrl(url);
    }
  }
  return '';
}

// ---------- the file ----------
const LINKS = ['X-GOOGLE-CONFERENCE', 'CONFERENCE', 'X-MICROSOFT-SKYPETEAMSMEETINGURL', 'X-MICROSOFT-ONLINEMEETINGEXTERNALLINK'];

function readFile(text) {
  const events = [];
  const zones = new Map();
  const stack = [];
  let cur = null;
  let zone = null;
  let rule = null;
  for (const line of unfold(text)) {
    const p = parseLine(line);
    if (!p) continue;
    const kind = p.value.trim().toUpperCase();
    if (p.name === 'BEGIN') {
      stack.push(kind);
      if (kind === 'VEVENT') cur = { exdates: [], rdates: [], links: [] };
      if (kind === 'VTIMEZONE') zone = { rules: [] };
      if (zone && (kind === 'STANDARD' || kind === 'DAYLIGHT')) rule = { from: 0, to: 0 };
      continue;
    }
    if (p.name === 'END') {
      stack.pop();
      if (kind === 'VEVENT' && cur) { events.push(cur); cur = null; }
      if (kind === 'VTIMEZONE' && zone) { if (zone.id) zones.set(zone.id, zone.rules); zone = null; }
      if (rule && (kind === 'STANDARD' || kind === 'DAYLIGHT')) { if (rule.start) zone.rules.push(rule); rule = null; }
      continue;
    }
    const inside = stack.at(-1);   // an alarm inside an event has its own description and duration
    if (inside === 'VEVENT' && cur) {
      if (p.name === 'DTSTART') cur.start = parseDate(p);
      else if (p.name === 'DTEND') cur.end = parseDate(p);
      else if (p.name === 'DURATION') cur.duration = parseDuration(p.value.trim());
      else if (p.name === 'SUMMARY') cur.title = words(p.value).trim();
      else if (p.name === 'LOCATION') cur.location = words(p.value).trim();
      else if (p.name === 'DESCRIPTION') cur.notes = words(p.value);
      else if (p.name === 'UID') cur.uid = p.value;
      else if (p.name === 'RRULE') cur.rule = parseRule(p.value);
      else if (p.name === 'STATUS') cur.cancelled = kind === 'CANCELLED';
      else if (p.name === 'TRANSP') cur.free = kind === 'TRANSPARENT';
      else if (p.name === 'RECURRENCE-ID') cur.recurrenceId = parseDate(p);
      else if (p.name === 'EXDATE' || p.name === 'RDATE') {
        const dates = p.value.split(',').map((v) => parseDate({ value: v, params: p.params })).filter(Boolean);
        cur[p.name === 'EXDATE' ? 'exdates' : 'rdates'].push(...dates);
      } else if (p.name === 'URL') cur.url = safeUrl(p.value);
      else if (LINKS.includes(p.name)) cur.links.push(p.value);
    } else if (rule) {
      if (p.name === 'DTSTART') rule.start = parseDate(p);
      else if (p.name === 'TZOFFSETFROM') rule.from = parseOffset(p.value);
      else if (p.name === 'TZOFFSETTO') rule.to = parseOffset(p.value);
      else if (p.name === 'RRULE') rule.rule = parseRule(p.value);
    } else if (zone && p.name === 'TZID') zone.id = p.value.trim();
  }
  return { events, zones };
}

// Parse an .ics document into the events between fromMs and toMs, repeats written out, in order. Each is
//   { id, title, start, end, allDay, location, link, calendar, notes, url, free }
// start and end are UTC ms (end not included). All-day events also have day and endDay, as YYYY-MM-DD with endDay not
// included. link joins a meeting, url is the event's own page, free means it doesn't take up the time.
// timeZone is the person's zone ('America/New_York'), where their days begin and times without a zone happen. Leave it
// out where the code runs on their own computer.
export function parseICS(text, { fromMs = Date.now() - DAY, toMs = Date.now() + 7 * DAY, calendar = '', timeZone } = {}) {
  const { events, zones } = readFile(text);
  const utc = (c, tz) => wallToUtc(c, tz, zones, timeZone);
  const toUtc = (p) => utc(p.c, p.tz);
  const out = [];
  let steps = 0;
  // Zone sums are slow, so they are only done for times that can be in the window.
  const length = (e) => Math.max(0, e.end ? wallMs(e.end.c) - wallMs(e.start.c) : e.duration || 0);
  const near = (c, len) => { const wall = wallMs(c); return wall >= fromMs - 2 * DAY - len && wall <= toMs + 2 * DAY; };

  function push(e, c) {
    if (out.length >= MAX_EVENTS || !near(c, length(e))) return;
    const { tz, allDay } = e.start;
    const start = utc(c, tz);
    let end;
    let dates;
    if (allDay) {
      const days = Math.max(1, Math.round((e.end ? wallMs(e.end.c) - wallMs(e.start.c) : e.duration ?? DAY) / DAY));
      const last = addDays(c, Math.min(days, 36_500));
      dates = { day: dateKey(c), endDay: dateKey(last) };
      end = utc(last);
    } else if (e.end && e.end.tz === tz) {
      // Same zone at both ends: 11 PM to 7 AM stays that, also on a night when the clocks change.
      end = utc(fromWallMs(wallMs(c) + wallMs(e.end.c) - wallMs(e.start.c)), tz);
    } else end = start + (e.end ? toUtc(e.end) - toUtc(e.start) : e.duration ?? 0);
    end = Math.max(start, end);
    if (end < fromMs || start > toMs) return;
    e.read ??= { link: meetingLink(...e.links, e.url, e.location, e.notes), notes: plain(e.notes || '').slice(0, NOTES_MAX) };   // once for all its repeats
    out.push({
      id: `${e.uid || e.title || ''}|${dates?.day ?? start}`,
      title: e.title || '(No title)', start, end, allDay, ...dates,
      location: e.location || '', ...e.read, calendar, url: e.url || '', free: !!e.free,
    });
  }

  // A changed instance (RECURRENCE-ID) stands on its own and takes the place of the one the rule makes. It can also
  // arrive without its series, when someone is invited to a single meeting of it.
  const changed = new Map();
  for (const e of events) if (e.recurrenceId && e.start) changed.set(`${e.uid}|${toUtc(e.recurrenceId)}`, e);
  for (const e of changed.values()) if (!e.cancelled) push(e, e.start.c);

  for (const e of events) {
    if (!e.start || e.recurrenceId || e.cancelled) continue;
    const { c: first, tz } = e.start;
    const len = length(e);
    const gone = new Set(e.exdates.filter((p) => near(p.c, len)).slice(0, MAX_EVENTS).map(toUtc));
    const add = (c) => {
      if (!near(c, len)) return;
      const t = utc(c, tz);
      if (!gone.has(t) && !changed.has(`${e.uid}|${t}`)) push(e, c);
    };
    for (const r of e.rdates.slice(0, MAX_EVENTS)) if (r.tz === tz) add(r.c);
    if (!e.rule) { add(first); continue; }
    const until = e.rule.UNTIL ? parseDate({ value: e.rule.UNTIL, params: {} }) : null;
    // A date alone means through that day; both ends compare as instants.
    const last = until ? utc(until.allDay ? { ...until.c, h: 23, mi: 59, s: 59 } : until.c, until.tz || tz) : Infinity;
    const count = Number(e.rule.COUNT) >= 1 ? Number(e.rule.COUNT) : Infinity;   // one that makes no sense is no limit
    // Repeats from before the window only matter when they are counted.
    const from = count === Infinity ? fromMs - 2 * DAY - len : 0;
    const stop = Math.min(steps + MAX_STEPS, MAX_FILE_STEPS);
    let n = 0;
    for (const c of occurrences(first, e.rule, from)) {
      if (++steps > stop || out.length >= MAX_EVENTS) break;
      const wall = wallMs(c);
      if (wall > toMs + 2 * DAY || wall > last + 2 * DAY) break;
      if (c.skip || wall < wallMs(first)) continue;
      if (++n > count) break;
      if (!near(c, len)) continue;
      if (utc(c, tz) > last) break;
      add(c);
    }
  }
  return out.sort((a, b) => a.start - b.start || b.end - a.end);
}
