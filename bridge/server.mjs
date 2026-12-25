#!/usr/bin/env node
// Golden Hour bridge: REST + live updates + MCP, so AI assistants can read and update the dashboard.
//
//   node bridge/server.mjs            REST + MCP over HTTP on http://localhost:7788
//   node bridge/server.mjs --tunnel   also opens a public HTTPS URL via cloudflared (for ChatGPT)
//   node bridge/server.mjs --stdio    MCP over stdio (for the ChatGPT app, Claude Desktop, Claude Code, Friday)
//   node bridge/server.mjs --install  keep the bridge running in the background on this Mac (--uninstall to stop)
//                                     add --public when it has a public address: every request then needs the token
//   node bridge/server.mjs --dot URL  print the prompt that hands your screen to a cloud agent (your Dot) at that public address
//
// No dependencies. Data lives in ~/.golden-hour/.

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import readline from 'node:readline';
import { spawn, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parseICS } from '../extension/js/ics.js';
import { applyClientOp, commit, ensure, mergeOffline, notePresence, ops, publicState, runDue, save, sendCommand, summary } from '../core/dashboard.mjs';
import { AGENT_TOOLS, TOOLS, callTool, caller } from '../core/tools.mjs';
import { handleMcp } from '../core/mcp.mjs';
import { setTimeZone } from '../core/canvas.mjs';
import { agentPrompt, FORMS } from '../core/prompt.mjs';
import { tailscaleStatus, startFunnel } from './tailscale.mjs';
import { createStopSearch } from '../extension/js/transit/findstops.js';

globalThis.crypto ??= crypto.webcrypto;   // Node 18 has no global one, and core makes its ids with it

const args = new Set(process.argv.slice(2));
const STDIO = args.has('--stdio');
const TUNNEL = args.has('--tunnel');
const PORT = Number(process.env.PORT || process.env.GOLDEN_HOUR_PORT || 7788);
// 127.0.0.1 on your Mac. Set GOLDEN_HOUR_HOST=0.0.0.0 when hosting; then every request needs the token.
const HOST = process.env.GOLDEN_HOUR_HOST || '127.0.0.1';
const HERE = path.dirname(fileURLToPath(import.meta.url));
const STATIC_ROOT = path.resolve(HERE, '../extension');
const DIR = process.env.GOLDEN_HOUR_HOME || path.join(os.homedir(), '.golden-hour');
const STATE_FILE = path.join(DIR, 'state.json');
const CONFIG_FILE = path.join(DIR, 'config.json');
const VERSION = '0.1.0';

// In stdio mode stdout carries JSON-RPC only, so all logging goes to stderr.
const log = (...m) => console.error('[golden-hour]', ...m);

// ---------------------------------------------------------------- storage
fs.mkdirSync(DIR, { recursive: true });
function readJSON(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; }
}
function writeJSON(file, value, mode) {
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2), mode ? { mode } : undefined);
  fs.renameSync(tmp, file);
}
// It holds the token and the agent key: only this user may read it.
function saveConfig(value) {
  writeJSON(CONFIG_FILE, value, 0o600);
  fs.chmodSync(CONFIG_FILE, 0o600);
}

const config = readJSON(CONFIG_FILE, {});
// token: full access. agentKey: can only call AGENT_TOOLS, for a cloud agent. public: no exception for local requests.
// publicUrl: the address a cloud agent uses to reach this bridge.
if (!config.token || !config.agentKey || (args.has('--public') && !config.public)) {
  config.token ||= crypto.randomBytes(18).toString('base64url');
  config.agentKey ||= crypto.randomBytes(18).toString('base64url');
  if (args.has('--public')) config.public = true;
  saveConfig(config);
}
const INSTANCE = crypto.randomBytes(12).toString('base64url');   // tells this run apart, to check a public address reaches it
const state = ensure(readJSON(STATE_FILE, {}));
const startedAt = Date.now();
let agentAt = 0;                    // last call with agentKey
let presence = null;                // latest status reported by an open dashboard, with the last layout one reported

