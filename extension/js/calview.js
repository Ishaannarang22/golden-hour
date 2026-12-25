// The pieces every calendar view is made of: rows, the next event, the day and week timeline, the month, event details.
// Event text only ever goes in as text, and links only as http or https (safeUrl).
import { settings, saveSettings, emit } from './store.js';
import { h, iconEl } from './ui.js';
import { meetingService, safeUrl } from './ics.js';
import { calendarState, colorOf, events } from './events.js';
import {
  MIN, HOUR, bars, busyUntil, countdown, dayDiff, dayStart, freeGaps, headline, hourRange, isLong, isNow, isPast, lanes, monthDays, onDay, plan, segment, span, weekStart,
} from './dayplan.js';

const JOIN_SOON = 15 * MIN;
export const firstWeekday = weekStart(navigator.language);

// ---------- one clock for all of it ----------
// live(el, fn): fn runs now and on every minute while el is on the page, and every second while it returns true.
// onMinute(fn): for views that check whether something moved on. Nothing runs while the tab is hidden.
const living = new Set();
const minutely = new Set();
let timer;
let minute = 0;
export function tick() {
  clearTimeout(timer);
  if (document.hidden) return;
  const now = Date.now();
  if (Math.floor(now / MIN) !== minute) {
    minute = Math.floor(now / MIN);
    minutely.forEach((fn) => fn(now));
  }
  let fast = false;
  for (const l of living) {
    if (l.el.isConnected) {
      l.shown = true;
      if (l.fn(now)) fast = true;
    } else if (l.shown || now - l.made > MIN) living.delete(l);   // gone, or made and never used
  }
  timer = setTimeout(tick, fast ? 1000 - (now % 1000) : MIN - (now % MIN));
}
document.addEventListener('visibilitychange', tick);
export function onMinute(fn) {
  minutely.add(fn);
  if (minutely.size === 1) { minute = Math.floor(Date.now() / MIN); tick(); }
}
export function live(el, fn) {
  living.add({ el, fn, made: Date.now() });
  return el;
}

// Puts nodes in a box only when they differ from what it shows, and keeps the focus on the same control.
// Live parts are empty until they are on the page, so a running countdown is not a difference.
export function paint(box, nodes) {
  const html = nodes.map((n) => n.outerHTML).join('');
  if (box.painted === html) return false;
  const key = box.contains(document.activeElement) && document.activeElement.dataset.k;
  box.painted = html;
  box.replaceChildren(...nodes);
  if (key) box.querySelector(`[data-k="${CSS.escape(key)}"]`)?.focus({ preventScroll: true });
  tick();
  return true;
}

