// Transit agencies: the short list that works with no key, the person's own, and which provider reads each one.
// An agency is data, never code: { id, name, place, type, url, realtime?, key?, keyName?, keyIn? }.
//   type 'infopoint'   Availtec InfoPoint. url: the tracker's address.
//   type 'onebusaway'  A OneBusAway server. url and key.
//   type 'gtfs'        A timetable zip (url) and a GTFS-Realtime TripUpdates address (realtime, optional).
//                      A key goes in a header or a query parameter called keyName (keyIn: 'header' | 'query').
//   type 'agent'       Departures the person's AI agent sends (agent.js).
// Pure: no DOM, so the bridge can import it.
import { plain } from './times.js';

// `origins` lists the other addresses a link hands over to. `open` servers let any page read them, so Chrome has nothing to ask. The others need the
// person's OK, for their own addresses only.
export const PRESETS = [
  { id: 'mbta', name: 'MBTA', place: 'Boston, Massachusetts, USA', type: 'gtfs', url: 'https://cdn.mbta.com/MBTA_GTFS.zip', realtime: 'https://cdn.mbta.com/realtime/TripUpdates.pb' },
  { id: 'king-county-metro', name: 'King County Metro', place: 'Seattle, Washington, USA', type: 'gtfs', url: 'https://metro.kingcounty.gov/GTFS/google_transit.zip', realtime: 'https://s3.amazonaws.com/kcm-alerts-realtime-prod/tripupdates.pb' },
  { id: 'metro-transit', name: 'Metro Transit', place: 'Minneapolis and St. Paul, Minnesota, USA', type: 'gtfs', url: 'https://svc.metrotransit.org/mtgtfs/gtfs.zip', realtime: 'https://svc.metrotransit.org/mtgtfs/tripupdates.pb' },
  { id: 'rtd-denver', name: 'RTD', place: 'Denver, Colorado, USA', type: 'gtfs', url: 'https://www.rtd-denver.com/files/gtfs/google_transit.zip', realtime: 'https://open-data.rtd-denver.com/files/gtfs-rt/rtd/TripUpdate.pb', origins: ['https://nodejs-prod.rtd-denver.com'] },
  { id: 'cata', name: 'CATA', place: 'State College, Pennsylvania, USA', type: 'infopoint', url: 'https://realtime.catabus.com/InfoPoint/rest', open: true },
  { id: 'halifax-transit', name: 'Halifax Transit', place: 'Halifax, Nova Scotia, Canada', type: 'gtfs', url: 'https://gtfs.halifax.ca/static/google_transit.zip', realtime: 'https://gtfs.halifax.ca/realtime/TripUpdate/TripUpdates.pb' },
  { id: 'edmonton', name: 'Edmonton Transit', place: 'Edmonton, Alberta, Canada', type: 'gtfs', url: 'https://gtfs.edmonton.ca/TMGTFSRealTimeWebService/GTFS/gtfs.zip', realtime: 'https://gtfs.edmonton.ca/TMGTFSRealTimeWebService/TripUpdate/TripUpdates.pb' },
  { id: 'krakow', name: 'ZTP Kraków buses', place: 'Kraków, Poland', type: 'gtfs', url: 'https://gtfs.ztp.krakow.pl/GTFS_KRK_A.zip', realtime: 'https://gtfs.ztp.krakow.pl/TripUpdates_A.pb' },
  { id: 'vilnius', name: 'Vilnius public transport', place: 'Vilnius, Lithuania', type: 'gtfs', url: 'https://www.stops.lt/vilnius/vilnius/gtfs.zip', realtime: 'https://www.stops.lt/vilnius/trip_updates.pb' },
  { id: 'toei-bus', name: 'Toei Bus', place: 'Tokyo, Japan', type: 'gtfs', url: 'https://api-public.odpt.org/api/v4/files/Toei/data/ToeiBus-GTFS.zip' },
  { id: 'transjakarta', name: 'Transjakarta', place: 'Jakarta, Indonesia', type: 'gtfs', url: 'https://gtfs.transjakarta.co.id/files/file_gtfs.zip' },
  { id: 'translink-seq', name: 'Translink', place: 'Brisbane and South East Queensland, Australia', type: 'gtfs', url: 'https://gtfsrt.api.translink.com.au/GTFS/SEQ_GTFS.zip', realtime: 'https://gtfsrt.api.translink.com.au/api/realtime/SEQ/TripUpdates' },
  { id: 'adelaide-metro', name: 'Adelaide Metro', place: 'Adelaide, Australia', type: 'gtfs', url: 'https://gtfs.adelaidemetro.com.au/v1/static/latest/google_transit.zip', realtime: 'https://gtfs.adelaidemetro.com.au/v1/realtime/trip_updates' },
  { id: 'metlink', name: 'Metlink', place: 'Wellington, New Zealand', type: 'gtfs', url: 'https://static.opendata.metlink.org.nz/v1/gtfs/full.zip' },
];
export const AGENT = { id: 'agent', name: 'My AI agent', place: 'For any agency, even one with no public data', type: 'agent' };