// What core needs from this bridge (see core/dashboard.mjs): one person, a file, and the dashboards on /api/stream.
const ctx = {
  state,
  commit({ layout } = {}) {
    writeJSON(STATE_FILE, state);
    if (layout) broadcast('layout', [layout]);
    else broadcast('state', publicState(state));
  },
  command(cmd) { broadcast('command', cmd); return clients.size; },
  tabsOpen: () => clients.size,
  presence: () => presence,
  // Dashboards' ops change the same state object while a tool call waits.
  async wait(check, ms) {
    for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 50))) {
      const found = check(state);
      if (found) return found;
    }
    return null;
  },
  calendar: (days) => (state.calendarSources.length ? calendarEvents(days) : null),
  stops: createStopSearch(),
  guide: fs.readFileSync(path.join(HERE, 'AGENT_GUIDE.md'), 'utf8'),
  kit: fs.readFileSync(path.join(STATIC_ROOT, 'css/kit.css'), 'utf8'),
  version: VERSION,
};

// ---------------------------------------------------------------- calendar
let calCache = { at: 0, events: [] };
async function calendarEvents(days = 7, force = false) {
  if (!state.calendarSources.length) return [];
  if (!force && Date.now() - calCache.at < 5 * 60_000 && calCache.days >= days) return calCache.events;
  const fromMs = Date.now() - 86_400_000;
  const toMs = Date.now() + days * 86_400_000;
  const all = await Promise.all(state.calendarSources.map(async (s) => {
    try {
      const r = await fetch(s.url.replace(/^webcal:/, 'https:'), { signal: AbortSignal.timeout(10_000) });
      if (!r.ok) throw new Error(r.status);
      return parseICS(await r.text(), { fromMs, toMs, calendar: s.name });
    } catch (e) {
      log(`calendar "${s.name}" failed: ${e.message}`);
      return [];
    }
  }));
  calCache = { at: Date.now(), days, events: all.flat().sort((a, b) => a.start - b.start) };
  return calCache.events;
}

// ---------------------------------------------------------------- live updates (SSE)
const clients = new Set();
function broadcast(event, payload) {
  const msg = `event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`;
  for (const res of clients) res.write(msg);
}
setInterval(() => { for (const res of clients) res.write(': ping\n\n'); }, 25_000);

// ---------------------------------------------------------------- MCP
const sessions = new Map(); // Mcp-Session-Id -> client name

// ---------------------------------------------------------------- HTTP
const ALLOWED_ORIGIN = /^(chrome-extension:\/\/[a-p]{32}|https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?)$/;

