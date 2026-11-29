// Captures the Chrome Web Store screenshots (1280x800) with headless Chrome into store/.
// Usage: node tools/screenshots.mjs
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { serve } from '../tests/ui/serve.mjs';

const CHROME = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const SCENES = ['main', 'focus', 'tasks', 'agents', 'settings'];
const server = await serve(0);
fs.mkdirSync('store', { recursive: true });

for (const [i, scene] of SCENES.entries()) {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'gh-shot-'));
  const out = path.resolve(`store/screenshot-${i + 1}-${scene}.png`);
  const url = `http://127.0.0.1:${server.address().port}/tools/screenshots/shot.html?scene=${scene}`;
  await new Promise((resolve) => {
    spawn(CHROME, ['--headless=new', '--disable-gpu', '--hide-scrollbars', `--user-data-dir=${profile}`, '--window-size=1280,800',
      '--virtual-time-budget=25000', `--screenshot=${out}`, url], { stdio: 'ignore' }).on('close', resolve);
  });
  fs.rmSync(profile, { recursive: true, force: true });
  console.log(fs.existsSync(out) ? `saved ${out}` : `failed ${scene}`);
}
server.close();
