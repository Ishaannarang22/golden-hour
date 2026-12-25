import test from 'node:test';
import assert from 'node:assert/strict';
import https from 'node:https';
import net from 'node:net';
import { EventEmitter } from 'node:events';
import { createCalendar, guardedLookup, isPublic } from '../src/calendar.mjs';
import { ORIGIN, start } from './harness.mjs';

const ICS = 'BEGIN:VCALENDAR\r\nEND:VCALENDAR\r\n';
// Stands in for https.get: a table of address -> [status, headers, body].
const web = (table, asked = []) => (url, options, done) => {
  asked.push(url.href);
  const [status, headers = {}, body = ''] = table[url.href] || [404];
  const res = Object.assign(new EventEmitter(), { statusCode: status, headers, destroy() {} });
  queueMicrotask(() => { done(res); for (const c of [].concat(body)) res.emit('data', Buffer.from(c)); res.emit('end'); });
  return new EventEmitter();
};

test('calendar: which addresses are public', () => {
  for (const a of ['8.8.8.8', '172.15.0.1', '172.32.0.1', '2606:4700::1111', '2a00:1450:4001::200e']) assert.ok(isPublic(a), a);
  for (const a of ['127.0.0.1', '10.1.2.3', '172.16.0.1', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '224.0.0.1', '255.255.255.255', '::1', '::', 'fe80::1', 'fd00::1', '::ffff:127.0.0.1', '::ffff:8.8.8.8', '64:ff9b::7f00:1', '2002:7f00:1::', '2001:db8::1', 'example.com', '']) assert.ok(!isPublic(a), a);
});

test('calendar: refuses anything but an https address of a public site, before connecting', async () => {
  const asked = [];
  const read = createCalendar({ request: web({}, asked) });
  for (const url of ['http://calendar.example.com/a.ics', 'https://127.0.0.1/a', 'https://2130706433/', 'https://0x7f.1/', 'https://[::1]/', 'https://[::ffff:10.0.0.1]/', 'https://169.254.169.254/latest', 'https://localhost/', 'https://db.internal/', 'https://printer.local/', 'https://calendar.example.com:8443/', 'https://a:b@calendar.example.com/', 'file:///etc/passwd', 'nonsense', '']) {
    await assert.rejects(read(url), (e) => e.status === 400, url);
  }
  assert.deepEqual(asked, []);
});

test('calendar: a name that leads to a private address never gets a connection', async () => {
  let connections = 0;
  const server = net.createServer((c) => { connections += 1; c.destroy(); });
  await new Promise((r) => { server.listen(0, '127.0.0.1', r); });
  for (const answer of [[{ address: '127.0.0.1', family: 4 }], [{ address: '8.8.8.8', family: 4 }, { address: '10.0.0.1', family: 4 }], []]) {
    const lookup = guardedLookup((host, options, done) => done(null, answer));
    const read = createCalendar({ lookup, request: (url, options, done) => https.get({ ...options, host: url.hostname, port: server.address().port, path: '/' }, done) });
    await assert.rejects(read('https://rebind.example.com/a.ics'), (e) => e.status === 422);
  }
  assert.equal(connections, 0);
  server.close();
});

test('calendar: follows a few redirects, checking each, and returns only calendars', async () => {
  const at = (p) => `https://cal.example.com/${p}`;
  const read = createCalendar({ request: web({
    [at('ok')]: [200, {}, ICS], [at('moved')]: [302, { location: '/ok' }], [at('inside')]: [302, { location: 'https://10.0.0.1/' }], [at('down')]: [302, { location: 'http://cal.example.com/ok' }],
    [at('loop')]: [302, { location: '/loop' }], [at('page')]: [200, {}, '<html>HIDDEN'], [at('big')]: [200, {}, Array(4).fill('x'.repeat(1_000_000))],
  }) });
  assert.equal(await read(at('ok')), ICS);
  assert.equal(await read('webcal://cal.example.com/moved'), ICS);
  await assert.rejects(read(at('inside')), (e) => e.status === 400);
  await assert.rejects(read(at('down')), (e) => e.status === 400);
  for (const p of ['loop', 'page', 'nothing']) await assert.rejects(read(at(p)), (e) => e.status === 422 && !e.message.includes('HIDDEN'), p);
  await assert.rejects(read(at('big')), (e) => e.status === 413);
});

test('calendar: only for someone signed in, from the extension, and limited', async () => {
  const s = await start({ readCalendar: async () => ICS });
  const sam = await s.signIn('sam@example.com');
  const post = (o) => s.call('POST', '/v1/calendar', { body: { url: 'https://cal.example.com/ok' }, ...o });
  assert.equal((await post({ token: sam.token })).body.ics, ICS);
  assert.equal((await post({})).status, 401);
  assert.equal((await post({ cookie: sam.web, origin: ORIGIN })).status, 401);
  await s.db.query('update rate_limits set count = 1000');
  assert.equal((await post({ token: sam.token })).status, 429);
  assert.ok(!JSON.stringify((await s.db.query('select * from snapshots')).rows).includes('cal.example.com'));
  await s.close();
});