function isLoopback(req) {
  const a = req.socket.remoteAddress || '';
  const proxied = req.headers['x-forwarded-for'] || req.headers['cf-connecting-ip'] || req.headers['cf-ray'];
  return !proxied && (a === '127.0.0.1' || a === '::1' || a === '::ffff:127.0.0.1');
}
function tokenOf(req, url) {
  const auth = req.headers.authorization || '';
  if (auth.startsWith('Bearer ')) return auth.slice(7);
  return url.searchParams.get('token') || '';
}
function safeEqual(a, b) {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}
// Local requests need no token until the bridge goes public (--public, or the dashboard's Tailscale setup).
const localOnly = () => !config.public && (HOST === '127.0.0.1' || HOST === 'localhost');
const LOCAL_NAMES = ['localhost', '127.0.0.1', '[::1]'];
const hostname = (host) => { try { return new URL(`http://${host}`).hostname; } catch { return ''; } };
// Sent from this computer, not through a proxy, and addressed to it by a local name: a page whose own name was
// pointed at 127.0.0.1 (DNS rebinding) sends its name as Host, so it doesn't count.
const trustedLocal = (req) => localOnly() && isLoopback(req) && LOCAL_NAMES.includes(hostname(req.headers.host || ''));
function authorized(req, url, pathToken) {
  const origin = req.headers.origin;
  if (origin && !ALLOWED_ORIGIN.test(origin)) return false;        // web pages can't poke the bridge
  if (trustedLocal(req)) return true;
  return safeEqual(pathToken || tokenOf(req, url), config.token);   // remote (tunnel) needs the token
}
const usesAgentKey = (req) => !req.headers.origin && safeEqual(req.headers.authorization || '', `Bearer ${config.agentKey}`);
// The commands prompt holds the agent key: only the extension and the bridge's own pages, never another page on localhost.
// What an agent on this computer needs to connect: the address, and the exact command for a stdio MCP server.
function localConnect() {
  const env = {};
  if (PORT !== 7788) env.GOLDEN_HOUR_PORT = String(PORT);
  if (process.env.GOLDEN_HOUR_HOME) env.GOLDEN_HOUR_HOME = DIR;
  const host = HOST === '0.0.0.0' || HOST === '::' ? '127.0.0.1' : HOST;
  return { url: `http://${host}:${PORT}`, node: process.execPath, server: path.join(HERE, 'server.mjs'), env, shell: localOnly() };
}
function ownOrigin(req) {
  const origin = req.headers.origin;
  if (!origin || /^chrome-extension:\/\/[a-p]{32}$/.test(origin)) return true;
  try { return new URL(origin).host === req.headers.host; } catch { return false; }
}

// Checking a public address: fetch <address>/api/health with a one-time value and no credentials, since the
// address may be wrong or hostile. This bridge answers a health request carrying its own pending value with its
// instance, so a matching instance proves the address reaches this bridge. It also notes whether the probe
// arrived looking like a local request, which would let anyone use that address without the token.
const PUBLIC_URL = /^(https:\/\/[\w.-]+|http:\/\/(localhost|127\.0\.0\.1))(:\d+)?$/;
const probes = new Map();   // pending value -> { until, local }; local is set once it arrives
function takeProbe(value, req) {
  for (const [p, entry] of probes) {
    if (entry.until < Date.now()) probes.delete(p);
    else if (entry.local == null && safeEqual(value, p)) { entry.local = trustedLocal(req); return true; }
  }
  return false;
}
// { local } when the address reaches this bridge, else null.
async function reachesThisBridge(base) {
  const probe = crypto.randomBytes(18).toString('base64url');
  const entry = { until: Date.now() + 10_000, local: null };
  probes.set(probe, entry);
  try {
    const r = await fetch(`${base}/api/health?probe=${probe}`, { redirect: 'manual', signal: AbortSignal.timeout(4000) });
    return r.ok && safeEqual((await r.json()).instance || '', INSTANCE) ? { local: entry.local } : null;
  } catch { return null; } finally { probes.delete(probe); }
}

function cors(req, res) {
  const origin = req.headers.origin;
  if (origin && ALLOWED_ORIGIN.test(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, Mcp-Session-Id, Mcp-Protocol-Version');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
    res.setHeader('Access-Control-Expose-Headers', 'Mcp-Session-Id');
  }
}
function send(res, status, body, headers = {}) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', ...headers });
  res.end(body == null ? '' : JSON.stringify(body));
}
function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > 1_000_000) { reject(new Error('Body too large')); req.destroy(); }
      chunks.push(c);
    });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); } catch { reject(new Error('Invalid JSON')); }
    });
  });
}

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png' };
function serveStatic(req, res, pathname) {
  const page = pathname === '/' || pathname === '/spotify' ? '/index.html' : decodeURIComponent(pathname);   // /spotify = sign-in return
  const file = path.resolve(STATIC_ROOT, `.${page}`);
  if (!file.startsWith(STATIC_ROOT + path.sep) && file !== STATIC_ROOT) return send(res, 403, { error: 'Forbidden' });
  return sendFile(res, file);
}
function sendFile(res, file) {
  fs.readFile(file, (err, buf) => {
    if (err) return send(res, 404, { error: 'Not found' });
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    res.end(buf);
  });
}

