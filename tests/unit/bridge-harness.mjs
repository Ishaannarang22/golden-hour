// Starting real bridges for the tests: a spare port, a throwaway data folder, and a wait until it answers.
import { spawn } from 'node:child_process';
import net from 'node:net';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const tempHome = (prefix = 'gh-test-') => fs.mkdtempSync(path.join(os.tmpdir(), prefix));
export const readConfig = (home) => JSON.parse(fs.readFileSync(path.join(home, 'config.json'), 'utf8'));

// A port nothing is listening on right now.
export function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer().once('error', reject).listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); });
  });
}

// Resolves with the process once the bridge answers at all (with --public, /api/health says 401).
export async function startBridge(port, home, { args = [], env = {} } = {}) {
  const p = spawn(process.execPath, ['bridge/server.mjs', ...args], { env: { ...process.env, PORT: String(port), GOLDEN_HOUR_HOME: home, ...env }, stdio: 'ignore' });
  for (let i = 0; i < 50; i++) {
    try { if (await fetch(`http://127.0.0.1:${port}/api/health`)) return p; } catch { /* starting */ }
    await sleep(100);
  }
  p.kill();
  throw new Error('bridge did not start');
}

export async function stopBridge(p) {
  if (p.exitCode != null || p.signalCode != null) return;
  const gone = new Promise((r) => p.once('exit', r));
  p.kill();
  await gone;
}
