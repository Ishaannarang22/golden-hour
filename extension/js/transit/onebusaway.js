// OneBusAway: an open-source server some agencies run. Needs the agency's address and a key it gives out.
import { getJSON, departure, TransitError, meters } from './times.js';

const WAY = { N: 'Northbound', S: 'Southbound', E: 'Eastbound', W: 'Westbound', NE: 'Northeast', NW: 'Northwest', SE: 'Southeast', SW: 'Southwest' };
export const stopFrom = (s) => ({ id: s.id, name: s.name, lat: s.lat, lon: s.lon, direction: WAY[s.direction] || '', ...(s.code && { code: s.code }) });

export function departuresFrom(data) {
  const routes = Object.fromEntries((data?.references?.routes || []).map((r) => [r.id, r]));
  return (data?.entry?.arrivalsAndDepartures || []).filter((d) => d.departureEnabled !== false && d.status !== 'CANCELED').map((d) => {
    const r = routes[d.routeId] || {};
    const scheduled = d.scheduledDepartureTime || d.scheduledArrivalTime;
    const guess = d.predicted && (d.predictedDepartureTime || d.predictedArrivalTime);
    return departure({
      key: `${d.tripId}:${d.serviceDate}:${d.stopSequence}`, at: guess || scheduled, scheduled, live: !!guess, vehicle: d.vehicleId?.replace(/^[^_]*_/, ''),
      route: d.routeShortName || r.shortName || r.longName || d.routeLongName, routeName: d.routeLongName || r.longName || r.description, color: r.color, textColor: r.textColor, headsign: d.tripHeadsign,
    });
  }).filter((d) => d.at > 0);
}

export function onebusaway(agency) {
  async function ask(path, params = {}, missing = 'stop') {
    const u = new URL(`${agency.url}/api/where/${path}.json`);
    for (const [k, v] of Object.entries({ ...params, key: agency.key })) u.searchParams.set(k, v);
    const r = await getJSON(u.href, { missing });
    if (r?.code !== 200) throw new TransitError(r?.code ? { 401: 'key', 403: 'key', 429: 'busy', 404: missing }[r.code] || 'reach' : 'format', r?.text);
    return r.data;
  }
  const known = new Map();   // stops seen in a search, so picking one needs no second request
  const keep = (list) => list.map((s) => { const stop = stopFrom(s); known.set(stop.id, stop); return stop; });
  return {
    every: 30_000,
    link: '',
    async search(query, n = 6) {
      const data = await ask('search/stop', { input: query, maxCount: n }, 'search');   // older servers have no search
      return keep(data?.list || []).slice(0, n);
    },
    async near(lat, lon, n = 6) {
      const data = await ask('stops-for-location', { lat, lon, radius: 1000 }, 'format');
      return keep(data?.list || []).map((s) => ({ ...s, meters: Math.round(meters(lat, lon, s.lat, s.lon)) })).sort((a, b) => a.meters - b.meters).slice(0, n);
    },
    async stop(id) {
      if (!known.has(id)) keep([(await ask(`stop/${encodeURIComponent(id)}`)).entry]);
      return { stop: known.get(id), other: null };
    },
    departures: async (id) => ({ list: departuresFrom(await ask(`arrivals-and-departures-for-stop/${encodeURIComponent(id)}`, { minutesBefore: 1, minutesAfter: 240 })), at: Date.now(), live: true }),
  };
}