function openapi(base) {
  const ref = (s) => ({ $ref: `#/components/schemas/${s}` });
  const json = (schema) => ({ content: { 'application/json': { schema } } });
  return {
    openapi: '3.1.0',
    info: { title: 'Golden Hour dashboard', version: VERSION, description: "Read and update the user's new-tab dashboard: tasks, main goal, focus sessions and calendar." },
    servers: [{ url: base }],
    components: {
      securitySchemes: { bearer: { type: 'http', scheme: 'bearer' } },
      schemas: {
        Task: { type: 'object', properties: { id: { type: 'string' }, title: { type: 'string' }, done: { type: 'boolean' }, list: { type: 'string', enum: ['today', 'inbox'] } } },
      },
    },
    security: [{ bearer: [] }],
    paths: {
      '/api/summary': { get: { operationId: 'getDashboard', summary: "Today's overview", responses: { 200: { description: 'OK' } } } },
      '/api/tasks': {
        get: { operationId: 'listTasks', summary: 'List tasks', parameters: [{ name: 'list', in: 'query', schema: { type: 'string', enum: ['today', 'inbox', 'done', 'all'] } }], responses: { 200: json({ type: 'array', items: ref('Task') }) } },
        post: { operationId: 'addTask', summary: 'Add a task', requestBody: json({ type: 'object', required: ['title'], properties: { title: { type: 'string' }, list: { type: 'string', enum: ['today', 'inbox'] } } }), responses: { 201: json(ref('Task')) } },
      },
      '/api/tasks/{id}': {
        patch: { operationId: 'updateTask', summary: 'Update a task (id or title)', parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }], requestBody: json({ type: 'object', properties: { title: { type: 'string' }, done: { type: 'boolean' }, list: { type: 'string', enum: ['today', 'inbox'] } } }), responses: { 200: json(ref('Task')) } },
        delete: { operationId: 'deleteTask', summary: 'Delete a task (id or title)', parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }], responses: { 200: { description: 'Deleted' } } },
      },
      '/api/goal': { put: { operationId: 'setMainGoal', summary: "Set or complete today's main goal", requestBody: json({ type: 'object', properties: { text: { type: 'string' }, done: { type: 'boolean' } } }), responses: { 200: { description: 'OK' } } } },
      '/api/calendar/events': { get: { operationId: 'getCalendar', summary: 'Upcoming events', parameters: [{ name: 'days', in: 'query', schema: { type: 'integer' } }], responses: { 200: { description: 'OK' } } } },
      '/api/commands': { post: { operationId: 'sendCommand', summary: 'Control the open dashboard', requestBody: json({ type: 'object', required: ['type'], properties: { type: { type: 'string', enum: ['focus.start', 'focus.stop', 'sound.play', 'sound.stop', 'spotify.play', 'spotify.stop', 'photo.next', 'notify', 'board'] }, minutes: { type: 'number' }, intent: { type: 'string' }, scene: { type: 'string' }, query: { type: 'string' }, text: { type: 'string' }, open: { type: 'boolean' } } }), responses: { 200: { description: 'OK' } } } },
    },
  };
}

