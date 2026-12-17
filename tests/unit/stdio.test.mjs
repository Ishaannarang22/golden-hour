// A --stdio process that forwards to a running bridge must never write its own, older copy of the state.
// It waits for one turn of the bridge's 20 s housekeeping, so it lives in its own file and runs beside the others.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { startBridge, stopBridge, tempHome, freePort, sleep } from './bridge-harness.mjs';

test('a stdio forwarder leaves state.json to the bridge that owns the port', { timeout: 60_000 }, async () => {
  const home = tempHome('gh-fwd-');
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  const json = { 'Content-Type': 'application/json' };
  const tool = (name, body) => fetch(`${base}/api/tools/${name}`, { method: 'POST', headers: json, body: JSON.stringify(body) });
  const bridge = await startBridge(port, home);
  let fwd;
  try {
    // A card about to expire: housekeeping in any process that still holds it has something to write.
    await tool('put_card', { card: { id: 'soon', title: 'Soon gone', expiresAt: new Date(Date.now() + 2000).toISOString() } });
    fwd = spawn(process.execPath, ['bridge/server.mjs', '--stdio'], { env: { ...process.env, PORT: String(port), GOLDEN_HOUR_HOME: home }, stdio: ['pipe', 'ignore', 'ignore'] });
    await sleep(800);   // the forwarder has read state.json
    await tool('add_tasks', { tasks: [{ title: 'Added after the forwarder started' }] });
    await sleep(22_000);   // one housekeeping turn in each process
    const saved = JSON.parse(fs.readFileSync(path.join(home, 'state.json'), 'utf8'));
    assert.ok(saved.tasks.some((t) => t.title === 'Added after the forwarder started'), 'the forwarder wrote over the bridge');
    assert.ok(!saved.cards.some((c) => c.id === 'soon'), 'the bridge itself still tidies up');
  } finally {
    fwd?.kill();
    await stopBridge(bridge);
    fs.rmSync(home, { recursive: true, force: true });
  }
});
