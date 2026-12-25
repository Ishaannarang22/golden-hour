// What a connected agent may change on the dashboard: which pieces show, where the glass panels sit, the look and the clock.
// Shared by core/ (to check an agent's request) and the dashboard (to check it again before applying it).
// Anything private or risky stays out: calendar links, Spotify, the site blocker list, custom UI cards.
// Pure: no DOM, so core/ can import it.
import { PRESETS, OWN_ID, migrateTransit } from './transit/agencies.js';
import { OLD_WHERE, WHAT, WHERE, migratePhotos } from './photochoice.js';

const bool = (about) => ({ type: 'boolean', about });
const pick = (values, about) => ({ type: 'enum', values, about });
const list = (options, about, old = []) => ({ type: 'list', values: options.map(([id]) => id), old: old.map(([id]) => id), about });   // old: still accepted, no longer offered
const num = (min, max, about) => ({ type: 'number', min, max, about });
const size = (min, max, about) => ({ type: 'size', min, max, about });   // whole pixels, or null for the panel's own size
const spot = (about) => ({ type: 'spot', about });   // 0 to 1 across or down the window, or null for the default spot

const SHOW = {
  links: 'Links menu (top left)', focusButton: 'Focus button', search: 'Search box', weather: 'Weather', focusStat: 'Minutes focused today',
  greeting: 'Greeting', goal: 'Area under the greeting', quote: 'Quote', todo: 'Tasks button', calendar: 'Next event (top right)',
  sounds: 'Sounds button', notes: 'Notes button', widgets: 'Clocks, countdowns and metrics', transit: 'Bus times panel',
  agenda: 'Calendar panel',
};

export const LAYOUT = {
  ...Object.fromEntries(Object.entries(SHOW).map(([k, about]) => [`show.${k}`, bool(`Show: ${about}`)])),
  'below.mode': pick(['goal', 'top', 'search', 'events'], 'Under the greeting: main goal, top three tasks, search and links, or next events'),
  'below.launchpad': bool('A row of sites under the clock'),
  'below.launchpadSource': pick(['top', 'links'], 'Launchpad shows most visited sites or their own links'),
  'search.engine': pick(['browser', 'google', 'duckduckgo', 'bing', 'chatgpt'], 'Search engine; browser is the one the person already uses in Chrome'),
  name: { type: 'string', max: 40, about: 'Name in the greeting' },   // never blank: an empty name would mean setup again
  clockStyle: pick(['digital', 'percent', 'analog'], 'Clock style'),
  clock24: bool('24-hour clock'),
  showSeconds: bool('Seconds on the clock'),
  showAmPm: bool('AM/PM on the clock'),
  'appearance.theme': pick(['dark', 'light', 'system', 'photo'], 'Color of panels and menus'),
  'appearance.font': pick(['classic', 'neutral', 'modern', 'future', 'retro', 'quirky', 'writer', 'cute'], 'Font style'),
  'appearance.labels': pick(['always', 'hover'], 'Text under the corner icons'),
  'appearance.contrast': pick(['off', 'low', 'high'], 'Darken the photo behind text'),
  'appearance.lowPerformance': bool('Fewer blurs and animations'),
  'photos.where': list(WHERE, 'Where the photos are from. An empty list is the whole world', OLD_WHERE),
  'photos.what': list(WHAT, 'What the photos show. An empty list is everything; mine is the photos the person added'),
  'photos.frequency': pick(['daily', 'hourly', 'tab'], 'How often the photo changes'),
  'photos.motion': bool('Slow drift on the photo'),
  'photos.favoritesOnly': bool('Only favorite photos'),
  'weather.units': pick(['f', 'c'], 'Fahrenheit or Celsius'),
  'agenda.x': spot('Calendar panel: left edge'),
  'agenda.y': spot('Calendar panel: top edge'),
  'agenda.w': size(230, 1100, 'Calendar panel width in pixels. 500 or more shows several days side by side, 760 the whole week'),
  'agenda.h': size(130, 900, 'Calendar panel height in pixels. Under 200 shows the next event only, 440 or more a day on a timeline'),
  'agenda.scale': num(0.75, 1.6, 'Calendar panel text size'),
  // Only which agency and stop. Adding an agency, its address and its key stay with the person, in Settings > Bus.
  'transit.agency': { type: 'agency', about: 'Transit agency for the bus panel. "agent" shows departures you send yourself' },
  'transit.stop': { type: 'stop', about: 'Stop id at that agency. Find one with find_bus_stops' },
  'transit.x': spot('Bus panel: left edge'),
  'transit.y': spot('Bus panel: top edge'),
  'transit.scale': num(0.75, 1.6, 'Bus panel size'),
  'transit.rows': { type: 'integer', min: 1, max: 10, about: 'How many buses the bus panel lists' },
  'focusMode.blurBackground': bool('Blur the photo during focus'),
  'focusMode.mantras': bool('Calm mantras during focus'),
  'focusExtras.countUp': bool('Focus timer counts up instead of Pomodoro'),
  'timer.work': num(1, 180, 'Focus session minutes'),
  'timer.short': num(1, 60, 'Short break minutes'),
  'timer.long': num(1, 90, 'Long break minutes'),
  'timer.autoBreaks': bool('Start breaks and next sessions automatically'),
  'mantras.enabled': bool('Mantras in place of the greeting now and then'),
  'balance.enabled': bool('Balance mode: hide work features outside work hours'),
};

