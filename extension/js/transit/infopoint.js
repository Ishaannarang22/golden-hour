// Availtec InfoPoint, the bus tracker many US agencies run. Every stop comes in one list; departures come per stop,
// and a departure counts as live when a tracked bus is running that trip right now.
import { getJSON, departure, splitStopName, oppositeStop, matchStops, nearest } from './times.js';
import { saved } from './cache.js';

// InfoPoint dates look like "/Date(1796171731000-0500)/": epoch ms, then the agency's offset.
export const msOf = (s) => { const m = /\/Date\((-?\d+)/.exec(s || ''); return m ? Number(m[1]) : null; };

// {RouteId: {abbr, name, color, text}} from GetVisibleRoutes.
export const routeIndex = (routes) => Object.fromEntries((routes || []).map((r) => [r.RouteId, {
  abbr: r.RouteAbbreviation || String(r.RouteId), name: r.LongName || r.ShortName || '', color: r.Color, text: r.TextColor }]));
const stopList = (list) => (list || []).map((s) => {
  const { name, direction } = splitStopName(s.Name);
  return { id: String(s.StopId), name, direction, lat: s.Latitude, lon: s.Longitude };
});

// Route ids that serve a stop, from a StopDepartures reply.
export const routeIdsIn = (reply) => [...new Set((reply || []).flatMap((s) => (s.RouteDirections || []).map((rd) => rd.RouteId)))];
export function departuresFrom(reply, routes = {}, vehicles = []) {
  const onTrip = new Map((vehicles || []).map((v) => [v.TripId, v]));
  const out = [];
  for (const stop of reply || []) {
    for (const rd of stop.RouteDirections || []) {
      for (const d of rd.Departures || []) {
        const at = msOf(d.ETA) ?? msOf(d.EDT) ?? msOf(d.STA);
        if (at == null || d.IsCompleted) continue;
        const scheduled = msOf(d.STA) ?? at;
        const r = routes[rd.RouteId] || { abbr: String(rd.RouteId), name: '' };
        const bus = d.Trip && onTrip.get(d.Trip.TripId);
        out.push(departure({
          key: `${rd.RouteId}:${d.Trip?.TripId ?? scheduled}:${scheduled}`, at, scheduled, route: r.abbr, routeName: r.name, color: r.color, textColor: r.text,
          headsign: d.Trip?.InternetServiceDesc || d.Trip?.InternalSignDesc || r.name, live: !!bus, vehicle: bus?.Name,
        }));
      }
    }
  }
  return out;
}

export const allStops = async (agency, opts) => stopList(await getJSON(`${agency.url}/Stops/GetAllStops`, opts));

export function infopoint(agency) {
  const read = (path, missing) => getJSON(agency.url + path, { missing });
  const stops = saved(agency, 'stops', () => allStops(agency));
  const routes = saved(agency, 'routes', async () => routeIndex(await read('/Routes/GetVisibleRoutes')));
  let vehicles = [];
  return {
    every: 15_000,
    link: agency.url.replace(/rest$/, ''),
    search: async (query, n) => matchStops(await stops(), query, n),
    near: async (lat, lon, n) => nearest(await stops(), lat, lon, n),
    async stop(id) {
      const list = await stops();
      const stop = list.find((s) => s.id === id) || null;
      return { stop, other: oppositeStop(list, stop) };
    },
    async departures(id) {
      const [reply, index] = await Promise.all([read(`/StopDepartures/Get/${encodeURIComponent(id)}`, 'stop'), routes().catch(() => ({}))]);
      const ids = routeIdsIn(reply);
      if (ids.length) vehicles = await read(`/Vehicles/GetAllVehiclesForRoutes?routeIDs=${ids.join(',')}`).catch(() => vehicles);
      return { list: departuresFrom(reply, index, vehicles), at: Date.now(), live: true };
    },
  };
}