export const TYPES = ['infopoint', 'onebusaway', 'gtfs'];
export const OWN_ID = /^my-[a-z0-9]{1,24}$/;   // agencies the person added
export const MAX_OWN = 12;

export const listAgencies = (transit) => [...PRESETS, ...(transit?.own || [])];
export const agencyOf = (transit, id = transit?.agency) => (id === 'agent' ? AGENT : listAgencies(transit).find((a) => a.id === id) || null);
export const matchAgencies = (list, query) => {
  const words = plain(query).split(/\s+/).filter(Boolean);
  return list.filter((a) => words.every((w) => plain(`${a.name} ${a.place || ''}`).includes(w)));
};

// The addresses Chrome has to allow before this agency can be read, as match patterns.
export function originsOf(agency) {
  if (!agency || agency.type === 'agent' || agency.open) return [];
  return [...new Set([agency.url, agency.realtime].filter(Boolean).concat(agency.origins || []).map((u) => {
    const { protocol, hostname } = new URL(u);
    return `${protocol}//${hostname}/*`;
  }))];
}

// InfoPoint pages all live under /InfoPoint; its data is at /InfoPoint/rest.
export function infopointBase(url) {
  const u = new URL(url);
  const at = u.pathname.toLowerCase().indexOf('/infopoint');
  return `${u.origin}${at < 0 ? '' : u.pathname.slice(0, at)}/InfoPoint/rest`;
}
const obaBase = (url) => { const u = new URL(url); return u.origin + u.pathname.replace(/\/api\/where.*$/, '').replace(/\/+$/, ''); };

// Which kind of source a pasted link most likely is, or ''.
export function guessType(link) {
  if (/infopoint/i.test(link)) return 'infopoint';
  if (/onebusaway|\/api\/where/i.test(link)) return 'onebusaway';
  return /gtfs|transit|\.zip(\?|$)/i.test(link) ? 'gtfs' : '';
}

// Checks what someone typed when adding an agency. Returns { agency } ready to save, or { error, field } in plain words.
export function cleanAgency(form, id = `my-${Date.now().toString(36)}`) {
  const text = (v, max) => String(v ?? '').trim().slice(0, max);
  const name = text(form.name, 60);
  if (!name) return { error: 'Give the agency a name.', field: 'name' };
  if (!TYPES.includes(form.type)) return { error: 'Choose where the times come from.', field: 'type' };
  const link = (v) => {
    const s = text(v, 2000);
    try {
      const u = new URL(/^[a-z]+:/i.test(s) ? s : `https://${s}`);
      return /^https?:$/.test(u.protocol) && u.hostname.includes('.') && !u.username ? u.href : null;
    } catch { return null; }
  };
  const url = link(form.url);
  if (!url) return { error: 'That link doesn’t look right. Paste the whole address, starting with https.', field: 'url' };
  const agency = { id, name, place: text(form.place, 60), type: form.type, url };
  const key = text(form.key, 300);
  if (form.type === 'infopoint') return { agency: { ...agency, url: infopointBase(url) } };
  if (form.type === 'onebusaway') {
    if (!key) return { error: 'This kind of agency needs a key. The agency gives it out, usually free.', field: 'key' };
    return { agency: { ...agency, url: obaBase(url), key } };
  }
  if (text(form.realtime, 2000)) {
    agency.realtime = link(form.realtime);
    if (!agency.realtime) return { error: 'The live times link doesn’t look right.', field: 'realtime' };
  }
  if (key) {
    const keyName = text(form.keyName, 60) || 'api_key';
    if (!/^[\w-]+$/.test(keyName)) return { error: 'The key’s name can only have letters, numbers, - and _.', field: 'keyName' };
    Object.assign(agency, { key, keyName, keyIn: form.keyIn === 'header' ? 'header' : 'query' });
  }
  return { agency };
}

// Settings from before other agencies existed held only a CATA stop number: that person keeps their stop.
export function migrateTransit(transit) {
  const t = transit;
  if (typeof t.stop === 'number') {
    t.stop = t.stop > 0 ? String(t.stop) : null;
    if (t.stop) t.agency ||= 'cata';
  }
  return t;
}
