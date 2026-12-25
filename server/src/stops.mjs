// Bus stop search for agents (ctx.stops in core/dashboard.mjs). Reads public feeds of the agencies the extension ships
// with, never an address from a caller, and never while a person's row is locked (see callTool in dashboards.mjs).
import { createStopSearch } from '../../extension/js/transit/findstops.js';

const TIMEOUT = 15_000;       // well inside the function's 60 seconds
const MAX_ZIP = 40e6;         // most kept in memory from an agency that only sends its whole timetable
const MAX_LIST = 10e6;        // most read of the list of stops
const DAY_SECONDS = 86_400;

// cache: Vercel's Runtime Cache, shared by every instance in the region. Without it each instance keeps its own lists.
// later: lets saving to it finish after the answer has gone out.
export function createStops({ cache, later = (p) => { p.catch(() => {}); } } = {}) {
  return createStopSearch({
    timeout: TIMEOUT, maxZip: MAX_ZIP, maxList: MAX_LIST,
    cache: cache && {
      get: async (key) => cache.get(key),
      set: async (key, list) => { later(Promise.resolve(cache.set(key, list, { ttl: DAY_SECONDS, name: 'bus stops' })).catch(() => {})); },
    },
  });
}
