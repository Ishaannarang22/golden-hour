// CATA (State College buses) live departures from the agency's public InfoPoint feed.
// Fetches and pure helpers only, so the parsing can be tested without a page.

export const CATA = 'https://realtime.catabus.com/InfoPoint/rest';
export const DEFAULT_STOP = 511;   // Vairo Blvd at The Pointe Inbound

// InfoPoint dates look like "/Date(1796171731000-0500)/": epoch ms, then the agency's offset.
export const msOf = (s) => {
  const m = /\/Date\((-?\d+)/.exec(s || '');
  return m ? Number(m[1]) : null;
};

async function get(path) {
  const r = await fetch(`${CATA}${path}`, { signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw new Error(`CATA ${r.status}`);
  return r.json();
}
export const fetchDepartures = (stop) => get(`/StopDepartures/Get/${encodeURIComponent(stop)}`);
export const fetchVehicles = (routeIds) => (routeIds.length ? get(`/Vehicles/GetAllVehiclesForRoutes?routeIDs=${routeIds.join(',')}`) : Promise.resolve([]));
export const fetchRoutes = () => get('/Routes/GetVisibleRoutes');
export const fetchStops = () => get('/Stops/GetAllStops');

// {RouteId: {abbr, name, color, text}} from GetVisibleRoutes.
export function routeIndex(routes) {
  const out = {};
  for (const r of routes || []) {
    out[r.RouteId] = {
      abbr: r.RouteAbbreviation || String(r.RouteId),
      name: r.LongName || r.ShortName || '',
      color: r.Color ? `#${r.Color}` : '#5f8a6c',
      text: r.TextColor ? `#${r.TextColor}` : '#ffffff',
    };
  }
  return out;
}

// Route ids that serve a stop, from a StopDepartures reply.
export const routeIdsIn = (reply) => [...new Set((reply || []).flatMap((s) => (s.RouteDirections || []).map((rd) => rd.RouteId)))];

// The next n departures from a StopDepartures reply, soonest first.
// A departure counts as live when a tracked bus is running that trip right now.
export function upcoming(reply, { now = Date.now(), routes = {}, vehicles = [], n = 3 } = {}) {
  const onTrip = new Map((vehicles || []).map((v) => [v.TripId, v]));
  const out = [];
  for (const stop of reply || []) {
    for (const rd of stop.RouteDirections || []) {
      for (const d of rd.Departures || []) {
        const at = msOf(d.ETA) ?? msOf(d.EDT) ?? msOf(d.STA);
        const scheduled = msOf(d.STA) ?? at;
        if (at == null || d.IsCompleted || at < now - 30_000) continue;
        const r = routes[rd.RouteId] || { abbr: String(rd.RouteId), name: '', color: '#5f8a6c', text: '#ffffff' };
        const bus = onTrip.get(d.Trip?.TripId);
        out.push({
          key: `${rd.RouteId}:${d.Trip?.TripId ?? scheduled}:${scheduled}`,
          at,
          scheduled,
          route: r.abbr,
          routeName: r.name,
          color: r.color,
          textColor: r.text,
          headsign: d.Trip?.InternetServiceDesc || d.Trip?.InternalSignDesc || r.name,
          live: !!bus,
          bus: bus?.Name || null,
          lateMin: bus ? Math.round((at - scheduled) / 60_000) : 0,
        });
      }
    }
  }
  return out.sort((a, b) => a.at - b.at).slice(0, n);
}

// "4:32" under ten minutes, "23 min" under an hour, then "1h 05m".
export function countdown(at, now = Date.now()) {
  const s = Math.round((at - now) / 1000);
  if (s <= 30) return 'Now';
  if (s < 600) return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min`;
  return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`;
}
export const clockTime = (at, clock24 = false) => new Date(at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', hour12: !clock24 });

// The stop across the street: same name with Inbound and Outbound swapped.
export function oppositeStop(stops, stopId) {
  const me = (stops || []).find((s) => s.StopId === stopId);
  if (!me) return null;
  const swapped = me.Name.replace(/\b(Inbound|Outbound)\b/, (w) => (w === 'Inbound' ? 'Outbound' : 'Inbound'));
  if (swapped === me.Name) return null;
  return stops.find((s) => s.Name === swapped) || null;
}

// Stops whose name has every word typed (in any order, ignoring case and periods), names that start with it first.
export function matchStops(stops, query, n = 6) {
  const norm = (s) => s.toLowerCase().replace(/\./g, '');
  const words = norm(query).split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const first = words.join(' ');
  return (stops || [])
    .filter((s) => words.every((w) => norm(s.Name).includes(w)))
    .sort((a, b) => Number(!norm(a.Name).startsWith(first)) - Number(!norm(b.Name).startsWith(first)))
    .slice(0, n);
}

// "Vairo Blvd at The Pointe Inbound" ->{ place: "Vairo Blvd at The Pointe", direction: "Inbound" }
export function splitStopName(name = '') {
  const m = /^(.*?)\s+(Inbound|Outbound)\b(.*)$/.exec(name);
  return m ? { place: `${m[1]}${m[3]}`.trim(), direction: m[2] } : { place: name, direction: '' };
}