async function route(req, res) {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const p = url.pathname;
  cors(req, res);
  if (req.method === 'OPTIONS') return send(res, 204, null);

  // MCP: POST /mcp (local or bearer token) or POST /mcp/<token> (for connectors that can't set headers)
  const mcp = p.match(/^\/mcp(?:\/([\w-]+))?\/?$/);
  if (mcp) {
    if (!authorized(req, url, mcp[1])) return send(res, 401, { error: 'Unauthorized' });
    if (req.method === 'GET') return send(res, 405, { error: 'This server does not stream; use POST' }, { Allow: 'POST' });
    if (req.method === 'DELETE') { sessions.delete(req.headers['mcp-session-id']); return send(res, 204, null); }
    if (req.method !== 'POST') return send(res, 405, { error: 'Method not allowed' });
    const body = await readBody(req);
    let sid = req.headers['mcp-session-id'];
    // A session this bridge doesn't know (it restarted): 404 tells the client to initialize again, so its name
    // and its routine are not lost to a nameless new session.
    if (sid && !sessions.has(sid) && ![].concat(body).some((m) => m?.method === 'initialize')) {
      return send(res, 404, { jsonrpc: '2.0', id: null, error: { code: -32001, message: 'Session not found. Initialize again.' } });
    }
    if (!sid || !sessions.has(sid)) { sid = crypto.randomUUID(); sessions.set(sid, { client: '' }); }
    const out = await handleMcp(body, sessions.get(sid), ctx);
    if (!out) return send(res, 202, null, { 'Mcp-Session-Id': sid });
    return send(res, 200, out, { 'Mcp-Session-Id': sid });
  }

  if (p === '/openapi.json') return send(res, 200, openapi(`${url.protocol}//${req.headers.host}`));
  if (p === '/status') return sendFile(res, path.join(HERE, 'status.html'));
  if (!p.startsWith('/api/')) return serveStatic(req, res, p);
  if (p === '/api/health' && req.method === 'GET' && url.searchParams.has('probe') && takeProbe(url.searchParams.get('probe'), req)) return send(res, 200, { ok: true, instance: INSTANCE });
  const toolCall = p.match(/^\/api\/tools\/([a-z_]+)$/);
  const viaKey = usesAgentKey(req);
  if (viaKey) {
    if (req.method !== 'POST' || !AGENT_TOOLS.has(toolCall?.[1])) return send(res, 403, { error: `This key can only call these tools, with POST /api/tools/<name>: ${[...AGENT_TOOLS].join(', ')}` });
    agentAt = Date.now();
  } else if (!authorized(req, url)) return send(res, 401, { error: 'Unauthorized' });

  const body = ['POST', 'PUT', 'PATCH'].includes(req.method) ? await readBody(req) : {};
  const key = `${req.method} ${p}`;
  const src = body.source || 'ai';

  if (key === 'GET /api/health') return send(res, 200, { ok: true, version: VERSION, dashboards: clients.size, instance: INSTANCE });
  if (key === 'GET /api/status') {
    const { owner, lastCheckIn, staleSince } = state.routine;
    return send(res, 200, { startedAt, public: !!config.public, publicUrl: readJSON(CONFIG_FILE, {}).publicUrl || '', dashboards: clients.size, agentAt, top: publicState(state).top, routine: { owner, lastCheckIn, staleSince } });
  }
  // Plain HTTP access to every agent tool, for agents and scripts that don't speak MCP.
  if (key === 'GET /api/tools') return send(res, 200, { guide: `${url.protocol}//${req.headers.host}/api/guide`, tools: TOOLS });
  if (key === 'GET /api/guide') { res.writeHead(200, { 'Content-Type': 'text/markdown; charset=utf-8' }); return res.end(ctx.guide); }
  if (toolCall && req.method === 'POST') {
    if (!TOOLS.some((t) => t.name === toolCall[1])) return send(res, 404, { error: `No tool named ${toolCall[1]}` });
    const agentName = String(req.headers['x-agent'] || body.agent || (viaKey ? 'Your agent' : 'Agent')).slice(0, 40);
    try {
      return send(res, 200, { result: await callTool(toolCall[1], body, { ...ctx, ...caller(agentName) }) });
    } catch (e) {
      return send(res, 400, { error: e.message });
    }
  }
  if (['/api/agent-prompt', '/api/public-url', '/api/public-setup'].includes(p) && !ownOrigin(req)) return send(res, 403, { error: 'Only Golden Hour itself can ask for this' });
  if (key === 'GET /api/agent-prompt') {
    const form = url.searchParams.get('form') || 'tools';
    if (!FORMS.includes(form)) return send(res, 400, { error: 'form must be tools or commands' });
    const base = readJSON(CONFIG_FILE, {}).publicUrl || '';   // --dot may have set it from another process
    if (form === 'commands' && !base) return send(res, 409, { error: 'Set the public address first' });
    return send(res, 200, { prompt: agentPrompt({ form, base, agentKey: config.agentKey, tools: [...AGENT_TOOLS], local: localConnect() }) });
  }
  if (key === 'PUT /api/public-url') {
    const base = String(body.url || '').trim().replace(/\/+$/, '');
    if (!PUBLIC_URL.test(base)) return send(res, 400, { error: 'Use the https address that reaches this bridge, like https://your-mac.your-tailnet.ts.net' });
    const reached = await reachesThisBridge(base);
    if (!reached) return send(res, 400, { error: "That address doesn't reach this bridge" });
    if (reached.local && !LOCAL_NAMES.includes(new URL(base).hostname)) {
      return send(res, 400, { error: 'That address reaches this bridge without marking requests as coming from outside, so anyone could use it without the token. Start the bridge with --public first.' });
    }
    config.publicUrl = base;
    saveConfig(config);
    return send(res, 204, null);
  }
  if (key === 'GET /api/public-setup') {
    return send(res, 200, { public: !!config.public, publicUrl: config.publicUrl || '', port: PORT, tailscale: await tailscaleStatus(PORT) });
  }
  // One click from the dashboard: Funnel on, token required from now on, then the address checked and saved.
  // Answers with the token, so the dashboard that asked keeps its access once local requests need it.
  if (key === 'POST /api/public-setup') {
    let ts = await tailscaleStatus(PORT);
    if (!ts.found) return send(res, 400, { error: 'Install Tailscale on this computer and sign in first', step: 'install' });
    if (!ts.running) return send(res, 400, { error: 'Open Tailscale and sign in first', step: 'signin' });
    if (!ts.funnel) {
      const on = await startFunnel(PORT);
      ts = await tailscaleStatus(PORT);
      if (!ts.funnel) return send(res, 400, on.allow ? { error: 'Allow Funnel for your tailnet, then try again', step: 'allow', url: on.allow } : { error: "Tailscale didn't turn on Funnel. Try again in a moment.", step: 'funnel' });
    }
    if (!config.public) { config.public = true; saveConfig(config); }
    if (!(await reachesThisBridge(ts.address))) return send(res, 400, { error: 'Funnel is on, but the address doesn\'t reach this bridge yet. Try again in a minute.', step: 'wait', token: config.token });
    config.publicUrl = ts.address;
    saveConfig(config);
    return send(res, 200, { url: ts.address, token: config.token });
  }
  if (key === 'GET /api/state') return send(res, 200, publicState(state));
  if (key === 'PUT /api/state') {
    // Dashboard pushes its local copy after working offline; newest wins.
    if (mergeOffline(state, body)) await commit(ctx);
    return send(res, 200, publicState(state));
  }
  if (key === 'POST /api/ops') {
    for (const op of [].concat(body.ops || body.op || [])) applyClientOp(state, op);
    await commit(ctx);
    return send(res, 200, { ok: true, updatedAt: state.updatedAt });
  }
  if (key === 'POST /api/presence') {
    presence = notePresence(presence, body);
    if (setTimeZone(state, body.timeZone)) await save(ctx);
    return send(res, 204, null);
  }
  if (key === 'GET /api/summary') return send(res, 200, await summary(ctx));
  if (key === 'GET /api/tasks') {
    return send(res, 200, ops.listTasks(state, url.searchParams.get('list') || 'all'));
  }
  if (key === 'POST /api/tasks') { const t = ops.addTask(state, { title: body.title, list: body.list, source: src }); await commit(ctx); return send(res, 201, t); }
  const tm = p.match(/^\/api\/tasks\/(.+)$/);
  if (tm && req.method === 'PATCH') { const t = ops.updateTask(state, { id: decodeURIComponent(tm[1]), ...body }); await commit(ctx); return send(res, 200, t); }
  if (tm && req.method === 'DELETE') { const t = ops.deleteTask(state, { id: decodeURIComponent(tm[1]) }); await commit(ctx); return send(res, 200, t); }
  if (key === 'PUT /api/goal') {
    if (body.text != null) ops.setGoal(state, { text: body.text });
    if (body.done != null) ops.goalDone(state, { done: body.done });
    await commit(ctx);
    return send(res, 200, state.goal);
  }
  if (key === 'POST /api/commands') return send(res, 200, { result: await sendCommand(ctx, body) });
  if (key === 'GET /api/calendar/sources') return send(res, 200, state.calendarSources.map(({ name }) => ({ name })));
  if (key === 'PUT /api/calendar/sources') {
    state.calendarSources = (body.sources || []).filter((s) => s && /^(https?|webcal):\/\//.test(s.url)).map((s) => ({ name: String(s.name || 'Calendar'), url: s.url }));
    calCache = { at: 0, events: [] };
    await commit(ctx);
    return send(res, 200, { ok: true, count: state.calendarSources.length });
  }
  if (key === 'GET /api/calendar/events') return send(res, 200, { events: await calendarEvents(Number(url.searchParams.get('days') || 7), url.searchParams.has('refresh')) });
  if (key === 'GET /api/stream') {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
    res.write(`event: state\ndata: ${JSON.stringify(publicState(state))}\n\n`);
    if (state.layout.length) res.write(`event: layout\ndata: ${JSON.stringify(state.layout)}\n\n`);
    clients.add(res);
    req.on('close', () => clients.delete(res));
    return undefined;
  }
  return send(res, 404, { error: `No route for ${key}` });
}

function startHttp() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      route(req, res).catch((e) => {
        if (!res.headersSent) send(res, 400, { error: e.message });
      });
    });
    server.on('error', (e) => {
      if (e.code === 'EADDRINUSE') resolve(null);
      else throw e;
    });
    server.listen(PORT, HOST, () => resolve(server));
  });
}