// ---------- words ----------
const format = (opts) => new Intl.DateTimeFormat(undefined, opts);
const T12 = format({ hour: 'numeric', minute: '2-digit', hourCycle: 'h12' });
const T24 = format({ hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const DAY_LONG = format({ weekday: 'long', month: 'short', day: 'numeric' });
const WEEKDAY = format({ weekday: 'short' });
// 9 AM, 9:30 AM or 09:00
export const time = (ms) => (settings.clock24 ? T24.format(ms) : T12.format(ms).replace(/:00(?=\s?[AP]M)/i, ''));
function timeRange(e) {
  if (e.end === e.start) return time(e.start);
  const [a, b] = [time(e.start), time(e.end)];
  const half = /\s?[AP]M$/i;
  return `${a.match(half)?.[0] === b.match(half)?.[0] && dayDiff(e.end, e.start) === 0 ? a.replace(half, '') : a} to ${b}`;
}
export function dayName(ms) {
  return { 0: 'Today', 1: 'Tomorrow', '-1': 'Yesterday' }[dayDiff(ms, Date.now())] || DAY_LONG.format(ms);
}
export const dayTitle = (ms) => DAY_LONG.format(ms);
function when(e) {
  const last = dayStart(e.end - 1);
  const several = isLong(e) && last > dayStart(e.start);
  if (e.allDay) return several ? `${DAY_LONG.format(e.start)} to ${DAY_LONG.format(last)}` : `${DAY_LONG.format(e.start)}, all day`;
  return several ? `${DAY_LONG.format(e.start)}, ${time(e.start)} to ${DAY_LONG.format(e.end)}, ${time(e.end)}` : `${DAY_LONG.format(e.start)}, ${timeRange(e)}`;
}
const place = (e) => (/^https?:/i.test(e.location) ? '' : (e.location || '').split('\n')[0]);
// How far off an event is: 'in 12 min', '4:32', 'Mon 9 AM'
function until(e, now) {
  if (dayDiff(e.start, now) > 1) return `${WEEKDAY.format(e.start)} ${time(e.start)}`;
  const left = e.start - now;
  if (dayDiff(e.start, now) === 1 && left > 6 * HOUR) return `Tomorrow ${time(e.start)}`;
  return left < 10 * MIN ? countdown(left) : `in ${countdown(left)}`;
}
const isSoon = (ms) => ms < 10 * MIN;

// The state of the day in a few words, for the line under the date.
export function daySummary(day, now) {
  if (!calendarState().loadedAt) return '';
  const { timed, long } = onDay(events(), day);
  if (dayDiff(day, now) !== 0) {
    const n = timed.length + long.length;
    return n ? `${n} event${n > 1 ? 's' : ''}` : 'Nothing planned';
  }
  const free = busyUntil(events(), now);
  if (free) return `Busy until ${time(free)}`;
  const next = timed.find((e) => e.start > now && !e.free);
  if (next) return `Free until ${time(next.start)}`;
  return timed.length ? 'Nothing else today' : 'Nothing on today';
}

// ---------- pieces ----------
const tint = (e) => ({ '--cal': colorOf(e.calendar) });

export function joinButton(e, label = 'Join') {
  const service = meetingService(e.link);
  return service && h('a', {
    class: 'ev-join', href: safeUrl(e.link), target: '_blank', rel: 'noopener noreferrer', 'data-k': `join ${e.id}`,
    title: `Join on ${service}`, 'aria-label': `Join ${e.title} on ${service}`,
  }, label);
}
const joinSoon = (e, now) => !e.allDay && e.end > now && e.start - now <= JOIN_SOON && joinButton(e);
// The meeting to join now, for views that have no row for it.
export function joinNow(now) {
  const e = headline(events().filter((x) => x.link && x.end > now && x.start - now <= JOIN_SOON), now);
  return e && joinButton(e, `Join ${e.title}`);
}

const done = (el, e) => live(el, (now) => { el.style.setProperty('--done', Math.min(1, (now - e.start) / (e.end - e.start)).toFixed(4)); });
const progress = (e) => done(h('span', { class: 'ev-progress', 'aria-hidden': 'true' }, h('i')), e);
function liveText(cls, text) {
  const el = h('span', { class: cls });
  return live(el, (now) => {
    const [words, fast, soon] = text(now);
    if (el.textContent !== words) el.textContent = words;
    el.classList.toggle('soon', !!soon);
    return fast;
  });
}
const countTo = (e, cls) => liveText(cls, (now) => {
  const left = e.start - now;
  return [until(e, now), left > 0 && isSoon(left), isSoon(left)];
});
const timeLeft = (e, cls) => liveText(cls, (now) => [`${span(Math.ceil((e.end - now) / MIN) * MIN)} left`]);

function linked(text) {
  return text.split(/(https?:\/\/[^\s<>"]*[^\s<>".,;:!?)\]])/i).map((part, i) => {
    const url = i % 2 ? safeUrl(part) : '';
    return url ? h('a', { href: url, target: '_blank', rel: 'noopener noreferrer' }, part) : part;
  });
}
// Everything there is to know about an event.
export function details(e) {
  const page = safeUrl(e.url);
  return h('div', { class: 'ev-more' },
    h('p', { class: 'ev-when' }, when(e)),
    e.location && h('p', { class: 'ev-where' }, ...linked(e.location)),
    e.notes && h('p', { class: 'ev-notes', tabindex: '0' }, ...linked(e.notes)),
    h('div', { class: 'ev-acts' },
      joinButton(e), page && h('a', { class: 'ev-page', href: page, target: '_blank', rel: 'noopener noreferrer' }, 'Open event page'),
      h('span', { class: 'ev-cal' }, h('i', { class: 'dot', style: tint(e) }), e.calendar)));
}

