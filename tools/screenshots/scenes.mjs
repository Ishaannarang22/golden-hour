import { PHOTOS } from '../../extension/js/photos.js';

// The scenes of the store images. `storage`, `answers` and `then` run in the page, so each stands on its own.
const pinned = (photo, more = {}) => ({
  name: 'Sam', clock24: false, mantras: { enabled: false }, weather: { units: 'f', place: { name: 'San Francisco', lat: 37.77, lon: -122.42 } },
  photos: { pinned: photo, motion: false }, onboarding: { done: true }, tips: { footer: { done: true } }, ...more,
});
const storage = (settings, data = {}, more = {}) => {
  // Times in a scene's data are written as minutes from its own now.
  const fill = `const now = Date.now(); const iso = (min) => new Date(now + min * 60000).toISOString(); const day = (n = 0) => { const d = new Date(now + n * 86400000); return [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join('-'); };`;
  return `() => { ${fill}
    const revive = (v) => Array.isArray(v) ? v.map(revive) : v && typeof v === 'object' ? ('$iso' in v ? iso(v.$iso) : '$day' in v ? day(v.$day) : Object.fromEntries(Object.entries(v).map(([k, x]) => [k.startsWith('$day:') ? day(Number(k.slice(5))) : k, revive(x)]))) : v;
    return revive(${JSON.stringify({ 'gh.settings': settings, 'gh.data': { updatedAt: 1, ...data }, ...more })}); }`;
};
const $iso = (min) => ({ $iso: min });
const goal = (text) => ({ text, date: { $day: 0 }, done: false });
const task = (id, title, source = 'you') => ({ id, title, source, done: false, list: 'today', createdAt: 1 });
const card = (id, more) => ({ id, agent: 'Claude', createdAt: $iso(-30), updatedAt: $iso(-2), dismissible: true, ...more });
const focusLog = { '$day:0': 5400, '$day:-1': 7200, '$day:-2': 3600, '$day:-3': 9000 };

const forecast = (temp, code, isDay = 1) => `[/api\\.open-meteo\\.com\\/v1\\/forecast/, () => ({ current: { temperature_2m: ${temp}, apparent_temperature: ${temp - 1}, weather_code: ${code}, is_day: ${isDay}, wind_speed_10m: 6, relative_humidity_2m: 58 },
  daily: { time: [0, 1, 2, 3, 4].map((n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10)), weather_code: [1, 3, 61, 0, 2], temperature_2m_max: [66, 63, 58, 67, 65], temperature_2m_min: [50, 49, 47, 51, 50],
    precipitation_probability_max: [0, 10, 80, 0, 5], sunrise: ['2026-10-08T07:12'], sunset: ['2026-10-08T18:42'] } })]`;
// Events as [title, days from today, start, end, more lines], at local times.
const ics = (name, events) => `[/ical\\/${name}\\//, () => {
  const stamp = (n, hm) => { const d = new Date(Date.now() + n * 86400000); d.setHours(...hm.split(':').map(Number), 0, 0); return d.toISOString().replace(/[-:]|\\.\\d+/g, ''); };
  return ['BEGIN:VCALENDAR', ...${JSON.stringify(events)}.flatMap(([title, n, from, to, ...lines], i) => ['BEGIN:VEVENT', 'UID:${name}' + i, 'SUMMARY:' + title, 'DTSTART:' + stamp(n, from), 'DTEND:' + stamp(n, to), ...lines, 'END:VEVENT']), 'END:VCALENDAR'].join('\\r\\n');
}]`;
const calendar = (name, title, color) => ({ name: title, url: `https://calendar.google.com/calendar/ical/${name}/basic.ics`, color });
const answers = (...list) => `() => [${list.join(',\n')}]`;
const meet = 'URL:https://meet.google.com/abc-defg-hij';

