// Builds the Chrome Web Store upload: dist/golden-hour-<version>.zip containing only extension/.
// Usage: npm run package   (runs the tests first unless you pass --skip-tests)
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const manifest = JSON.parse(fs.readFileSync('extension/manifest.json', 'utf8'));
const out = path.resolve(`dist/golden-hour-${manifest.version}.zip`);

// Sanity checks the store would otherwise reject.
for (const size of Object.keys(manifest.icons)) {
  if (!fs.existsSync(path.join('extension', manifest.icons[size]))) throw new Error(`Missing icon ${manifest.icons[size]}`);
}
if (manifest.description.length > 132) throw new Error('Description is over 132 characters');

if (!process.argv.includes('--skip-tests')) execFileSync('npm', ['test'], { stdio: 'inherit' });

fs.mkdirSync('dist', { recursive: true });
if (fs.existsSync(out)) fs.unlinkSync(out);
execFileSync('zip', ['-r', '-q', '-X', out, '.', '-x', '*.DS_Store'], { cwd: 'extension' });
console.log(`\nPackaged ${out} (${Math.round(fs.statSync(out).size / 1024)} KB). Upload it at https://chrome.google.com/webstore/devconsole`);
