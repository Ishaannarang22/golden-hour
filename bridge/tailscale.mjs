// Finding this computer's Tailscale address and turning on Funnel, so a cloud agent can reach the bridge.
// GOLDEN_HOUR_TAILSCALE points at another tailscale command (the tests use a fake one).
import { execFile } from 'node:child_process';
import fs from 'node:fs';

const PLACES = ['/usr/local/bin/tailscale', '/opt/homebrew/bin/tailscale', '/usr/bin/tailscale', '/Applications/Tailscale.app/Contents/MacOS/Tailscale'];
export const findTailscale = () => [].concat(process.env.GOLDEN_HOUR_TAILSCALE ?? PLACES).find((p) => fs.existsSync(p)) || '';

const run = (bin, args, timeout) => new Promise((resolve) => {
  execFile(bin, args, { timeout }, (err, stdout, stderr) => resolve({ ok: !err, out: `${stdout}\n${stderr}`, stdout: String(stdout) }));
});
const parse = (s) => { try { return JSON.parse(s); } catch { return null; } };

// { found, running, address, funnel }: funnel is true when this port is already served on the address.
export async function tailscaleStatus(port, bin = findTailscale()) {
  if (!bin) return { found: false, running: false, address: '', funnel: false };
  const status = parse((await run(bin, ['status', '--json'], 5000)).stdout);
  const host = String(status?.Self?.DNSName || '').replace(/\.$/, '');
  if (status?.BackendState !== 'Running' || !host) return { found: true, running: false, address: '', funnel: false };
  const serve = parse((await run(bin, ['funnel', 'status', '--json'], 5000)).stdout) || {};
  const funnel = !!serve.AllowFunnel?.[`${host}:443`] && JSON.stringify(serve.Web?.[`${host}:443`] || {}).includes(`127.0.0.1:${port}`);
  return { found: true, running: true, address: `https://${host}`, funnel };
}

// Turns Funnel on for this port in the background. When the tailnet hasn't allowed Funnel yet, Tailscale prints
// a page to allow it: that comes back as `allow`.
export async function startFunnel(port, bin = findTailscale()) {
  const r = await run(bin, ['funnel', '--bg', `http://127.0.0.1:${port}`], 15_000);
  return { ok: r.ok, allow: r.out.match(/https:\/\/login\.tailscale\.com\/\S+/)?.[0] || '' };
}