function startTunnel() {
  const cf = spawn('cloudflared', ['tunnel', '--no-autoupdate', '--url', `http://127.0.0.1:${PORT}`], { stdio: ['ignore', 'pipe', 'pipe'] });
  let shown = false;
  const scan = (buf) => {
    const m = buf.toString().match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/);
    if (m && !shown) {
      shown = true;
      log('');
      log('Public tunnel is up. For ChatGPT (Settings > Apps & Connectors > Create), use:');
      log(`  MCP server URL:  ${m[0]}/mcp/${config.token}`);
      log(`  OpenAPI (Custom GPT actions): ${m[0]}/openapi.json  (Bearer ${config.token})`);
      log('This URL changes each time the tunnel restarts. Anyone with it can edit your tasks, so keep it private.');
    }
  };
  cf.stdout.on('data', scan);
  cf.stderr.on('data', scan);
  cf.on('error', () => log('cloudflared is not installed. Install it with: brew install cloudflared'));
  process.on('exit', () => cf.kill());
}

// ---------------------------------------------------------------- stdio MCP
function startStdio(server) {
  const rl = readline.createInterface({ input: process.stdin });
  const session = { client: '' };
  let init = null;   // the client's initialize, sent again for a new session if the bridge restarts
  let queue = Promise.resolve();
  // Handle messages in order, and finish pending replies before exiting when stdin closes.
  rl.on('line', (line) => { queue = queue.then(() => handleLine(line)).catch((e) => log(e.message)); });
  rl.on('close', () => queue.then(() => process.exit(0)));
  async function handleLine(line) {
    if (!line.trim()) return;
    let msg;
    try { msg = JSON.parse(line); } catch { return; }
    // Another bridge already owns the port: forward to it so there is one source of truth.
    if (!server) init = [].concat(msg).find((m) => m?.method === 'initialize') || init;
    const out = server ? await handleMcp(msg, session, ctx) : await forward(msg);
    if (out) process.stdout.write(`${JSON.stringify(out)}\n`);
  }
  async function forward(msg, retry = true) {
    const r = await fetch(`http://127.0.0.1:${PORT}/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${config.token}`, ...(session.sid ? { 'Mcp-Session-Id': session.sid } : {}) },
      body: JSON.stringify(msg),
    });
    if (r.status === 404 && retry) {
      // The bridge restarted and forgot our session: start a new one as the same client, then try once more.
      session.sid = null;
      if (init) await forward(init, false);
      return forward(msg, false);
    }
    session.sid = r.headers.get('mcp-session-id') || session.sid;
    return r.status === 202 ? null : r.json();
  }
}

