// Routine times in plain words: a 5-field cron ("30 7 * * 1-5") becomes "Weekdays at 7:30 AM".
// Pure, so Node can test it; Settings and onboarding use it to show the routine an agent keeps.

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

// The values one field allows, in order. Same syntax the bridge accepts: * , - and /.
function field(spec, min, max) {
  const out = new Set();
  for (const part of spec.split(',')) {
    const [range, stepStr] = part.split('/');
    const step = Number(stepStr || 1);
    let [a, b] = range === '*' ? [min, max] : range.split('-').map(Number);
    if (b === undefined) b = stepStr ? max : a;
    if ([a, b, step].some((n) => !Number.isInteger(n)) || a < min || b > max || a > b || step < 1) throw new Error('bad field');
    for (let v = a; v <= b; v += step) out.add(v);
  }
  return [...out].sort((x, y) => x - y);
}

const list = (words) => (words.length < 2 ? words.join('') : `${words.slice(0, -1).join(', ')} and ${words.at(-1)}`);
const ordinal = (n) => `${n}${[11, 12, 13].includes(n % 100) ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] || 'th'}`;
// Evenly spaced values: the gap between them, or 0.
const stepOf = (v) => (v.length > 1 && v.every((x, i) => !i || x - v[i - 1] === v[1] - v[0]) ? v[1] - v[0] : 0);

export function clockWords(hour, minute, clock24 = false) {
  const mm = String(minute).padStart(2, '0');
  return clock24 ? `${String(hour).padStart(2, '0')}:${mm}` : `${hour % 12 || 12}:${mm} ${hour < 12 ? 'AM' : 'PM'}`;
}

// "Weekdays", "Mondays and Thursdays", "Friday to Sunday". Empty for every day.
function dayWords(dow) {
  if (dow.length === 7) return '';
  if (dow.join() === '1,2,3,4,5') return 'Weekdays';
  if (dow.join() === '0,6') return 'Weekends';
  const start = dow.find((d) => !dow.includes((d + 6) % 7));
  const run = dow.length >= 3 && dow.filter((d) => !dow.includes((d + 1) % 7)).length === 1;
  if (run) return `${DAYS[start]} to ${DAYS[(start + dow.length - 1) % 7]}`;
  return list([...dow].sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7)).map((d) => `${DAYS[d]}s`));   // Monday first
}

// "at 7:30 AM", "every hour from 9:00 AM to 5:00 PM", "every 15 minutes". Null when it can't be said simply.
function timeWords(min, hour, clock24) {
  const t = (hr, m) => clockWords(hr, m, clock24);
  const allHours = hour.length === 24;
  const span = (m0, m1) => (allHours ? '' : ` from ${t(hour[0], m0)} to ${t(hour.at(-1), m1)}`);
  const hourStep = stepOf(hour);
  if (min.length === 1) {
    const m = min[0];
    const every = (n) => `every ${n === 1 ? 'hour' : `${n} hours`}`;
    const past = m ? ` at :${String(m).padStart(2, '0')}` : '';
    if (hour.length <= 4 && !(hourStep === 1 && hour.length >= 3)) return `at ${list(hour.map((hr) => t(hr, m)))}`;
    if (hourStep && 24 % hourStep === 0 && hour.length === 24 / hourStep) return every(hourStep) + past;   // round the clock
    if (hourStep) return every(hourStep) + span(m, m);
    return null;
  }
  const minStep = stepOf(min);
  const fillsHour = minStep && 60 % minStep === 0 && min[0] < minStep && min.length === 60 / minStep;
  if (hour.length * min.length <= 4) return `at ${list(hour.flatMap((hr) => min.map((m) => t(hr, m))))}`;
  if (fillsHour && (hourStep === 1 || hour.length === 1)) return `every ${minStep === 1 ? 'minute' : `${minStep} minutes`}${span(min[0], min.at(-1))}`;
  return null;
}

function cap(s) { return s[0].toUpperCase() + s.slice(1); }

// For example "30 7 * * 1-5" -> "Weekdays at 7:30 AM". Anything it can't phrase comes back as the expression itself.
export function cronWords(when, { clock24 = false } = {}) {
  const raw = String(when ?? '').trim().replace(/\s+/g, ' ');
  const fallback = `On a custom schedule (${raw})`;
  const f = raw.split(' ');
  if (f.length !== 5) return fallback;
  let min, hour, dom, mon, dow;
  try {
    [min, hour, dom, mon] = [field(f[0], 0, 59), field(f[1], 0, 23), field(f[2], 1, 31), field(f[3], 1, 12)];
    dow = [...new Set(field(f[4], 0, 7).map((d) => d % 7))].sort((a, b) => a - b);   // 7 is Sunday too
  } catch { return fallback; }
  const domAny = f[2] === '*';
  const dowAny = f[4] === '*';
  if (!domAny && !dowAny) return fallback;   // cron runs on either one, which reads badly in words
  const time = timeWords(min, hour, clock24);
  if (!time) return fallback;
  const months = mon.length === 12 ? '' : list(mon.map((m) => MONTHS[m - 1]));
  let day;
  if (!domAny) {
    const dates = list(dom.map(ordinal));
    day = mon.length === 1 ? `On ${MONTHS[mon[0] - 1]} ${list(dom.map(String))}` : `On the ${dates} of ${months || 'every month'}`;
  } else {
    day = dayWords(dowAny ? [0, 1, 2, 3, 4, 5, 6] : dow);
    if (months) day = `${day || 'Every day'} in ${months}`;
  }
  if (!day) return cap(time.startsWith('at ') ? `every day ${time}` : time);
  return `${day}${time.startsWith('at ') ? ' ' : ', '}${time}`;
}

// When something happened, for "Checked in ..." lines: "9:10 AM" today, "yesterday at 9:10 AM",
// "Monday at 9:10 AM" this past week, else "Dec 3".
export function sinceWords(ms, { now = Date.now(), clock24 = false } = {}) {
  const d = new Date(ms);
  const midnight = new Date(now).setHours(0, 0, 0, 0);
  const days = Math.ceil((midnight - d.getTime()) / 86_400_000);
  const t = clockWords(d.getHours(), d.getMinutes(), clock24);
  if (d.getTime() >= midnight) return t;
  if (days <= 1) return `yesterday at ${t}`;
  if (days < 7) return `${DAYS[d.getDay()]} at ${t}`;
  return `${MONTHS[d.getMonth()].slice(0, 3)} ${d.getDate()}`;
}
