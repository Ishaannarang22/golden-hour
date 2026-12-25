// Reads a person's calendar link for their tab, for calendars the browser may not read itself. The tab parses it.
// This must not become a way into private networks or a proxy for anything else: https on the usual port only, every
// address checked at the moment of connecting (also after a redirect), and only something that is a calendar comes back.
import dns from 'node:dns';
import https from 'node:https';
import net from 'node:net';
import { HttpError } from './util.mjs';

const MAX_BYTES = 3_000_000;
const TIMEOUT = 8000;
const REDIRECTS = 3;

const refused = new net.BlockList();
for (const [a, bits] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4]]) refused.addSubnet(a, bits, 'ipv4');
for (const [a, bits] of [['2001::', 23], ['2001:db8::', 32], ['2002::', 16], ['3fff::', 20]]) refused.addSubnet(a, bits, 'ipv6');
const global6 = new net.BlockList();
global6.addSubnet('2000::', 3, 'ipv6');   // everything outside this is private, local or a disguised IPv4 address

export function isPublic(address) {
  const kind = net.isIP(address);
  if (kind === 4) return !refused.check(address, 'ipv4');
  return kind === 6 && global6.check(address, 'ipv6') && !refused.check(address, 'ipv6');
}

// A dns.lookup for https.get that refuses private addresses. The connection goes to the address checked here, so a
// name can't point somewhere else a moment later.
export const guardedLookup = (lookup = dns.lookup) => (host, options, done) => {
  lookup(host, { ...options, all: true }, (e, found) => {
    if (e) return done(e);
    if (!found.length || !found.every((a) => isPublic(a.address))) return done(Object.assign(new Error('Not a public address'), { code: 'EPRIVATE' }));
    return options.all ? done(null, found) : done(null, found[0].address, found[0].family);
  });
};

function checked(link, base) {
  let url;
  try { url = new URL(String(link).replace(/^webcal:/i, 'https:'), base); } catch { throw new HttpError(400, 'That calendar link is not a web address.'); }
  if (url.protocol !== 'https:' || url.port || url.username || url.password) throw new HttpError(400, 'A calendar link must start with https:// and have no port or password in it.');
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (net.isIP(host) ? !isPublic(host) : !host.includes('.') || /\.(local|localhost|internal|home\.arpa)\.?$/i.test(host)) throw new HttpError(400, 'That calendar link does not lead to a public website.');
  return url;
}

function get(url, { lookup, signal, request }) {
  return new Promise((resolve, reject) => {
    const req = request(url, { lookup, signal, agent: false, headers: { Accept: 'text/calendar', 'Accept-Encoding': 'identity', 'User-Agent': 'GoldenHour-Calendar' } }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) { res.destroy(); resolve({ next: res.headers.location }); return; }
      if (res.statusCode !== 200) { res.destroy(); reject(new Error('status')); return; }
      const chunks = [];
      let size = 0;
      res.on('data', (c) => {
        size += c.length;
        if (size > MAX_BYTES) { res.destroy(); reject(new HttpError(413, 'That calendar is too large (over 3 MB).')); } else chunks.push(c);
      });
      res.on('end', () => resolve({ text: Buffer.concat(chunks).toString('utf8') }));
      res.on('error', reject);
    });
    req.on('error', reject);
  });
}

// One reason for every kind of failure, so the answer says nothing about what is or isn't there.
const FAILED = 'That calendar link did not give a calendar. Check it, or copy the secret iCal address from your calendar again.';

export function createCalendar({ lookup = guardedLookup(), request = https.get } = {}) {
  return async function readCalendar(link) {
    const signal = AbortSignal.timeout(TIMEOUT);
    let url = checked(link);
    try {
      for (let i = 0; i <= REDIRECTS; i++) {
        const { next, text } = await get(url, { lookup, signal, request });
        if (next) { url = checked(next, url); continue; }
        if (!/^\uFEFF?\s*BEGIN:VCALENDAR/i.test(text)) break;
        return text;
      }
    } catch (e) {
      if (e instanceof HttpError) throw e;
    }
    throw new HttpError(422, FAILED, 'calendar');
  };
}