// Schedules, card expiry and the end of a view. Only in the process that owns the port: a --stdio forwarder
// holds the state as it was when it started, and writing that would undo the real bridge's changes.
const housekeep = () => setInterval(() => runDue(ctx), 20_000);

// Keep the bridge running at login (macOS launchd).
function setBackground(install) {
  const label = 'com.goldenhour.bridge';
  const plist = path.join(os.homedir(), 'Library/LaunchAgents', `${label}.plist`);
  const domain = `gui/${process.getuid()}`;
  const xml = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  try { execFileSync('launchctl', ['bootout', `${domain}/${label}`], { stdio: 'ignore' }); } catch { /* not running */ }
  if (!install) { fs.rmSync(plist, { force: true }); return log('The bridge no longer starts on its own.'); }
  fs.mkdirSync(path.dirname(plist), { recursive: true });
  fs.writeFileSync(plist, `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>${label}</string>
  <key>ProgramArguments</key><array><string>${xml(process.execPath)}</string><string>${xml(fileURLToPath(import.meta.url))}</string></array>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>Umask</key><integer>63</integer>
  <key>StandardErrorPath</key><string>${xml(path.join(DIR, 'bridge.log'))}</string>
</dict></plist>
`);
  // Right after a bootout, launchd can refuse for a moment while the old bridge exits.
  for (let tries = 5; ; tries--) {
    try { execFileSync('launchctl', ['bootstrap', domain, plist], { stdio: 'ignore' }); break; } catch (e) {
      if (!tries) throw e;
      execFileSync('sleep', ['1']);
    }
  }
  return log('The bridge now runs in the background and starts at login.');
}
if (args.has('--dot')) {
  const base = (process.argv[process.argv.indexOf('--dot') + 1] || '').replace(/\/+$/, '');
  if (!/^https:\/\/[\w.-]+(:\d+)?$/.test(base)) { log('Give the public address, like: node bridge/server.mjs --dot https://your-mac.your-tailnet.ts.net'); process.exit(1); }
  if (config.publicUrl !== base) saveConfig({ ...config, publicUrl: base });   // for the status page and the prompt
  console.log(agentPrompt({ form: 'commands', base, agentKey: config.agentKey, tools: [...AGENT_TOOLS] }));
  process.exit(0);
}

if (args.has('--install') || args.has('--uninstall')) {
  setBackground(args.has('--install'));
  process.exit(0);
}

const server = await startHttp();
if (server) {
  housekeep();
  log(`Bridge running on http://${HOST}:${PORT}  (dashboard, REST at /api, tools at /api/tools, MCP at /mcp)`);
  log(`Access token: ${config.token}`);
  log(`Data: ${STATE_FILE}`);
} else if (!STDIO) {
  log(`Port ${PORT} is already in use. Is another bridge running?`);
  process.exit(1);
}
if (STDIO) startStdio(server);
if (TUNNEL && server) startTunnel();