// One event as a list item. Click it to open its details in place. `rich` adds the end time and place under the title.
function row(e, { now, rich, day = dayStart(now), opened, redraw }) {
  const on = !isLong(e) && isNow(e, now);
  const open = opened.has(e.id);
  const days = isLong(e) ? dayDiff(e.end - 1, e.start) + 1 : 1;
  const clock = isLong(e) ? 'All day' : e.start < day ? `to ${time(e.end)}` : time(e.start);
  const sub = rich && !open && [e.end > e.start && `until ${time(e.end)}`, place(e)].filter(Boolean).join(', ');
  const join = !open && joinSoon(e, now);   // the details have their own
  return h('li', { class: `ev${on ? ' on' : ''}${isPast(e, now) ? ' past' : ''}${rich ? ' rich' : ''}${open ? ' open' : ''}`, style: tint(e) },
    h('button', {
      class: 'ev-row', 'data-k': e.id, 'aria-expanded': String(open), title: open ? null : e.title,
      onclick: () => { if (open) opened.delete(e.id); else { opened.clear(); opened.add(e.id); } redraw(); },
    },
    h('span', { class: 'ev-time' }, clock),
    h('span', { class: 'ev-mid' }, h('span', { class: 'ev-title' }, e.title), sub && h('span', { class: 'ev-sub' }, sub),
      on && rich && h('span', { class: 'ev-run' }, progress(e), timeLeft(e, 'ev-in')))),
    h('div', { class: 'ev-side' },
      join,
      days > 1 ? h('span', { class: 'ev-in' }, `day ${dayDiff(day, e.start) + 1} of ${days}`)
        : rich && !on && !join && countTo(e, 'ev-in')),
    open && details(e));
}
const heading = (text) => h('li', { class: 'ev-head', role: 'heading', 'aria-level': '3' }, text);
const gapRow = (g) => h('li', { class: 'ev-gap', style: { '--long': Math.min(1, (g.to - g.from) / (4 * HOUR)).toFixed(2) } }, `${span(g.to - g.from)} free`);

// A day as a list. Today comes in parts (now, next, later) with the free time in between; `fill` adds the days after
// it until there are that many rows. `opened` is the view's own Set of open rows, `redraw` draws it again. An empty day
// is an empty list: daySummary has the words for it.
export function dayList(day, now, { opened, redraw, fill = 0 }) {
  const today = dayDiff(day, now) === 0;
  const { long, timed } = onDay(events(), day);
  const opts = { now, day, opened, redraw };
  const p = today ? plan(timed, now) : { past: [], now: [], next: [], later: timed };
  const ahead = [...p.now, ...p.next, ...p.later];
  const gaps = freeGaps(timed, today ? now : timed[0]?.start ?? day, Math.max(day, ...timed.map((e) => e.end)));
  const part = (title, list, rich) => list.flatMap((e, n) => {
    const i = gaps.findIndex((g) => g.to === e.start && (g.from > now || !today));
    return [i >= 0 && gapRow(gaps.splice(i, 1)[0]), title && n === 0 && heading(title), row(e, { ...opts, rich })];
  });
  const showPast = opened.has('past');
  const out = [
    ...long.map((e) => row(e, opts)),
    p.past.length && h('li', { class: 'ev-fold' }, h('button', {
      'data-k': 'past', 'aria-expanded': String(showPast), onclick: () => { if (showPast) opened.delete('past'); else opened.add('past'); redraw(); },
    }, `${p.past.length} earlier`, iconEl('next'))),
    ...(showPast ? p.past.map((e) => row(e, opts)) : []),
    ...part('Now', p.now, true), ...part('Next', p.next, true), ...part(today && 'Later', p.later, false),
  ];
  let rows = long.length + ahead.length;
  for (let n = 1; n <= 7 && rows < fill; n++) {
    const d = dayStart(day, n);
    // An event that runs on from the day before was listed there.
    const more = onDay(events(), d);
    const fresh = [...more.long, ...more.timed].filter((e) => e.start >= d);
    if (fresh.length) out.push(heading(dayName(d)), ...fresh.map((e) => row(e, { ...opts, day: d })));
    rows += fresh.length;
  }
  return out.filter(Boolean);
}

