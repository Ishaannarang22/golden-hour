// Signing in inside the real extension, through Chrome's own launchWebAuthFlow. The extension is a copy whose server
// address points at a small stand-in on this computer, so nothing reaches the real one. Used by extension.mjs.
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

const TOKEN = 'stand-in-session-token';

async function standIn() {
  const seen = { challenge: '', tabs: new Set(), ops: [], imported: null, refused: 0 };
  const state = { tasks: [], notes: [], cards: [], schedules: [], view: null, goal: { text: '', date: '', done: false }, routine: { owner: '', items: [], lastCheckIn: 0, staleSince: 0 } };
  let rev = 1;
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x');
    let text = '';
    for await (const chunk of req) text += chunk;
    const body = text ? JSON.parse(text) : {};
    const json = (status, value) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(value)); };
    if (url.pathname === '/connect') {
      seen.challenge = url.searchParams.get('challenge');
      res.writeHead(302, { Location: `https://${url.searchParams.get('ext')}.chromiumapp.org/golden-hour?code=one-time&state=${encodeURIComponent(url.searchParams.get('state'))}` });
      return res.end();
    }
    if (url.pathname === '/v1/auth/exchange') {
      const right = body.code === 'one-time' && crypto.createHash('sha256').update(body.verifier).digest('base64url') === seen.challenge;
      return right ? json(200, { token: TOKEN, account: { user: { email: 'sam@example.com', name: 'Sam' }, analytics: false } }) : json(400, { error: 'Sign in again.' });
    }
    if (req.headers.authorization !== `Bearer ${TOKEN}`) { seen.refused++; return json(401, { error: 'Sign in again.' }); }
    const sync = (from, more) => json(200, { changed: Number(from ?? -1) !== rev, rev, seq: 0, state, layout: [], commands: [], poll: { visible: 200, hidden: 60_000 }, time: Date.now(), ...more });
    if (url.pathname === '/v1/import') { seen.imported = body.data; Object.assign(state, body.data); rev++; return sync(); }
    if (url.pathname === '/v1/sync') { seen.tabs.add(url.searchParams.get('tab')); return sync(url.searchParams.get('rev') ?? undefined); }
    if (url.pathname === '/v1/ops') {
      seen.tabs.add(body.tab);
      for (const { op } of body.ops) { seen.ops.push(op.type); if (op.type === 'task.add') { state.tasks.push(op.task); rev++; } }
      return sync(body.rev, { results: body.ops.map(({ opId }) => ({ opId, status: 'applied' })) });
    }
    return json(200, { ok: true });
  });
  await new Promise((resolve) => { server.listen(0, '127.0.0.1', resolve); });
  return { seen, origin: `http://127.0.0.1:${server.address().port}`, close: () => { server.closeAllConnections(); server.close(); } };
}

export async function signInTest({ send, open, until, expect, EXT }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gh-signin-'));
  const server = await standIn();
  try {
    fs.cpSync(EXT, dir, { recursive: true });
    const edit = (file, change) => fs.writeFileSync(path.join(dir, file), change(fs.readFileSync(path.join(dir, file), 'utf8')));
    const address = /https:\/\/golden-hour-tab\.vercel\.app/g;
    expect(fs.readFileSync(path.join(dir, 'js/cloud.js'), 'utf8').match(address)?.length === 1, 'the address is in one place');
    edit('js/cloud.js', (s) => s.replace(address, server.origin));
    edit('manifest.json', (s) => s.replace(address, 'http://127.0.0.1'));
    const { id } = await send('Extensions.loadUnpacked', { path: dir });
    const url = `chrome-extension://${id}/index.html`;

    const a = await open(url);
    await a.eval(`localStorage.setItem('gh.settings', JSON.stringify({ name: 'Sam', onboarding: { done: true } })); localStorage.setItem('gh.data', JSON.stringify({ tasks: [{ id: 'mine', text: 'Buy stamps', done: false, createdAt: 1 }] })); location.reload()`);
    await until(() => a.eval(`!!document.querySelector('.settings-btn')`), 'the dashboard again');
    expect(await a.eval(`import('./js/cloud.js').then((m) => m.cloud.account() === null)`), 'signed out to start');
    await a.eval(`import('./js/cloud.js').then((m) => m.cloud.signIn())`);
    await until(() => server.seen.imported?.tasks?.[0]?.id === 'mine', 'what was here is sent');
    expect(!('settings' in server.seen.imported), 'and no settings');
    expect(await a.eval(`chrome.storage.local.get('cloud').then((x) => x.cloud.token)`) === TOKEN, 'the session is in the extension’s own storage');
    expect(!(await a.eval('JSON.stringify(localStorage)')).includes(TOKEN), 'and not in the page’s');

    // A second tab is signed in too, and the two together ask as one.
    const b = await open(url);
    await until(() => b.eval(`import('./js/cloud.js').then((m) => m.cloud.connected())`), 'the second tab follows');
    server.seen.tabs.clear();
    await new Promise((r) => { setTimeout(r, 1200); });
    expect(server.seen.tabs.size === 1, `one tab asks for both, got ${server.seen.tabs.size}`);
    await b.eval(`import('./js/store.js').then((s) => { const task = { id: 'second', text: 'From the second tab', done: false, createdAt: 2 }; s.mutate((d) => d.tasks.push(task), { type: 'task.add', task }); })`);
    await until(() => a.eval(`import('./js/store.js').then((s) => s.data.tasks.some((t) => t.id === 'second'))`), 'the first tab shows it');
    await until(() => server.seen.ops.filter((x) => x === 'task.add').length === 1, 'sent once');

    await a.eval(`import('./js/cloud.js').then((m) => m.cloud.signOut())`);
    await until(() => b.eval(`import('./js/cloud.js').then((m) => m.cloud.account() === null)`), 'signed out in both');
    expect(await b.eval(`import('./js/store.js').then((s) => s.data.tasks.length)`) === 2 && !server.seen.refused, 'and everything is still here');
    for (const t of [a, b]) await send('Target.closeTarget', { targetId: t.targetId });
  } finally {
    server.close();
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
  }
}
