// ctx.stops for core (see core/dashboard.mjs): searches stops at an agency, with the same providers the dashboard uses.
import { PRESETS, agencyOf } from '../extension/js/transit/agencies.js';
import { providerFor } from '../extension/js/transit/provider.js';

const IDS = PRESETS.map((a) => `${a.id} (${a.name}, ${a.place})`).join('; ');

// agency: an id from the list above. Returns { agency, stops } or a sentence that says why there is nothing to find.
export async function findBusStops({ agency, query }) {
  if (!agency) return `The person hasn't chosen a transit agency yet. Pass agency, one of: ${IDS}. If theirs isn't listed, ask them to add it in Settings > Bus.`;
  if (agency === 'agent') return 'The bus panel shows departures you send yourself, so there are no stops to look up.';
  const known = agencyOf({}, agency);
  if (!known) return `The person added this agency (${agency}) themselves. Its address and any key stay in their browser, so stops can't be searched from here. Ask them to pick the stop in Settings > Bus.`;
  try {
    const stops = await providerFor(known).search(query, 8);
    if (!stops.length) return `No ${known.name} stops match "${query}".`;
    return { agency, stops: stops.map((s) => ({ stop: s.id, name: s.name, ...(s.direction && { direction: s.direction }) })) };
  } catch (e) {
    if (e instanceof TypeError) return `Searching ${known.name} stops needs a newer Node (20.12 or later) on the computer running the bridge. Ask the person to pick the stop in Settings > Bus.`;
    return `Couldn't search ${known.name} stops: ${e.message}`;
  }
}
