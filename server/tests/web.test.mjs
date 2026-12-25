import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { PAGE_HEADERS } from '../src/app.mjs';
import { EXT_ORIGIN, ORIGIN, start } from './harness.mjs';

let s, sam;
before(async () => { s = await start(); sam = await s.signIn('sam@example.com'); });
after(() => s.close());

const file = (p) => fs.readFileSync(new URL(p, import.meta.url), 'utf8');

test('headers: every answer is locked down, and static pages get the same rules', async () => {
  for (const path of ['/connect', '/v1/sync', '/nothing', '/mcp', '/unsubscribe']) {
    const { headers } = await s.call('GET', path);
    assert.equal(headers.get('x-content-type-options'), 'nosniff');
    assert.equal(headers.get('referrer-policy'), 'same-origin');
    assert.ok(headers.get('strict-transport-security'));
    assert.equal(headers.get('cache-control'), 'no-store');
  }
  const page = await s.call('GET', '/connect');
  for (const [k, v] of Object.entries(PAGE_HEADERS)) assert.equal(page.headers.get(k), v);
  const vercel = JSON.parse(file('../vercel.json'));
  const rules = Object.fromEntries(vercel.headers[0].headers.map((h) => [h.key, h.value]));
  for (const [k, v] of Object.entries(PAGE_HEADERS)) assert.equal(rules[k], v, k);
});

test('vercel.json sends every dynamic route to the function, and no static page', () => {
  const { rewrites, crons } = JSON.parse(file('../vercel.json'));
  const goes = (path) => rewrites.some((r) => new RegExp(`^${r.source}$`).test(path));
  for (const p of ['/v1/sync', '/v1/tools/put_card', '/mcp', '/connect', '/connect/consent', '/account', '/unsubscribe', '/.well-known/oauth-protected-resource/mcp', crons[0].path]) assert.ok(goes(p), p);
  for (const p of ['/', '/privacy', '/terms', '/support', '/site.css', '/connect.js', '/account.js']) assert.ok(!goes(p), p);
});

test('cors: the extension may call the API, other sites may not', async () => {
  const pre = await s.call('OPTIONS', '/v1/ops', { origin: EXT_ORIGIN });
  assert.equal(pre.status, 204);
  assert.equal(pre.headers.get('access-control-allow-origin'), EXT_ORIGIN);
  assert.match(pre.headers.get('access-control-allow-headers'), /Authorization/);
  assert.equal(pre.headers.get('access-control-allow-credentials'), null);
  assert.equal((await s.call('GET', '/v1/sync', { origin: EXT_ORIGIN, token: sam.token })).headers.get('access-control-allow-origin'), EXT_ORIGIN);
  for (const origin of ['https://evil.test', `chrome-extension://${'p'.repeat(32)}`, 'null']) {
    const res = await s.call('GET', '/v1/sync', { origin, token: sam.token });
    assert.equal(res.status, 403, origin);
    assert.equal(res.headers.get('access-control-allow-origin'), null);
    assert.equal((await s.call('OPTIONS', '/v1/sync', { origin })).headers.get('access-control-allow-origin'), null);
  }
});

test('unknown routes and methods', async () => {
  assert.equal((await s.call('GET', '/v1/nothing')).status, 404);
  assert.match((await s.call('GET', '/connect/nothing')).text, /There is nothing here/);
  const wrong = await s.call('GET', '/v1/ops');
  assert.equal(wrong.status, 405);
  assert.equal(wrong.headers.get('allow'), 'POST');
  assert.equal((await s.call('GET', '/v1/health')).body.ok, true);
});

test('pages escape what an agent or address brings', async () => {
  const evil = '<img src=x onerror=alert(1)>';
  s.neon.clients.set('evil', { client_id: 'evil', client_name: evil, client_uri: 'not an address' });
  const query = s.neon.oauthQuery({ client_id: 'evil', redirect_uri: 'http://localhost:1234/cb' });
  const page = await s.call('GET', `/connect/consent?${query}`, { cookie: sam.web });
  assert.equal(page.status, 200);
  assert.ok(!page.text.includes('<img src=x'));
  assert.match(page.text, /&lt;img src=x/);
  assert.match(page.text, /runs on your own computer/);
  assert.match(page.text, /localhost:1234/);
  assert.equal((await s.call('GET', '/connect/consent', { cookie: sam.web })).status, 400);
  assert.equal((await s.call('GET', `/connect/consent?${query}`)).status, 303, 'signed out goes to sign in first');
  assert.match((await s.call('GET', `/connect?${query}`, { cookie: sam.web })).text, /data-step="resume"/);
});

test('a problem in the database is a calm answer without details', async () => {
  const query = s.db.query;
  s.db.query = async () => { throw Object.assign(new Error('secret table sam@example.com'), { code: '55P03' }); };
  const busy = await s.call('GET', '/v1/sync', { token: sam.token });
  s.db.query = async () => { throw new Error('secret detail'); };
  const broken = await s.call('GET', '/v1/sync', { token: sam.token });
  s.db.query = query;
  assert.equal(busy.status, 503);
  assert.equal(busy.headers.get('retry-after'), '3');
  assert.equal(broken.status, 500);
  assert.doesNotMatch(busy.text + broken.text, /secret/);
});

test('the privacy page says exactly what PRIVACY.md does', () => {
  const plain = (s) => s.replace(/\s+/g, ' ').trim();
  const policy = file('../../PRIVACY.md').replace(/^# .*/, '').replace(/\[(.+?)\]\(.+?\)/g, '$1').replace(/\*\*|^(## |- )/gm, '');
  const page = file('../public/privacy.html').match(/<main>(.*)<\/main>/s)[1].replace(/<[^>]+>/g, '').replace(/&gt;/g, '>').replace(/&lt;/g, '<').replace(/&amp;/g, '&');
  assert.equal(plain(page), plain(policy));
});

test('static pages: links work, nothing runs inline, and no dashes or emojis', async () => {
  const pages = ['index', 'privacy', 'terms', 'support'];
  for (const p of pages) {
    const html = file(`../public/${p}.html`);
    assert.doesNotMatch(html, /—|–|\p{Extended_Pictographic}/u, p);
    assert.doesNotMatch(html, /<script(?![^>]*src=)|\son\w+=|style="|<style/, `${p} would be blocked by the content rules`);
    assert.match(html, /<title>[^<]+<\/title>/);
    assert.match(html, /<meta name="viewport"/);
    for (const [, href] of html.matchAll(/(?:href|src)="(\/[^"#]*)/g)) {
      const known = href === '/' || ['/account', '/connect'].includes(href) || ['', '.html'].some((ext) => fs.existsSync(new URL(`../public${href}${ext}`, import.meta.url)));
      assert.ok(known, `${p} links to ${href}`);
    }
  }
  for (const [p, body] of [['/connect', {}], ['/account', { cookie: sam.web }]]) assert.doesNotMatch((await s.call('GET', p, body)).text, /—|–|<script(?![^>]*src=)|\son\w+=|style="/, p);
  assert.equal(ORIGIN, s.config.origin);
});