// The one event that matters most right now, large. Null when the week ahead is empty.
export function nextUp(now) {
  const soon = events().filter((e) => e.end > now && e.start < dayStart(now, 8));
  const e = headline(soon, now);
  if (!e) return null;
  const on = isNow(e, now);
  const then = soon.find((x) => !isLong(x) && x.start > now && x !== e && dayDiff(x.start, now) === 0);
  return h('div', { class: `nu${on ? ' on' : ''}`, style: tint(e) },
    on ? timeLeft(e, 'nu-count') : countTo(e, 'nu-count'),
    h('div', { class: 'nu-line' }, h('div', { class: 'nu-title', title: e.title }, e.title), joinSoon(e, now)),
    on && progress(e),
    h('div', { class: 'nu-sub' }, [timeRange(e), place(e)].filter(Boolean).join(', ')),
    then && h('div', { class: 'nu-then' }, `Then ${then.title} at ${time(then.start)}`));
}
// The same event in words, for the tile: [big, small].
export function nextWords(now) {
  const e = headline(events().filter((x) => x.end > now && x.start < dayStart(now, 7)), now);
  if (!e) return null;
  const big = isNow(e, now) ? 'now' : dayDiff(e.start, now) > 0 && e.start - now > 6 * HOUR ? WEEKDAY.format(e.start) : countdown(e.start - now);
  return { e, big, fast: e.start > now && isSoon(e.start - now) };
}

