// Builds the Chrome Web Store upload: dist/golden-hour-<version>.zip with the committed extension/ folder only, so
// work in progress never ships. Usage: npm run package   (runs the tests first unless you pass --skip-tests)
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const git = (...args) => execFileSync('git', args, { maxBuffer: 1 << 28 });
const manifest = JSON.parse(git('show', 'HEAD:extension/manifest.json'));
const out = path.resolve(`dist/golden-hour-${manifest.version}.zip`);
const dir = path.resolve('dist/store-build');

const dirty = git('status', '--porcelain', '--', 'extension').toString().trim();
if (dirty) console.warn(`Not committed, so not in the zip:\n${dirty}\n`);

if (!process.argv.includes('--skip-tests')) execFileSync('npm', ['test'], { stdio: 'inherit' });

fs.rmSync(dir, { recursive: true, force: true });
fs.mkdirSync(dir, { recursive: true });
execFileSync('tar', ['-xf', '-', '-C', dir, '--strip-components=1'], { input: git('archive', 'HEAD', 'extension') });

// Checks the store would otherwise reject.
for (const file of Object.values(manifest.icons)) {
  if (!fs.existsSync(path.join(dir, file))) throw new Error(`Missing icon ${file}`);
}
if (manifest.description.length > 132) throw new Error('Description is over 132 characters');
if ('key' in manifest) throw new Error('Remove "key" from manifest.json: the store does not accept it');

fs.rmSync(out, { force: true });
execFileSync('zip', ['-r', '-q', '-X', out, '.'], { cwd: dir });
fs.rmSync(dir, { recursive: true });
console.log(`\nPackaged ${out}, version ${manifest.version} (${Math.round(fs.statSync(out).size / 1024)} KB).`);
console.log('Upload it at https://chrome.google.com/webstore/devconsole. Each upload needs a higher version than the last one.');
