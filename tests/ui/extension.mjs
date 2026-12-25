// Loads the real extension into headless Chrome and checks what only the extension does: soundscapes play in an
// offscreen document, so they carry on through a reload of the new tab, and stop when the tab closes or leaves.
// Chrome is driven over the DevTools pipe (Extensions.loadUnpacked needs it). Run by run.mjs after the page tests.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { signInTest } from './signin.mjs';
import { makeZip, makeUpdates, mapleCity } from '../fixtures/transit.js';

const EXT = path.resolve(process.env.EXTENSION_DIR || path.join(path.dirname(fileURLToPath(import.meta.url)), '../../extension'));   // EXTENSION_DIR: another copy, as unpacked from the store package
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function expect(cond, msg) { if (!cond) throw new Error(msg); }

export function devtools(chrome) {
  let id = 0;
  let buf = '';
  const waiting = new Map();
  chrome.stdio[4].on('data', (chunk) => {
    buf += chunk;
    for (let i; (i = buf.indexOf('\0')) >= 0; buf = buf.slice(i + 1)) {
      const m = JSON.parse(buf.slice(0, i));
      if (m.id && waiting.has(m.id)) { waiting.get(m.id)(m); waiting.delete(m.id); }
    }
  });
  // Chrome can lose an answer when a page closes at the wrong moment: that fails the test instead of waiting forever.
  return (method, params = {}, sessionId) => new Promise((resolve, reject) => {
    const limit = setTimeout(() => reject(new Error(`${method}: no answer from Chrome in 20 s (${String(params.expression || '').slice(0, 80)})`)), 20_000);
    waiting.set(++id, (m) => { clearTimeout(limit); if (m.error) reject(new Error(`${method}: ${m.error.message}`)); else resolve(m.result); });
    chrome.stdio[3].write(`${JSON.stringify({ id, method, params, sessionId })}\0`);
  });
}

