// Builds dist/golden-hour-mac-setup.zip: the bridge with its core, the extension and Setup.command, to send to another Mac.
// Packs the committed files only, so nothing local (tokens, data) can slip in.   Usage: npm run mac-setup
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const dir = path.resolve('dist/Golden Hour Setup');
const zip = path.resolve('dist/golden-hour-mac-setup.zip');
fs.rmSync(dir, { recursive: true, force: true });
fs.rmSync(zip, { force: true });
fs.mkdirSync(path.join(dir, 'app'), { recursive: true });
const tar = execFileSync('git', ['archive', 'HEAD', 'bridge', 'core', 'extension', 'package.json'], { maxBuffer: 1 << 28 });
execFileSync('tar', ['-xf', '-', '-C', path.join(dir, 'app')], { input: tar });
fs.writeFileSync(path.join(dir, 'Setup.command'), execFileSync('git', ['show', 'HEAD:setup/Setup.command']), { mode: 0o755 });
execFileSync('ditto', ['-c', '-k', '--norsrc', '--keepParent', dir, zip]);
fs.rmSync(dir, { recursive: true });
console.log(`Built ${zip} (${Math.round(fs.statSync(zip).size / 1024)} KB)`);
