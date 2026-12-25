// Makes the Chrome Web Store images in store/: the real dashboard with made-up content, in headless Chrome, at a time of
// day that suits each photo. Usage: node tools/screenshots.mjs [scene ...]   (macOS: sips makes the final size)
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PHOTOS } from '../extension/js/photos.js';
import { devtools } from '../tests/ui/extension.mjs';
import { serve } from '../tests/ui/serve.mjs';
import { SCENES } from './screenshots/scenes.mjs';

const CHROME = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const wanted = process.argv.slice(2);

// Runs before anything else on the page: the clock says what the scene says, and other services answer with its content.
const prepare = (scene) => `(() => {
  const Real = Date, shift = new Real(${JSON.stringify(scene.at)}).getTime() - Real.now();
  window.Date = class extends Real { constructor(...a) { if (a.length) super(...a); else super(Real.now() + shift); } static now() { return Real.now() + shift; } };
  if (window !== top || location.protocol !== 'http:') return;
  const answers = (${scene.answers || '() => []'})();
  Object.defineProperty(window, '__ghFetch', { get: () => answers, set() {} });
  if (sessionStorage.seeded) return;   // reloaded
  sessionStorage.seeded = 1;
  localStorage.clear();
  for (const [k, v] of Object.entries((${scene.storage || '() => ({})'})())) localStorage.setItem(k, JSON.stringify(v));
})()`;

// Only photos nobody has to be credited for, read from what the page really shows.
const FREE = ['CC0', 'Public domain'];
const shown = `[...document.querySelectorAll('.bg-layer.show, .ob-photo.show, body')].map((el) => getComputedStyle(el).backgroundImage).filter((x) => x.startsWith('url'))`;
function checkPhotos(name, urls) {
  const photos = urls.map((u) => PHOTOS.find((p) => [p.src, p.preview].some((x) => u.includes(x.split('?')[0].split('/').slice(-3, -1).join('/')))));
  if (!photos.length || photos.some((p) => !FREE.includes(p?.license))) throw new Error(`${name}: store images need CC0 or public domain photos, got ${photos.map((p) => (p ? `${p.id} (${p.license})` : 'an unknown one')).join(', ') || 'none'}`);
}

const server = await serve(0);
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'gh-shot-'));
// One process for the page and the cards' frames, so the made-up time reaches both.
const chrome = spawn(CHROME, ['--headless=new', '--disable-gpu', '--no-first-run', '--hide-scrollbars', `--user-data-dir=${profile}`, '--remote-debugging-pipe',
  '--disable-features=IsolateSandboxedIframes', 'about:blank'], { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] });
const send = devtools(chrome);
try {
  for (const scene of SCENES.filter((s) => !wanted.length || wanted.includes(s.name))) {
    const [width, height] = scene.size || [1280, 800];
    const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
    const run = async (expression) => {
      const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, sessionId);
      if (r.exceptionDetails) throw new Error(`${scene.name}: ${r.exceptionDetails.exception?.description || r.exceptionDetails.text}`);
      return r.result.value;
    };
    await send('Page.enable', {}, sessionId);
    await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 2, mobile: false }, sessionId);
    await send('Emulation.setTimezoneOverride', { timezoneId: 'America/Los_Angeles' }, sessionId);
    await send('Page.addScriptToEvaluateOnNewDocument', { source: prepare(scene) }, sessionId);
    await send('Page.navigate', { url: `http://127.0.0.1:${server.address().port}${scene.page || '/extension/index.html?test'}` }, sessionId);
    await sleep(4000);
    if (scene.then) await run(`(${scene.then})()`);
    await sleep(scene.wait || 5000);
    if (scene.last) { await run(`(${scene.last})()`); await sleep(2500); }
    checkPhotos(scene.name, await run(shown));
    const { data } = await send('Page.captureScreenshot', { format: 'png' }, sessionId);
    const out = path.resolve('store', `${scene.file}.png`);
    fs.writeFileSync(out, Buffer.from(data, 'base64'));
    execFileSync('sips', ['-z', String(height), String(width), out], { stdio: 'ignore' });
    console.log(`saved ${out}`);
    await send('Target.closeTarget', { targetId });
  }
} finally {
  chrome.kill('SIGKILL');
  chrome.stdio.forEach((s) => s?.destroy());
  server.close();
  await sleep(300);
  fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