// What agents could send before; applyChanges turns it into what it means now.
const OLD_KEYS = { 'photos.region': pick(['ca', 'pa', 'both'], 'Use photos.where') };

const VISIBLE = /[\p{L}\p{N}\p{P}\p{S}]/u;   // a letter, digit, punctuation or symbol, not only spaces or invisible characters
function fits(spec, v) {
  switch (spec.type) {
    case 'boolean': return typeof v === 'boolean';
    case 'enum': return spec.values.includes(v);
    case 'list': return Array.isArray(v) && v.every((x) => spec.values.includes(x) || spec.old.includes(x));
    case 'string': return typeof v === 'string' && v.length <= spec.max && VISIBLE.test(v);
    case 'number': return typeof v === 'number' && v >= spec.min && v <= spec.max;
    case 'integer': return Number.isInteger(v) && v >= spec.min && v <= spec.max;
    case 'size': return v === null || (Number.isInteger(v) && v >= spec.min && v <= spec.max);
    case 'agency': return v === 'agent' || PRESETS.some((a) => a.id === v) || (typeof v === 'string' && OWN_ID.test(v));
    case 'stop': return Number.isInteger(v) ? v > 0 : typeof v === 'string' && v.length <= 100 && VISIBLE.test(v);   // a number is a CATA stop, from before other agencies
    case 'spot': return v === null || (typeof v === 'number' && v >= 0 && v <= 1);
    default: return false;
  }
}

// Splits a request into the changes that are allowed and readable reasons for the rest.
export function checkChanges(changes) {
  const ok = {};
  const errors = [];
  if (!changes || typeof changes !== 'object' || Array.isArray(changes)) return { ok, errors: ['changes must be an object like {"show.agenda": true}'] };
  for (const [key, v] of Object.entries(changes)) {
    const spec = LAYOUT[key] || OLD_KEYS[key];
    if (!spec) errors.push(`${key} can't be changed by an agent`);
    else if (!fits(spec, v)) errors.push(`${key}: ${describe(spec)}, got ${JSON.stringify(v)}`);
    else ok[key] = v;
  }
  return { ok, errors };
}

export function describe(spec) {
  switch (spec.type) {
    case 'enum': return `one of ${spec.values.join(', ')}`;
    case 'list': return `a list with any of ${spec.values.join(', ')}`;
    case 'number': case 'integer': return `${spec.type === 'integer' ? 'a whole number' : 'a number'} from ${spec.min} to ${spec.max}`;
    case 'size': return `a whole number from ${spec.min} to ${spec.max}, or null for the panel's own size`;
    case 'agency': return `one of agent, ${PRESETS.map((a) => a.id).join(', ')}, or an agency the person added (my-...)`;
    case 'stop': return 'a stop id, as text';
    case 'spot': return 'a number from 0 to 1, or null for the default spot';
    case 'string': return `text of 1 to ${spec.max} characters, not blank`;
    default: return 'true or false';
  }
}

const get = (obj, key) => key.split('.').reduce((o, k) => o?.[k], obj);
export function applyChanges(settings, changes) {
  const was = settings.transit?.agency;
  for (const [key, v] of Object.entries(changes)) {
    const parts = key.split('.');
    const last = parts.pop();
    const parent = parts.reduce((o, k) => (o[k] ??= {}), settings);
    parent[last] = v;
  }
  if (settings.photos) migratePhotos(settings.photos);
  const t = settings.transit;
  if (!t) return;
  if (t.agency !== was && !('transit.stop' in changes)) t.stop = null;   // the old stop belongs to the old agency
  migrateTransit(t);
}
export const currentLayout = (settings) => Object.fromEntries(Object.keys(LAYOUT).map((k) => [k, get(settings, k) ?? null]));