// Two interfaces an agent might have made for Sam.
const TRIP = `<style>
  .art { display: block; width: 100%; height: 96px; margin: 2px 0 12px; overflow: visible; }
  .in { font: 800 27px/1.1 var(--gh-display); margin: 0 0 12px; }
  li { display: flex; gap: 10px; align-items: center; padding: 5px 0; color: var(--gh-ink-soft); } ul { margin: 0; padding: 0; list-style: none; }
  li i { width: 7px; height: 7px; border-radius: 50%; background: var(--gh-sage); flex: none; margin-left: 2px; } li.todo { color: var(--gh-ink); font-weight: 500; } li.todo i { background: none; box-shadow: 0 0 0 1.6px var(--gh-sun); }
</style><script>
gh.render((d) => html\`<svg class="art" viewBox="0 0 240 96" preserveAspectRatio="xMidYMid meet"><circle cx="120" cy="46" r="34" fill="#f0875f"/>
  <path d="M0 95 H240" stroke="currentColor" stroke-opacity=".3"/><g fill="none" stroke="currentColor" stroke-width="5" stroke-linecap="round"><path d="M72 24 Q120 33 168 24"/><path d="M84 44 H156" stroke-width="4"/><path d="M94 30 L91 95 M146 30 L149 95"/></g></svg>
  <p class="in">\${d.say}</p><ul>\${d.things.map((t) => html\`<li class="\${t.done ? '' : 'todo'}"><i></i>\${t.title}</li>\`)}</ul>\`);
</script>`;
const CLIMB = `<style>
  svg { display: block; width: 100%; overflow: visible; } text { font: 500 11px var(--gh-sans); fill: var(--gh-ink-soft); } text.now { fill: var(--gh-ink); font-weight: 600; }
  .next { font: 600 19px/1.25 var(--gh-display); margin: 4px 0 0; }
</style><script>
gh.render((d) => {
  const n = d.weeks, x = (i) => 8 + (i / (n - 1)) * 244, y = (i) => 84 - Math.pow(i / (n - 1), 1.35) * 66 - Math.sin(i * 1.7) * 4;
  const line = (to) => Array.from({ length: to + 1 }, (_, i) => (i ? 'L' : 'M') + x(i) + ' ' + y(i)).join('');
  return html\`<svg viewBox="0 -1 260 95"><path d="\${line(n - 1)}" fill="none" stroke="currentColor" stroke-opacity=".28" stroke-width="2.5" stroke-dasharray="1 7" stroke-linecap="round"/>
    <path d="\${line(d.now)}" fill="none" stroke="var(--gh-sun)" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>
    \${Array.from({ length: d.now }, (_, i) => html\`<circle cx="\${x(i)}" cy="\${y(i)}" r="3.4" fill="var(--gh-sun)"/>\`)}
    <circle cx="\${x(d.now)}" cy="\${y(d.now)}" r="12" fill="var(--gh-sun)" fill-opacity=".28"/><circle cx="\${x(d.now)}" cy="\${y(d.now)}" r="6" fill="#fff"/>
    <text class="now" x="\${x(d.now)}" y="\${y(d.now) + 28}" text-anchor="middle">Week \${d.now + 1}</text>
    <path d="M\${x(n - 1)} \${y(n - 1)} v-16 l11 4.5 l-11 4.5" fill="var(--gh-sage)" stroke="var(--gh-sage)" stroke-width="1.6" stroke-linejoin="round"/></svg>
    <p class="next">\${d.next}</p>\`;
});
</script>`;
const design = (id, html) => ({ id, description: id, agent: 'Claude', version: 1, updatedAt: $iso(-60), html });
// The day as the sun's way across the sky, one of the designs that ship.
const { default: horizon } = await import('../../core/ready/horizon.mjs');

