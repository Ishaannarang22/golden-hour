// The tools prompt tells an agent on this computer how to connect. Run exactly what it says, the way an app would.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { startBridge, stopBridge, tempHome, freePort, readConfig } from './bridge-harness.mjs';

test('the tools prompt connects: its MCP server command and its example command both work', { timeout: 30_000 }, async () => {
  const home = tempHome('gh-connect-');
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  const bridge = await startBridge(port, home);
  let mcp;
  try {
    const { prompt } = await (await fetch(`${base}/api/agent-prompt?form=tools`)).json();
    const { token, agentKey } = readConfig(home);
    assert.ok(!prompt.includes(token) && !prompt.includes(agentKey), 'no secret in the tools prompt');
    assert.match(prompt, new RegExp(`runs on this computer at ${base}\\.`));
    assert.match(prompt, /Claude Code: run {2}claude mcp add golden-hour -e GOLDEN_HOUR_PORT=\d+ -e GOLDEN_HOUR_HOME=\S+ -- \S+ \S+bridge\/server\.mjs --stdio/);
    assert.match(prompt, /Codex: run {2}codex mcp add golden-hour --env GOLDEN_HOUR_PORT=/);
    assert.match(prompt, new RegExp(`takes a URL: ${base}/mcp`));
    assert.match(prompt, /Below, "call" means use the golden-hour tool of that name \(or its command\)\./);

    // The MCP config, started from another folder with a bare environment.
    const config = JSON.parse(prompt.split('\n').find((l) => l.startsWith('{"mcpServers"')));
    const server = config.mcpServers['golden-hour'];
    assert.equal(server.env.GOLDEN_HOUR_PORT, String(port));
    mcp = spawn(server.command, server.args, { cwd: os.tmpdir(), env: { PATH: process.env.PATH, HOME: os.homedir(), ...server.env }, stdio: ['pipe', 'pipe', 'ignore'] });
    const replies = readline.createInterface({ input: mcp.stdout });
    const answer = (id) => new Promise((resolve) => replies.on('line', (l) => { const m = JSON.parse(l); if (m.id === id) resolve(m); }));
    const send = (m) => mcp.stdin.write(`${JSON.stringify(m)}\n`);
    send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'Claude', version: '1' } } });
    assert.ok((await answer(1)).result, 'initialize answered');
    send({ jsonrpc: '2.0', method: 'notifications/initialized' });
    send({ jsonrpc: '2.0', id: 2, method: 'tools/list' });
    const names = (await answer(2)).result.tools.map((t) => t.name);
    for (const n of ['check_in', 'set_routine', 'show_view']) assert.ok(names.includes(n), `MCP lists ${n}`);

    // The example command, as written in the prompt.
    const curl = prompt.split('\n').find((l) => l.startsWith('curl '));
    assert.equal(curl, `curl -sS -X POST ${base}/api/tools/check_in -H 'Content-Type: application/json' -H 'X-Agent: Claude' -d '{}'`);
    const r = await fetch(`${base}/api/tools/check_in`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Agent': 'Claude' }, body: '{}' });
    assert.equal(r.status, 200);
    assert.match((await r.json()).result, /"timeZone"/);
  } finally {
    mcp?.kill();
    await stopBridge(bridge);
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('a bridge open to the internet leaves out the token-free ways to connect', { timeout: 30_000 }, async () => {
  const home = tempHome('gh-connect-');
  const port = await freePort();
  const bridge = await startBridge(port, home, { args: ['--public'] });
  try {
    const { token } = readConfig(home);
    const r = await fetch(`http://127.0.0.1:${port}/api/agent-prompt?form=tools`, { headers: { Authorization: `Bearer ${token}` } });
    const { prompt } = await r.json();
    assert.match(prompt, /claude mcp add golden-hour/);
    assert.ok(!/curl |\/mcp\n|takes a URL/.test(prompt), 'no plain HTTP way that would need the token');
    assert.match(prompt, /ask me to restart you, then continue/);
  } finally {
    await stopBridge(bridge);
    fs.rmSync(home, { recursive: true, force: true });
  }
});

// A pretend tailscale command: its state lives in a file beside it. ALLOW makes Funnel need allowing first.
function fakeTailscale(dir, { running = true, allow = false } = {}) {
  const bin = path.join(dir, 'tailscale');
  const stateFile = path.join(dir, 'funnel.json');
  fs.writeFileSync(bin, `#!${process.execPath}
const fs = require('fs');
const args = process.argv.slice(2).join(' ');
const on = fs.existsSync(${JSON.stringify(stateFile)});
if (args === 'status --json') console.log(JSON.stringify({ BackendState: ${JSON.stringify(running ? 'Running' : 'NeedsLogin')}, Self: { DNSName: 'sams-mac.tail1.ts.net.' } }));
else if (args === 'funnel status --json') console.log(JSON.stringify(on ? fs.readFileSync(${JSON.stringify(stateFile)}, 'utf8') && JSON.parse(fs.readFileSync(${JSON.stringify(stateFile)}, 'utf8')) : {}));
else if (args.startsWith('funnel --bg ')) {
  if (${allow}) { console.log('Funnel is not enabled on your tailnet.\\nTo enable, visit:\\n\\n         https://login.tailscale.com/f/funnel?node=abc\\n'); process.exit(1); }
  const target = args.split(' ')[2];
  fs.writeFileSync(${JSON.stringify(stateFile)}, JSON.stringify({ AllowFunnel: { 'sams-mac.tail1.ts.net:443': true }, Web: { 'sams-mac.tail1.ts.net:443': { Handlers: { '/': { Proxy: target } } } } }));
  console.log('Available on the internet');
} else process.exit(2);
`, { mode: 0o755 });
  return { bin, stateFile };
}

test('public setup: finds Tailscale, asks to allow Funnel, then turns it on and requires the token', { timeout: 30_000 }, async () => {
  const home = tempHome('gh-ts-');
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  const allow = fakeTailscale(fs.mkdtempSync(path.join(home, 'a-')), { allow: true });
  const ok = fakeTailscale(fs.mkdtempSync(path.join(home, 'b-')));
  const post = () => fetch(`${base}/api/public-setup`, { method: 'POST' });
  let bridge = await startBridge(port, home, { env: { GOLDEN_HOUR_TAILSCALE: path.join(home, 'none') } });
  try {
    // Not installed.
    let s = await (await fetch(`${base}/api/public-setup`)).json();
    assert.deepEqual(s.tailscale, { found: false, running: false, address: '', funnel: false });
    assert.deepEqual(await (await post()).json(), { error: 'Install Tailscale on this computer and sign in first', step: 'install' });
    await stopBridge(bridge);

    // Funnel not allowed on the tailnet yet: a link to allow it, and nothing changes.
    bridge = await startBridge(port, home, { env: { GOLDEN_HOUR_TAILSCALE: allow.bin } });
    s = await (await fetch(`${base}/api/public-setup`)).json();
    assert.deepEqual(s, { public: false, publicUrl: '', port, tailscale: { found: true, running: true, address: 'https://sams-mac.tail1.ts.net', funnel: false } });
    const r = await post();
    assert.equal(r.status, 400);
    assert.deepEqual(await r.json(), { error: 'Allow Funnel for your tailnet, then try again', step: 'allow', url: 'https://login.tailscale.com/f/funnel?node=abc' });
    assert.ok(!readConfig(home).public, 'still local');
    await stopBridge(bridge);

    // Allowed: Funnel goes on for this port and the bridge requires the token, before the address is checked.
    // (The pretend address doesn't reach anything, so the check says to wait; the token comes back either way.)
    bridge = await startBridge(port, home, { env: { GOLDEN_HOUR_TAILSCALE: ok.bin } });
    const r2 = await post();
    const body = await r2.json();
    assert.equal(r2.status, 400);
    assert.equal(body.step, 'wait');
    assert.equal(body.token, readConfig(home).token, 'the dashboard gets the token it needs from now on');
    assert.match(fs.readFileSync(ok.stateFile, 'utf8'), new RegExp(`"Proxy":"http://127.0.0.1:${port}"`));
    assert.ok(readConfig(home).public, 'public from now on');
    assert.equal((await fetch(`${base}/api/state`)).status, 401, 'a local request now needs the token');
    assert.equal((await post()).status, 401, 'and so does this');
    const { token } = readConfig(home);
    const again = await (await fetch(`${base}/api/public-setup`, { headers: { Authorization: `Bearer ${token}` } })).json();
    assert.equal(again.tailscale.funnel, true);
    assert.equal(again.public, true);
    // Without local requests, the tools prompt leaves out the token-free ways in.
    const { prompt } = await (await fetch(`${base}/api/agent-prompt?form=tools`, { headers: { Authorization: `Bearer ${token}` } })).json();
    assert.ok(!prompt.includes('curl '));
  } finally {
    await stopBridge(bridge);
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('public setup: only Golden Hour itself may ask', async () => {
  const home = tempHome('gh-ts-');
  const port = await freePort();
  const bridge = await startBridge(port, home);
  try {
    for (const method of ['GET', 'POST']) {
      const r = await fetch(`http://127.0.0.1:${port}/api/public-setup`, { method, headers: { Origin: `http://localhost:${port + 1}` } });
      assert.equal(r.status, 403, method);
    }
  } finally {
    await stopBridge(bridge);
    fs.rmSync(home, { recursive: true, force: true });
  }
});