export async function runExtensionTests(CHROME) {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'gh-ext-'));
  const chrome = spawn(CHROME, ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    `--user-data-dir=${profile}`, '--enable-unsafe-extension-debugging', '--remote-debugging-pipe', '--window-size=1440,900',
    ...(process.env.CI ? ['--no-sandbox'] : []), 'about:blank'], { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] });
  const send = devtools(chrome);
  const results = [];
  try {
    const { id: extId } = await send('Extensions.loadUnpacked', { path: EXT });
    const base = `chrome-extension://${extId}`;

    async function evaluate(session, expression) {
      const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, session);
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
      return r.result.value;
    }
    async function until(fn, what, timeout = 5000) {
      const t0 = Date.now();
      for (;;) {
        let v;
        try { v = await fn(); } catch { v = false; }
        if (v) return v;
        if (Date.now() - t0 > timeout) throw new Error(`Timed out waiting for: ${what}`);
        await sleep(50);
      }
    }
    async function open(url = `${base}/index.html`) {
      const { targetId } = await send('Target.createTarget', { url });
      const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
      const tab = { targetId, session: sessionId, eval: (expr) => evaluate(sessionId, expr) };
      await until(() => tab.eval('!!document.querySelector(".scene")'), 'the dashboard');
      return tab;
    }
    async function reload(tab) {
      await tab.eval('window.__before = 1');
      await send('Page.reload', {}, tab.session);
      await until(() => tab.eval('!window.__before && !!document.querySelector(".scene")'), 'the reloaded dashboard');
    }
    const sounds = (tab, expr) => tab.eval(`import('./js/sounds.js').then((m) => ${expr})`);
    const pill = (tab) => tab.eval(`(() => { const p = document.querySelector('.sound-pill'); return p && !p.hidden ? p.querySelector('.sp-label').textContent : ''; })()`);

    // The offscreen player, as its own hub and engine see it; null when there is none.
    let player = null;
    async function heard() {
      const { targetInfos } = await send('Target.getTargets');
      const t = targetInfos.find((x) => x.url === `${base}/offscreen.html`);
      if (!t) return null;
      if (player?.targetId !== t.targetId) {
        const { sessionId } = await send('Target.attachToTarget', { targetId: t.targetId, flatten: true });
        player = { targetId: t.targetId, sessionId };
      }
      return evaluate(player.sessionId, `Promise.all([import('./js/offscreen.js'), import('./js/soundengine.js')])
        .then(([o, e]) => ({ ...o.hub.state(), engine: e.state() }))`);
    }
    // Reloads the tab while listening to the player every 40 ms: the sound must never stop or start over.
    async function reloadListening(tab) {
      const before = await heard();
      const samples = [];
      let on = true;
      const listen = (async () => { while (on) { samples.push(await heard().catch(() => null)); await sleep(40); } })();
      await reload(tab);
      await sleep(300);
      on = false;
      await listen;
      expect(samples.length > 3, `listened ${samples.length} times`);
      const broke = samples.find((s) => s?.engine.id !== before.engine.id || s.engine.startedAt !== before.engine.startedAt || !s.engine.running);
      expect(!broke, `the sound broke off during the reload: ${JSON.stringify(broke)}`);
      return before;
    }

    const tests = [
      ['Extension: a soundscape keeps playing through a reload, at the same volume', async () => {
        const a = await open();
        await a.eval(`localStorage.setItem('gh.settings', JSON.stringify({ name: 'Sam', onboarding: { done: true } }))`);
        await reload(a);
        await a.eval(`document.querySelector('[data-widget="sounds"] .tile').click(); document.querySelector('.scene').click()`);
        await until(async () => (await heard())?.engine.id === 'rain', 'rain playing in the offscreen document');
        await a.eval(`(() => { const v = document.querySelector('.sp-vol'); v.value = '0.3'; v.dispatchEvent(new Event('input')); })()`);
        await until(async () => (await heard())?.engine.volume === 0.3, 'volume 0.3');
        await reloadListening(a);
        const after = await heard();
        expect(after.engine.volume === 0.3 && !after.engine.paused, `same volume, still playing: ${JSON.stringify(after.engine)}`);
        await until(async () => (await pill(a)) === 'Rainfall', 'the pill shows Rainfall after the reload');
        expect(await sounds(a, `m.playing() === 'rain' && !m.isPaused()`), 'the page knows rain is playing');
        await a.eval(`document.querySelector('[data-widget="sounds"] .tile').click()`);
        expect(await a.eval(`document.querySelector('.scene.on .scene-name')?.textContent`) === 'Rainfall', 'Rainfall marked on in the panel');
        tabs.a = a;
      }],

      ['Extension: a paused soundscape stays paused through a reload, then plays on', async () => {
        const { a } = tabs;
        await a.eval(`document.querySelector('.sound-pill .sp-toggle').click()`);
        await until(async () => (await heard())?.engine.paused, 'paused');
        const { engine } = await heard();
        await reload(a);
        await until(async () => (await pill(a)) === 'Rainfall', 'the pill stays');
        expect(await sounds(a, 'm.isPaused()'), 'shown paused');
        expect((await heard()).engine.paused, 'still paused in the player');
        await a.eval(`document.querySelector('.sound-pill .sp-toggle').click()`);
        await until(async () => { const s = await heard(); return !s.engine.paused && s.engine.startedAt === engine.startedAt; }, 'the same rain plays on');
      }],

      ['Extension: focus mode’s sound carries on through a reload', async () => {
        const { a } = tabs;
        await sounds(a, 'm.stop(0.1)');
        await until(async () => !(await heard())?.engine.id, 'stopped');
        await a.eval(`Promise.all([import('./js/store.js'), import('./js/focus.js')]).then(([s, f]) => {
          s.settings.timer.focusSound = 'ocean'; s.saveSettings(); f.enter();
        })`);
        await until(async () => (await heard())?.engine.id === 'ocean', 'ocean starts with focus');
        await reloadListening(a);
        expect(await a.eval(`document.body.classList.contains('focus-mode')`), 'still in focus mode');
        await until(async () => (await pill(a)) === 'Ocean', 'the pill shows Ocean');
      }],

      ['Extension: closing the tab stops the sound at once, and other tabs follow', async () => {
        const { a } = tabs;
        const b = await open();
        await until(async () => (await pill(b)) === 'Ocean', 'a second tab shows what plays');
        await send('Target.closeTarget', { targetId: a.targetId });
        await until(async () => !(await heard())?.id, 'the sound ends when its tab closes, well before the grace', 1300);
        await until(async () => (await pill(b)) === '', 'the other tab’s pill goes away');
        await until(async () => !(await heard()), 'the offscreen document closes', 8000);
        tabs.b = b;
      }],

      ['Extension: leaving Golden Hour in that tab stops the sound', async () => {
        const { b } = tabs;
        await b.eval(`import('./js/sounds.js').then((m) => m.play('wind'))`);
        await until(async () => (await heard())?.engine.id === 'wind', 'wind playing');
        await send('Page.navigate', { url: 'about:blank' }, b.session);
        await sleep(800);
        expect((await heard())?.engine.id === 'wind', 'still playing within the grace a reload gets');
        await until(async () => !(await heard())?.id, 'stopped once the tab has gone elsewhere', 4000);
      }],

      ['Extension: a timetable file is read in a worker, with live times, and kept for the next tab', async () => {
        const c = await open();
        const feed = await makeZip(mapleCity(Array.from({ length: 72 }, (_, i) => ({ id: `t${i}`, at: i * 1200 + 600 })), { zone: 'UTC' }));
        const live = makeUpdates(Array.from({ length: 72 }, (_, i) => ({ id: `t${i}`, delay: 120 })), Date.now());
        const file = (bytes) => `URL.createObjectURL(new Blob([Uint8Array.from(atob('${Buffer.from(bytes).toString('base64')}'), (x) => x.charCodeAt(0))]))`;
        await c.eval(`import('./js/store.js').then((s) => {
          const url = ${file(feed)};
          window.chrome.permissions.contains = async () => true;   // a file held by the page needs no permission
          Object.assign(s.settings.transit, { agency: 'my-maple', stop: 'main-e', own: [{ id: 'my-maple', name: 'Maple City', type: 'gtfs', url, realtime: ${file(live)}, open: true }] });
          s.saveSettings({ show: { ...s.settings.show, transit: true } });
        })`);
        await until(() => c.eval(`document.querySelectorAll('.transit .tr-row.live:not(.tr-ghost)').length === 3`), 'three live departures');
        expect(await c.eval(`document.querySelector('.transit .tr-stop').textContent`) === 'Main St, at 5th', 'the stop has its name');
        expect(await c.eval(`document.querySelector('.transit .tr-sub').textContent.includes('2 min late')`), 'the delay shows');
        const kept = await c.eval(`new Promise((done) => { const r = indexedDB.open('gh-transit'); r.onsuccess = () => { const g = r.result.transaction('timetable').objectStore('timetable').getAll(); g.onsuccess = () => { r.result.close(); done(g.result.map((x) => x.stop)); }; }; })`);
        expect(kept.join() === 'main-e', `one stop's timetable is kept, got ${kept}`);
        await c.eval(`import('./js/store.js').then((s) => { Object.assign(s.settings.transit, { agency: null, stop: null, own: [] }); s.saveSettings({ show: { ...s.settings.show, transit: false } }); })`);
      }],

      ['Extension: a new install may search and play sound, and nothing that needs asking first', async () => {
        const c = await open();
        const has = await c.eval(`({ search: typeof chrome.search?.query, offscreen: !!chrome.offscreen, bookmarks: !!chrome.bookmarks, top: !!chrome.topSites })`);
        expect(has.search === 'function' && has.offscreen && !has.bookmarks && !has.top, `got ${JSON.stringify(has)}`);
      }],

      ['Extension: bookmarks granted before icons came from Chrome show a letter, never a broken image', async () => {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gh-icons-'));
        try {
          fs.cpSync(EXT, dir, { recursive: true });
          const file = path.join(dir, 'manifest.json');
          const manifest = JSON.parse(fs.readFileSync(file, 'utf8'));
          manifest.permissions.push('bookmarks', 'topSites');   // held already; the icons still have to be asked for
          manifest.optional_permissions = ['favicon', 'tabs'];
          fs.writeFileSync(file, JSON.stringify(manifest));
          const { id } = await send('Extensions.loadUnpacked', { path: dir });
          const c = await open(`chrome-extension://${id}/index.html`);
          await c.eval(`chrome.bookmarks.create({ parentId: '1', title: 'Example', url: 'https://www.example.com/' })
            .then(() => import('./js/store.js')).then((s) => s.saveSettings({ linksOpts: { ...s.settings.linksOpts, bookmarksBar: true } }))`);
          await until(() => c.eval(`document.querySelector('.bookmarks-bar a.bm .site-letter')?.textContent === 'e' && !document.querySelector('.bookmarks-bar img')`), 'the letter in the bar');
          await send('Target.closeTarget', { targetId: c.targetId });
        } finally { fs.rmSync(dir, { recursive: true, force: true }); }
      }],

      ['Extension: signing in through Chrome’s own window, one tab asking for all, and signing out', () => signInTest({ send, open, until, expect, EXT })],
    ];
    const tabs = {};
    for (const [name, fn] of tests) {
      try { await fn(); results.push({ name, ok: true }); } catch (e) { results.push({ name, ok: false, error: e.message }); }
    }
  } catch (e) {
    results.push({ name: 'Extension: loads in headless Chrome', ok: false, error: e.message });
  } finally {
    chrome.kill('SIGKILL');
    chrome.stdio.forEach((s) => s?.destroy());
    await sleep(300);
    fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
  return results;
}
