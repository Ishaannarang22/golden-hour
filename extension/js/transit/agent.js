// Departures the person's AI agent sends, for an agency with no public data. They live in the synced state as
//   data.transit = { title, stop, departures: [{ id, route, headsign, at, scheduled?, live?, color? }], updatedAt, source }
// title: the agency or line in a few words. stop: the stop's name. at and scheduled: ISO times with a zone. color: "#rrggbb".
// updatedAt: epoch ms, when the agent sent them. source: the agent's name.
// An agent sends them with set_departures (core/tools.mjs). Pure: no DOM, so core/ checks them with the same function.
import { departure, hex } from './times.js';

export const MAX_DEPARTURES = 60;
export const NO_TRANSIT = { title: '', stop: '', departures: [], updatedAt: 0, source: '' };

const text = (v, max) => (typeof v === 'string' || typeof v === 'number' ? String(v).replace(/\s+/g, ' ').trim().slice(0, max) : '');
// ISO with a zone, so a time means the same moment everywhere.
const ISO = /^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d(\.\d+)?)?(Z|[+-]\d\d:?\d\d)$/;
const time = (v) => { const ms = typeof v === 'string' && ISO.test(v.trim()) ? Date.parse(v) : NaN; return Number.isFinite(ms) ? ms : null; };

// Checks and tidies what an agent sent. Returns { value, errors }: value is ready to save as data.transit (null when
// nothing can be used), errors says in plain words what was left out. now and source fill in updatedAt and source.
export function checkTransit(input, { now = Date.now(), source = '' } = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return { value: null, errors: ['transit must be an object like { stop, departures: [{ id, route, headsign, at }] }'] };
  if (!Array.isArray(input.departures)) return { value: null, errors: ['departures must be an array, soonest first; send [] when there are none'] };
  const errors = [];
  const seen = new Set();
  const departures = [];
  for (const [i, d] of input.departures.entries()) {
    const no = (why) => errors.push(`departure ${i + 1}: ${why}`);
    if (departures.length >= MAX_DEPARTURES) { errors.push(`only the first ${MAX_DEPARTURES} departures are kept`); break; }
    if (!d || typeof d !== 'object') { no('must be an object'); continue; }
    const at = time(d.at);
    if (at == null) { no('at must be an ISO time with a zone, like "2027-01-05T08:15:00-05:00"'); continue; }
    const route = text(d.route, 12);
    const headsign = text(d.headsign, 80);
    if (!route && !headsign) { no('needs a route or a headsign'); continue; }
    const scheduled = d.scheduled == null ? at : time(d.scheduled);
    if (scheduled == null) no('scheduled must be an ISO time with a zone, so it was left out');
    if (d.color && !hex(d.color)) no('color must be like "#ff6600", so it was left out');
    let id = text(d.id, 80) || `${route}:${headsign}:${scheduled ?? at}`;
    if (seen.has(id)) { no(`id "${id}" is used twice`); continue; }
    seen.add(id);
    departures.push({
      id, route, headsign, at: new Date(at).toISOString(),
      ...(d.scheduled != null && scheduled != null && { scheduled: new Date(scheduled).toISOString() }),
      ...(d.live === true && { live: true }), ...(hex(d.color) && { color: hex(d.color) }),
    });
  }
  departures.sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  const stamp = typeof input.updatedAt === 'string' ? time(input.updatedAt) : input.updatedAt;
  const updatedAt = Number.isFinite(stamp) && stamp > 0 ? Math.min(stamp, now) : now;
  return { value: { title: text(input.title, 60), stop: text(input.stop, 80), departures, updatedAt, source: text(input.source, 40) || text(source, 40) }, errors };
}

// What dashboards get: departures that have left are dropped (the same half minute of grace as the panel's own list).
export const stillToCome = (transit, now = Date.now()) => ({ ...transit, departures: transit.departures.filter((d) => Date.parse(d.at) >= now - 30_000) });

// The same interface as every other provider, over whatever is in data.transit right now.
export function agentProvider(read) {
  const now = () => checkTransit(read(), { now: Date.now() }).value || NO_TRANSIT;
  return {
    every: 60_000,
    link: '',
    search: async () => [],
    near: async () => [],
    stop: async () => { const t = now(); return { stop: { id: 'agent', name: t.stop || t.title, direction: '' }, other: null }; },
    async departures() {
      const t = now();
      return {
        list: t.departures.map((d) => departure({ key: d.id, at: Date.parse(d.at), scheduled: Date.parse(d.scheduled || d.at), route: d.route, color: d.color, headsign: d.headsign, live: d.live })),
        at: read()?.updatedAt ? t.updatedAt : 0, live: t.departures.some((d) => d.live), source: t.source || 'your agent',
      };
    },
  };
}