export const SCENES = [
  {
    name: 'main', file: 'screenshot-1-main', at: '2026-10-08T07:42:00-07:00',
    storage: storage(pinned('mount-fuji-at-sunset-march-2025-jpg', { calendar: { sources: [calendar('main', 'Work', '#9cc3e6')] } }), {
      goal: goal('Finish the first chapter'), tasks: [task('a', 'Book the train to Kyoto'), task('b', 'Call the framer'), task('c', 'Water the ferns')], focusLog,
      widgets: { clocks: [{ id: 'k', label: 'Tokyo', tz: 'Asia/Tokyo' }], countdowns: [], metrics: [] },
    }),
    answers: answers(forecast(58, 1), ics('main', [['Coffee downtown', 0, '08:30', '09:15'], ['Design review', 0, '11:00', '12:00', meet]])),
  },
  {
    name: 'agents', file: 'screenshot-2-agents', at: '2026-10-08T09:10:00-07:00',
    storage: storage(pinned('matterhorn-sunset-2016-unsplash-jpg', { show: { goal: false, quote: false, widgets: false } }), {
      focusLog, designs: [design('trip', TRIP), design('climb', CLIMB), design('horizon', horizon.html)],
      cards: [
        card('trip', { title: 'Kyoto', kind: 'design', design: 'trip', place: 'panel', box: { x: 0, y: 0.4, w: 270 }, data: { say: 'Kyoto in 12 days', things: [{ title: 'Flights booked', done: true }, { title: 'Ryokan for five nights', done: true }, { title: 'Order the rail pass' }] } }),
        card('sky', { kind: 'design', design: 'horizon', place: 'panel', surface: 'clear', box: { x: 0.5, y: 0.95, w: 560, h: 190 }, data: { sunrise: '07:12', sunset: '18:42', events: [{ id: 'a', title: 'Design review', at: '11:00' }, { id: 'b', title: 'Lunch', at: '13:00' }, { id: 'c', title: 'Run', at: '16:30' }] } }),
        card('ask', { title: 'Lunch at one?', kind: 'text', place: 'stack', accent: 'sun', text: 'Your reply: “One works. See you there.”', actions: [{ id: 'send', label: 'Send it', style: 'primary' }, { id: 'edit', label: 'Change it' }] }),
        card('climb', { title: 'Half marathon', kind: 'design', design: 'climb', place: 'stack', data: { weeks: 10, now: 5, next: 'Today: 8 km, easy' } }),
      ],
    }),
    answers: answers(forecast(61, 2)), wait: 7000,
  },
  {
    name: 'day', file: 'screenshot-3-day', at: '2026-10-08T17:36:00-07:00',
    storage: storage(pinned('wanaka-new-zealand-unsplash-konwfwuaauk-jpg', {
      calendar: { sources: [calendar('work', 'Work', '#9cc3e6'), calendar('home', 'Home', '#f3c58f')] },
      show: { transit: true, agenda: true, widgets: false, quote: false }, agenda: { w: 330, h: 500, scale: 1, x: null, y: null },
      transit: { agency: 'my-harbor', stop: '12', rows: 4, own: [{ id: 'my-harbor', name: 'Harbor City Transit', type: 'infopoint', url: 'https://bus.example.com/InfoPoint/rest', open: true }] },
    }), { goal: goal('Send the sketches'), tasks: [task('a', 'Pack the camera')], focusLog }),
    answers: answers(forecast(63, 0),
      ics('work', [['Design review', 0, '15:00', '16:00', meet], ['Send the sketches', 0, '16:30', '17:00'], ['Plan next week', 1, '10:00', '11:00', meet], ['Interview', 1, '14:00', '15:00'], ['Studio visit', 2, '09:30', '11:30']]),
      ics('home', [['Pick up flowers', 0, '18:00', '18:30'], ['Dinner with friends', 0, '19:00', '21:00', 'LOCATION:12 Harbor Street'], ['Swim', 1, '07:30', '08:30'], ['Lake house', 2, '13:00', '18:00']]),
      `[/bus\\.example\\.com\\/InfoPoint\\/rest\\/(.*)/, (url) => {
        const what = url.split('/rest/')[1];
        const at = (min) => '/Date(' + (Date.now() + min * 60000) + '-0700)/';
        const dep = (min, trip, to, late = 0) => ({ ETA: at(min + late), STA: at(min), IsCompleted: false, Trip: { TripId: trip, InternetServiceDesc: to } });
        if (what.startsWith('StopDepartures')) return [{ StopId: 12, RouteDirections: [{ RouteId: 1, Direction: 'Inbound', Departures: [dep(3, 1, 'Harbor Square', 1), dep(24, 2, 'Harbor Square')] }, { RouteId: 2, Direction: 'Inbound', Departures: [dep(11, 3, 'Lakeside'), dep(41, 4, 'Lakeside')] }] }];
        if (what.startsWith('Vehicles')) return [{ Name: '7', RouteId: 1, TripId: 1 }, { Name: '9', RouteId: 2, TripId: 3 }];
        if (what.startsWith('Routes')) return [{ RouteId: 1, RouteAbbreviation: '8', LongName: 'Harbor Square', Color: '3f8f6b', TextColor: 'ffffff' }, { RouteId: 2, RouteAbbreviation: '22', LongName: 'Lakeside', Color: 'b0598f', TextColor: 'ffffff' }];
        return [{ StopId: 12, Name: 'Harbor Street at 5th Inbound', Latitude: 37.77, Longitude: -122.42 }];
      }]`),
  },
  {
    name: 'focus', file: 'screenshot-4-focus', at: '2026-10-08T06:38:00-07:00',
    storage: storage(pinned('bodie-hills-26720476210-jpg', { show: { weather: false, calendar: false } }), { goal: goal('Finish the first chapter'), tasks: [task('a', 'Edit the opening page'), task('b', 'Send it to the editor')], focusLog }),
    then: `async () => { const f = await import('/extension/js/focus.js'); f.enter({ minutes: 25, intent: 'Finish the first chapter' }); await new Promise((r) => setTimeout(r, 600)); }`,
  },
  {
    name: 'connect', file: 'screenshot-5-connect', at: '2026-10-08T18:31:00-07:00',
    storage: storage(pinned(null, { onboarding: { done: false, started: true, step: 4, agent: '' }, photos: { hidden: PHOTOS.map((p) => p.id).filter((id) => id !== 'diego-jimenez-2017-05-14-unsplash-jpg'), motion: false } })),
    then: `() => { window.__ghCloud.start({ signedIn: true, name: 'Sam' }); setTimeout(() => location.reload()); }`,
    last: `() => document.querySelector('[data-agent="claude"]').click()`,
  },
  // The promo tiles: a photo, the name and, on the wide one, the picture of the agents' designs.
  { name: 'promo', file: 'promo-440x280', size: [440, 280], page: '/tools/screenshots/promo.html' },
  { name: 'marquee', file: 'promo-1400x560', size: [1400, 560], page: '/tools/screenshots/promo.html?wide' },
];