// ---------- day and week timeline ----------
// Days next to each other on one scale of hours, all-day events across the top, a line for the present.
export function timeline(first, n, now, { onOpen, onDay: pickDay }) {
  const days = Array.from({ length: n }, (_, i) => dayStart(first, i));
  const segs = days.map((d) => onDay(events(), d).timed.map((e) => segment(e, d)));
  const todayAt = days.findIndex((d) => dayDiff(d, now) === 0);
  const clock = (ms) => { const d = new Date(ms); return d.getHours() * 60 + d.getMinutes(); };
  const [h0, h1] = hourRange(segs.flat(), todayAt >= 0 ? clock(now) : null);
  const long = bars(events(), first, n);
  const block = (e, cls, style, extra) => h('button', {
    class: `${cls}${isPast(e, now) ? ' past' : ''}${!isLong(e) && isNow(e, now) ? ' on' : ''}${e.free ? ' free' : ''}`, style: { ...tint(e), ...style }, 'data-k': `${cls} ${e.id}`,
    title: `${e.title}, ${isLong(e) ? when(e) : timeRange(e)}`, 'aria-label': `${e.title}, ${when(e)}, ${e.calendar}`, 'aria-haspopup': 'dialog', onclick: (ev) => onOpen(e, ev.currentTarget),
  }, ...extra);
  const at = (m) => ({ '--at': (m / 60 - h0).toFixed(3) });
  // The present moves by itself; the hours only change with the events.
  const nowLine = (cls, ...inner) => {
    const el = h('div', { class: cls, 'aria-hidden': 'true' }, ...inner);
    return live(el, (t) => { el.style.setProperty('--at', (clock(t) / 60 - h0).toFixed(3)); });
  };
  const hours = Array.from({ length: h1 - h0 + 1 }, (_, i) => h('span', { style: { '--at': i } }, hourName(h0 + i)));
  const nowLabel = liveText('', (t) => {
    hours.forEach((el, i) => el.classList.toggle('near', Math.abs(clock(t) / 60 - h0 - i) < 0.3));   // makes room for the time now
    return [time(t).replace(/\s?[AP]M$/i, '')];
  });
  return h('div', { class: `tl${n > 1 ? ' many' : ''}`, style: { '--n': n, '--hours': h1 - h0 } },
    n > 1 && h('div', { class: 'tl-days' }, ...days.map((d, i) => h('button', {
      class: `tl-day${i === todayAt ? ' today' : ''}`, 'data-k': `day ${d}`, 'aria-label': `${dayTitle(d)}, ${daySummary(d, now)}`, 'aria-current': i === todayAt ? 'date' : null, onclick: () => pickDay(d),
    }, WEEKDAY.format(d), h('b', {}, new Date(d).getDate())))),
    long.length > 0 && h('div', { class: 'tl-long' }, ...long.map((b) => block(b.e, 'tl-bar', { gridColumn: `${b.col + 1} / span ${b.span}`, gridRow: b.row + 1 },
      [h('span', {}, b.e.title)]))),
    h('div', { class: 'tl-scroll', tabindex: '-1' },
      h('div', { class: 'tl-grid' },
        h('div', { class: 'tl-hours', 'aria-hidden': 'true' }, ...hours),
        ...segs.map((list, i) => h('div', { class: 'tl-col', role: 'group', 'aria-label': dayTitle(days[i]) },
          i === todayAt && nowLine('tl-now'),
          ...lanes(list, 25).map((s) => {
            const el = block(s.e, 'tl-ev', { ...at(s.from), '--len': ((s.to - s.from) / 60).toFixed(3), '--col': s.col, '--cols': s.cols, '--span': s.span },
              [h('span', { class: 'tl-in' }, h('span', { class: 'tl-title' }, s.e.title), h('span', { class: 'tl-time' }, n > 1 ? time(s.e.start) : timeRange(s.e)),
                place(s.e) && h('span', { class: 'tl-place' }, place(s.e)))]);
            return isNow(s.e, now) ? done(el, s.e) : el;
          }))),
        todayAt >= 0 && nowLine('tl-clock', nowLabel))));
}
const hourName = (n) => (settings.clock24 ? T24 : T12).format(new Date(2026, 0, 1, n)).replace(/:00(?=\s?[AP]M)/i, '');

