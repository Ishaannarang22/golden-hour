// Stop search for agents (ctx.stops in core/dashboard.mjs), with the extension's own readers.
// Only agencies from the shipped list are ever read, so nobody can point it at an address of their own.
import { AGENT, OWN_ID, PRESETS } from '../../extension/js/transit/agencies.js';
import { openZip, pickable, readStops } from '../../extension/js/transit/feed.js';
import { allStops } from '../../extension/js/transit/infopoint.js';
import { TransitError, matchStops } from '../../extension/js/transit/times.js';

const DAY = 86_400_000;
const RETRY = 60_000;   // an agency that failed is left alone this long
const IDS = PRESETS.map((a) => `${a.id} (${a.name}, ${a.place})`).join('; ');

const READ = {
  gtfs: async (agency, limits) => pickable(await readStops(await openZip(agency.url, {}, limits))),
  infopoint: (agency, { signal, maxList }) => allStops(agency, { signal, max: maxList }),
};

// timeout: ms for reading one agency. maxZip, maxList: bytes, see feed.js. cache: optional { get(key), set(key, value) },
// for lists to outlive this process; without it, or when it fails, they are kept in memory only.
export function createStopSearch({ timeout = 60_000, maxZip, maxList = 20e6, cache } = {}) {
  const held = new Map();   // agency id -> { until, list: a promise }, so calls at the same time share one read

  async function load(agency) {
    const key = `stops:${agency.id}:${agency.url}`;
    const kept = await cache?.get(key).catch(() => null);
    if (Array.isArray(kept) && kept.length) return kept;
    const all = await READ[agency.type](agency, { signal: AbortSignal.timeout(timeout), maxZip, maxList });
    const list = all.map(({ id, name, direction, code }) => ({ id, name, direction, ...(code && { code }) }));
    if (list.length) await cache?.set(key, list).catch(() => {});
    return list;
  }
  function stopsOf(agency) {
    const now = Date.now();
    const was = held.get(agency.id);
    if (was && was.until > now) return was.list;
    const mine = { until: now + DAY, list: load(agency) };
    held.set(agency.id, mine);
    mine.list.catch(() => { mine.until = Date.now() + RETRY; });
    return mine.list;
  }

  // Gives { agency, stops: [{ stop, name, direction? }] }, or a sentence that says why there is nothing to find.
  return async function findStops({ agency: id, query }) {
    if (!id) return `The person hasn't chosen a transit agency yet. Pass agency, one of: ${IDS}. If theirs isn't listed, ask them to add it in Settings > Bus.`;
    if (id === AGENT.id) return 'The bus panel shows departures you send yourself with set_departures, so there are no stops to look up.';
    if (OWN_ID.test(id)) return `The person added this agency (${id}) themselves. Its address and any key stay in their browser, so stops can't be searched from here. Ask them to pick the stop in Settings > Bus.`;
    const agency = PRESETS.find((a) => a.id === id);
    if (!agency) return `There is no agency with that id. Pass one of: ${IDS}.`;
    if (agency.type === 'gtfs') try { new DecompressionStream('deflate-raw'); } catch { return `Searching ${agency.name} stops needs Node 20.12 or later on the computer that runs this. Ask the person to pick the stop in Settings > Bus.`; }
    try {
      const stops = matchStops(await stopsOf(agency), String(query || ''), 8);
      if (!stops.length) return `No ${agency.name} stops match "${query}".`;
      return { agency: id, stops: stops.map((s) => ({ stop: s.id, name: s.name, ...(s.direction && { direction: s.direction }) })) };
    } catch (e) {
      const why = e instanceof TransitError ? e : new TransitError('reach');
      return `Couldn't search ${agency.name} stops: ${why.message} Ask the person to pick the stop in Settings > Bus.`;
    }
  };
}
