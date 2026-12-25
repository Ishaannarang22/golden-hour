// Runs the UI tests in headless Chrome (the page suite in parts, and the extension suite in extension.mjs) and prints the results. Exits 1 on any failure.
// Usage: node tests/ui/run.mjs             everything, two Chromes at a time (UI_JOBS=1 for a computer low on memory)
//        node tests/ui/run.mjs --part 2/4  one part, as GitHub runs it (the extension suite goes with the first)
// Set CHROME=/path/to/chrome if Chrome isn't in the default place.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { serve } from './serve.mjs';
import { runExtensionTests } from './extension.mjs';

const CHROME = process.env.CHROME || [
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser',
].find((p) => fs.existsSync(p));
if (!CHROME) { console.error('Chrome not found. Set CHROME=/path/to/chrome'); process.exit(2); }

const PARTS = Math.max(1, Number(process.env.UI_PARTS) || 4);   // another number cuts the suite elsewhere, which shows tests that lean on each other
const arg = process.argv[process.argv.indexOf('--part') + 1];
const only = process.argv.includes('--part') ? arg : '';
if (only && !/^[1-9]\d*\/[1-9]\d*$/.test(only)) { console.error('--part needs a number like 2/4'); process.exit(2); }
const [part, parts] = (only || `0/${PARTS}`).split('/').map(Number);
if (part > parts) { console.error(`There is no part ${only}`); process.exit(2); }

const server = await serve(0);

const LIMIT = 90_000;  // a part takes seconds; longer means Chrome itself is stuck

async function runPart(n, again = false) {
  const url = `http://127.0.0.1:${server.address().port}/tests/ui/runner.html?part=${n}/${parts}`;
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'gh-chrome-'));
  const chrome = spawn(CHROME, ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', `--user-data-dir=${profile}`,
    '--autoplay-policy=no-user-gesture-required', '--window-size=1440,900', '--virtual-time-budget=300000', '--accept-lang=en-US',
    ...(process.env.CI ? ['--no-sandbox'] : []),   // CI runners block Chrome's sandbox
    '--dump-dom', url], { stdio: ['ignore', 'pipe', 'ignore'] });
  let html = '';
  chrome.stdout.on('data', (c) => { html += c; });
  const limit = setTimeout(() => chrome.kill('SIGKILL'), LIMIT);
  const code = await new Promise((resolve) => chrome.on('close', resolve));
  clearTimeout(limit);
  fs.rmSync(profile, { recursive: true, force: true, maxRetries: 3 });
  const b64 = html.match(/data-b64="([^"]*)"/)?.[1];
  if (!b64 && !again) {
    console.log(`Part ${n}/${parts}: Chrome gave no results (${code ?? 'stopped at the time limit'}), starting it once more`);
    return runPart(n, true);
  }
  if (!b64) return [{ name: `Part ${n}/${parts}`, ok: false, error: `No results (chrome exited ${code}). To debug, run node tests/ui/serve.mjs and open runner.html?part=${n}/${parts}` }];
  return JSON.parse(Buffer.from(b64, 'base64').toString('utf8'));
}

const jobs = only ? [() => runPart(part)] : Array.from({ length: parts }, (_, i) => () => runPart(i + 1));
if (part <= 1) jobs.push(() => runExtensionTests(CHROME));
const results = jobs.map(() => []);
let next = 0;
const worker = async () => {
  while (next < jobs.length) {
    const i = next++;
    const t0 = Date.now();
    results[i] = await jobs[i]();
    console.log(`Part ${i + 1} of ${jobs.length} finished in ${Math.round((Date.now() - t0) / 1000)}s`);
  }
};
await Promise.all(Array.from({ length: Math.max(1, Number(process.env.UI_JOBS) || 2) }, worker));
server.close();

// The first and last tests run in every part: they count once, and as failed if they failed anywhere.
const byName = new Map();
for (const r of results.flat()) if (!byName.has(r.name) || !r.ok) byName.set(r.name, r);
for (const r of byName.values()) console.log(`${r.ok ? '✓' : '✗'} ${r.name}${r.ok ? '' : `\n    ${r.error}`}`);
const failed = [...byName.values()].filter((r) => !r.ok).length;
console.log(`\n${byName.size - failed}/${byName.size} passed`);
process.exit(failed ? 1 : 0);
