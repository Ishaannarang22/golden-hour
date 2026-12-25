// Turns an agency (agencies.js) into its provider. The panel and the pickers only ever use this interface:
//   every                         ms between checks
//   link                          the agency's own live map, or ''
//   search(query, n)              stops by name
//   near(lat, lon, n)             stops nearby, each with `meters`
//   stop(id)                      { stop, other }: one stop, and the same stop the other way (or null)
//   departures(id, onProgress)    { list, at, live, source?, trouble? }: every departure it knows, when it was read, whether
//                                 live times came with it. onProgress(0 to 1) while a big timetable is read.
// Stops and departures have the shapes in times.js. Failures are TransitErrors with words a person can read.
import { infopoint } from './infopoint.js';
import { onebusaway } from './onebusaway.js';
import { gtfs } from './gtfs.js';
import { agentProvider } from './agent.js';

const MAKE = { infopoint, onebusaway, gtfs };
let last = { key: '', provider: null };

// readAgent returns data.transit; only the 'agent' type uses it.
export function providerFor(agency, readAgent) {
  if (!agency) return null;
  const key = JSON.stringify(agency);
  if (last.key !== key) last = { key, provider: agency.type === 'agent' ? agentProvider(readAgent) : MAKE[agency.type]?.(agency) || null };
  return last.provider;
}