// ---------- month ----------
// A month to pick a day from, with a dot per calendar on busy days. Arrow keys move by day and week, Page Up and Page
// Down by month. `get()` is the day shown now, `pick(day)` is called with another.
export function monthPicker({ get, pick, needs }) {
  const title = h('div', { class: 'mo-title', 'aria-live': 'polite' });
  const grid = h('div', { class: 'mo-grid', role: 'group', 'aria-label': 'Days' });
  const nav = (icon, label, n) => h('button', { class: 'icon-btn', title: label, 'aria-label': label, onclick: () => show(shift(shown, n)) }, iconEl(icon));
  const back = h('button', { class: 'cal-today', onclick: () => { show(Date.now()); pick(dayStart(Date.now())); } }, 'Today');
  const el = h('div', { class: 'mo' }, h('div', { class: 'mo-top' }, title, back, nav('prev', 'Previous month', -1), nav('next', 'Next month', 1)),
    h('div', { class: 'mo-week', 'aria-hidden': 'true' }, ...Array.from({ length: 7 }, (_, i) => h('span', {}, format({ weekday: 'narrow' }).format(new Date(2026, 1, 1 + firstWeekday + i))))), grid);
  let shown = get();
  let focus = get();
  // The same day another month, or its last day when that month is shorter.
  function shift(ms, n) {
    const d = new Date(ms);
    return new Date(d.getFullYear(), d.getMonth() + n, Math.min(d.getDate(), new Date(d.getFullYear(), d.getMonth() + n + 1, 0).getDate())).getTime();
  }
  function show(ms) {
    shown = focus = dayStart(ms);
    render();
  }
  function render() {
    const now = Date.now();
    const days = monthDays(shown, firstWeekday);
    needs(days[0], dayStart(days.at(-1), 1));
    title.textContent = format({ month: 'long', year: 'numeric' }).format(shown);
    back.hidden = dayDiff(get(), now) === 0 && new Date(shown).getMonth() === new Date(now).getMonth();
    const held = grid.contains(document.activeElement);
    grid.replaceChildren(...days.map((d) => {
      const { long, timed } = onDay(events(), d);
      const all = [...long, ...timed];
      const dots = [...new Set(all.map((e) => e.calendar))].slice(0, 3);
      return h('button', {
        class: `mo-day${new Date(d).getMonth() === new Date(shown).getMonth() ? '' : ' out'}${dayDiff(d, now) === 0 ? ' today' : ''}`, 'data-day': d,
        tabindex: d === focus ? '0' : '-1', 'aria-pressed': String(d === get()), 'aria-current': dayDiff(d, now) === 0 ? 'date' : null,
        'aria-label': `${dayTitle(d)}, ${all.length ? `${all.length} event${all.length > 1 ? 's' : ''}` : 'free'}`, onclick: () => { focus = d; pick(d); },
      }, h('span', {}, new Date(d).getDate()), h('span', { class: 'mo-dots' }, ...dots.map((c) => h('i', { style: { '--cal': colorOf(c) } }))));
    }));
    if (held) focusDay();
  }
  const focusDay = () => grid.querySelector('[tabindex="0"]')?.focus({ preventScroll: true });
  grid.addEventListener('keydown', (e) => {
    const move = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[e.key];
    const month = { PageUp: -1, PageDown: 1 }[e.key];
    if (!move && !month) return;
    e.preventDefault();
    show(move ? dayStart(focus, move) : shift(focus, month));
    focusDay();
  });
  return { el, render, show, focusDay };
}

// ---------- when there is nothing to draw ----------
export function connectForm() {
  const name = h('input', { class: 'field', placeholder: 'Name (e.g. Work)', 'aria-label': 'Calendar name' });
  const url = h('input', { class: 'field', placeholder: 'Secret iCal address (.ics)', 'aria-label': 'Secret iCal address' });
  return h('div', { class: 'cal-connect' },
    h('p', {}, 'Connect a calendar to see your day here.'),
    h('details', {}, h('summary', {}, 'Google Calendar'),
      h('p', {}, 'Open Google Calendar settings, pick your calendar, then copy "Secret address in iCal format".')),
    h('details', {}, h('summary', {}, 'Outlook Calendar'),
      h('p', {}, 'Outlook settings > Calendar > Shared calendars > Publish a calendar, then copy the ICS link.')),
    h('form', {
      class: 'stack',
      onsubmit: (e) => { e.preventDefault(); if (url.value.trim()) addCalendar(name.value, url.value); },
    }, name, url, h('button', { class: 'btn primary', type: 'submit' }, 'Connect')));
}
export function addCalendar(name, url) {
  settings.calendar.sources.push({ name: name.trim() || 'Calendar', url: url.trim() });
  saveSettings();
  emit('calendar-sources');
}
// What went wrong, if something did, and how to fix it.
export function troubles(openSettings) {
  const { failed, loadedAt, connected } = calendarState();
  if (!connected) return [];
  if (failed.length) {
    return [h('p', { class: 'cal-note', role: 'status' }, `${failed.join(' and ')} did not load. `,
      h('button', { 'data-k': 'fix', onclick: () => openSettings('calendar') }, 'Check the link'))];
  }
  return loadedAt ? [] : [h('p', { class: 'cal-note', role: 'status' }, navigator.onLine ? 'Loading your calendar…' : 'You are offline. Your calendar loads when you are back.')];
}
