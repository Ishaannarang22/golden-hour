// Runs the server on this computer: npm run dev, then open http://localhost:8787
// Without DATABASE_URL it uses a database in memory. Without NEON_AUTH_BASE_URL, sign-in is a stand-in and the code
// is printed here. Emails and analytics go nowhere unless their keys are set. Never used in production.
import fs from 'node:fs';
import http from 'node:http';
import { Readable } from 'node:stream';
import { createApp } from '../src/app.mjs';
import { readConfig } from '../src/config.mjs';
import { migrate } from '../src/migrate.mjs';
import { AUTH_URL, fakeNeon } from './fake-neon.mjs';

const port = Number(process.env.PORT) || 8787;
const config = readConfig({ PUBLIC_ORIGIN: `http://localhost:${port}`, ...process.env });
let db;
if (process.env.DATABASE_URL) db = (await import('../src/db.mjs')).pgDb(process.env.DATABASE_URL);
else {
  const { PGlite } = await import('@electric-sql/pglite');
  db = (await import('../src/db.mjs')).pgliteDb(new PGlite());
}
await migrate(db);
let fetch = globalThis.fetch;
if (!config.authUrl) {
  config.authUrl = AUTH_URL;
  const fake = await fakeNeon({ mcpUrl: config.mcpUrl, origin: config.origin, log: console.log });
  fetch = (url, init) => (String(url).startsWith(AUTH_URL) ? fake.fetch(url, init) : globalThis.fetch(url, init));
  console.log(`Try an agent's sign-in: ${config.origin}/connect?${fake.oauthQuery()}`);
}
const app = createApp({ db, config, fetch });

const TYPES = { html: 'text/html; charset=utf-8', css: 'text/css', js: 'text/javascript', png: 'image/png', jpg: 'image/jpeg', svg: 'image/svg+xml', txt: 'text/plain' };
const { headers: rules } = JSON.parse(fs.readFileSync(new URL('../vercel.json', import.meta.url), 'utf8'));
const pageHeaders = Object.fromEntries(rules[0].headers.map((h) => [h.key, h.value]));
// Static pages the way Vercel serves public/: /privacy is privacy.html.
function staticFile(path) {
  if (!/^\/[\w./-]*$/.test(path) || path.includes('..')) return null;
  for (const p of path === '/' ? ['index.html'] : [path.slice(1), `${path.slice(1)}.html`]) {
    const file = new URL(`../public/${p}`, import.meta.url);
    if (/\.\w+$/.test(p) && fs.existsSync(file)) return { body: fs.readFileSync(file), type: TYPES[p.split('.').pop()] };
  }
  return null;
}

http.createServer(async (req, res) => {
  const url = new URL(req.url, config.origin);
  const file = req.method === 'GET' && staticFile(url.pathname);
  if (file) { res.writeHead(200, { ...pageHeaders, 'Content-Type': file.type }); res.end(file.body); return; }
  const answer = await app(new Request(url, { method: req.method, headers: Object.entries(req.headers).map(([k, v]) => [k, String(v)]), ...(['GET', 'HEAD'].includes(req.method) ? {} : { body: Readable.toWeb(req), duplex: 'half' }) }));
  res.statusCode = answer.status;
  answer.headers.forEach((v, k) => { if (k !== 'set-cookie') res.setHeader(k, v); });
  if (answer.headers.getSetCookie().length) res.setHeader('set-cookie', answer.headers.getSetCookie());
  res.end(Buffer.from(await answer.arrayBuffer()));
}).listen(port, '127.0.0.1', () => console.log(`Golden Hour server: ${config.origin}`));
