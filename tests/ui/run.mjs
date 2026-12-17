// Runs the UI tests in headless Chrome (the page suite, then the extension suite in extension.mjs) and prints the results. Exits 1 on any failure.
// Usage: node tests/ui/run.mjs   (set CHROME=/path/to/chrome if Chrome isn't in the default place)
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

const server = await serve(0);
const url = `http://127.0.0.1:${server.address().port}/tests/ui/runner.html`;
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'gh-chrome-'));
const args = ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', `--user-data-dir=${profile}`,
  '--autoplay-policy=no-user-gesture-required', '--window-size=1440,900', '--virtual-time-budget=300000',
  ...(process.env.CI ? ['--no-sandbox'] : []),   // CI runners block Chrome's sandbox
  '--dump-dom', url];

const chrome = spawn(CHROME, args, { stdio: ['ignore', 'pipe', 'ignore'] });
let html = '';
chrome.stdout.on('data', (c) => { html += c; });
const code = await new Promise((resolve) => chrome.on('close', resolve));
server.close();
fs.rmSync(profile, { recursive: true, force: true });

const b64 = html.match(/data-b64="([^"]*)"/)?.[1];
if (!b64) { console.error(`No results (chrome exited ${code}). Open ${url} in a browser to debug.`); process.exit(1); }
const results = [...JSON.parse(Buffer.from(b64, 'base64').toString('utf8')), ...await runExtensionTests(CHROME)];
for (const r of results) console.log(`${r.ok ? '✓' : '✗'} ${r.name}${r.ok ? '' : `\n    ${r.error}`}`);
const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
