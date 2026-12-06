// UserDash: one Durable Object per Google account. It holds the user's dashboard, answers MCP
// tool calls, keeps WebSockets to the user's open tabs (hibernation API) and runs schedules on
// an alarm. The dashboard logic lives in core/; this file wires it to storage, sockets and alarms.
//
// Storage keys: the dashboard (see storage.mjs), "account" ({sub, email, name}), "tz" (time zone
// from the last hello or presence) and "calendar" ({at, events}, the tab's 7-day snapshot).
import { DurableObject } from 'cloudflare:workers';
import * as canvas from '../../core/canvas.mjs';
import { createState, runSchedule } from '../../core/dashboard.mjs';
import { handleRpc } from '../../core/mcp.mjs';
import { createStore } from './storage.mjs';
import { handleSyncMessage, isObject, messageType, stateMessage, syncError } from './sync.mjs';
import { createLimiter } from './limits.mjs';
import { SESSION_HEADER, SYNC_PROTOCOL } from './auth-utils.mjs';
import GUIDE from '../../bridge/AGENT_GUIDE.md';
import KIT from '../../extension/css/kit.css';

const VERSION = '1.0.0';
const BUSY = 'Too many requests. Try again in a minute.';
const MCP_PER_MINUTE = 120;
const SYNC_PER_MINUTE = 600;
const PRESENCE_MS = 90_000;
const MAX_SESSIONS = 100;
const RETRY_FAILED_ALARM_MS = 5 * 60_000;
const SIGNED_OUT = 4001;   // close codes tabs act on (extension/js/cloud.js)
const DELETED = 4002;

export class UserDash extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.store = createStore(ctx.storage);
    this.state = createState();
    this.timeZone = 'UTC';
    this.dirty = false;
    this.sessions = new Map(); // Mcp-Session-Id -> {client}
    this.mcpLimiter = createLimiter(MCP_PER_MINUTE);
    this.syncLimiter = createLimiter(SYNC_PER_MINUTE);
    ctx.blockConcurrencyWhile(async () => {
      this.state = await this.store.load();
      this.timeZone = (await ctx.storage.get('tz')) || 'UTC';
    });
  }

  // ------------------------------------------------------------ saving
  // Saves the state, or on failure reloads it so memory never differs from storage, then throws.
  async save() {
    this.dirty = false;
    try {
      await this.store.save(this.state);
    } catch (e) {
      this.state = await this.store.load();
      throw e;
    }
    await this.setAlarm();
  }

  async setAlarm(at = canvas.nextWake(this.state)) {
    if (at == null) await this.ctx.storage.deleteAlarm();
    else await this.ctx.storage.setAlarm(Math.max(at, Date.now()));
  }

  sendAll(msg, except) {
    const text = JSON.stringify(msg);
    for (const ws of this.ctx.getWebSockets()) {
      if (ws === except) continue;
      try { ws.send(text); } catch { /* closing */ }
    }
  }

  // What core/dashboard.mjs needs. commit() only marks the state; the caller saves after the call,
  // because core calls commit() without awaiting it.
  coreCtx() {
    return {
      state: this.state,
      timeZone: this.timeZone,
      guide: GUIDE,
      kit: KIT,
      version: VERSION,
      commit: () => {
        this.state.updatedAt = Date.now();
        this.dirty = true;
      },
      command: (cmd) => {
        const n = this.ctx.getWebSockets().length;
        if (!n) return 'No dashboard is open right now, so nothing happened on screen. Open a new tab to see it.';
        this.sendAll({ t: 'command', command: cmd });
        return `Sent to ${n} open dashboard${n > 1 ? 's' : ''}.`;
      },
      tabsOpen: () => this.ctx.getWebSockets().length,
      presence: () => {
        let newest = null;
        for (const ws of this.ctx.getWebSockets()) {
          const p = ws.deserializeAttachment()?.presence;
          if (p && (!newest || p.at > newest.at)) newest = p;
        }
        return newest && Date.now() - newest.at < PRESENCE_MS ? newest : null;
      },
      calendar: async () => {
        const snap = await this.ctx.storage.get('calendar');
        return snap ? { events: snap.events, asOf: snap.at } : { events: [], asOf: null };
      },
    };
  }

  // ------------------------------------------------------------ RPC
  async setAccount({ sub, email, name }) {
    await this.ctx.storage.put('account', { sub, email, name });
  }

  async mcp(body, { sessionId, clientName } = {}) {
    const sid = sessionId || crypto.randomUUID();
    if (!this.sessions.has(sid)) {
      if (this.sessions.size >= MAX_SESSIONS) this.sessions.delete(this.sessions.keys().next().value);
      this.sessions.set(sid, { client: '' });
    }
    const session = this.sessions.get(sid);
    const list = Array.isArray(body) ? body : [body];
    const out = [];
    for (const msg of list) {
      const reply = await this.mcpOne(msg, session, clientName);
      if (reply) out.push(reply);
    }
    const json = Array.isArray(body) ? (out.length ? out : null) : (out[0] || null);
    return { status: json ? 200 : 202, json, sessionId: sid };
  }

  async mcpOne(msg, session, clientName) {
    if (!isObject(msg)) return { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Invalid request' } };
    // core's handleRpc also assumes a string method, so anything else stops here.
    if (typeof msg.method !== 'string') return { jsonrpc: '2.0', id: msg.id ?? null, error: { code: -32600, message: 'Invalid request' } };
    const notification = msg.method.startsWith('notifications/');
    if (!notification && !this.mcpLimiter.take()) {
      if (msg.method === 'tools/call') return toolError(msg.id, BUSY);
      return { jsonrpc: '2.0', id: msg.id ?? null, error: { code: -32000, message: BUSY } };
    }
    const reply = await handleRpc(msg, session, { ...this.coreCtx(), defaultClient: clientName || '' });
    if (reply?.result?.isError) {
      // The tool threw, maybe after changing part of the state (add_tasks with one bad title):
      // reload, as a failed save does, so memory never differs from storage.
      this.dirty = false;
      this.state = await this.store.load();
      return reply;
    }
    if (!this.dirty) return reply;
    try {
      await this.save();
    } catch (e) {
      return toolError(msg.id, e.message);
    }
    this.sendAll(stateMessage(this.state));
    return reply;
  }

  // Closes the sockets opened with one extension session (its token's hash): 4001 after a sign-out,
  // 4002 when the account's data is being deleted (the tab then forgets the account).
  async closeSession(hash, code = SIGNED_OUT) {
    if (!hash) return;
    for (const ws of this.ctx.getWebSockets()) {
      if (ws.deserializeAttachment()?.session !== hash) continue;
      try { ws.close(code === DELETED ? DELETED : SIGNED_OUT, code === DELETED ? 'deleted' : 'signed out'); } catch { /* already closed */ }
    }
  }

  async deleteEverything() {
    await this.ctx.storage.deleteAll();
    await this.ctx.storage.deleteAlarm();
    this.store = createStore(this.ctx.storage);
    this.state = createState();
    this.timeZone = 'UTC';
    this.dirty = false;
    this.sessions.clear();
    for (const ws of this.ctx.getWebSockets()) {
      try { ws.close(DELETED, 'deleted'); } catch { /* already closed */ }
    }
  }

  // ------------------------------------------------------------ WebSocket sync
  async fetch(request) {
    if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
      return new Response('Expected a WebSocket upgrade', { status: 426 });
    }
    const { 0: client, 1: server } = new WebSocketPair();
    this.ctx.acceptWebSocket(server);
    // Set by the Worker from the session that opened the socket (see closeSession).
    server.serializeAttachment({ session: request.headers.get(SESSION_HEADER) || '' });
    server.send(JSON.stringify(stateMessage(this.state, { empty: this.store.isEmpty() })));
    return new Response(null, { status: 101, webSocket: client, headers: { 'Sec-WebSocket-Protocol': SYNC_PROTOCOL } });
  }

  async webSocketMessage(ws, raw) {
    const send = (msg) => { try { ws.send(JSON.stringify(msg)); } catch { /* closing */ } };
    // Parsed first so every error can say which message it answers (`re`); see sync.mjs.
    let msg;
    let parsed = true;
    try {
      msg = JSON.parse(typeof raw === 'string' ? raw : new TextDecoder().decode(raw));
    } catch {
      parsed = false;
    }
    const re = messageType(msg);
    const fail = (code, message) => send(syncError(code, message, re));
    if (!this.syncLimiter.take()) return fail('rate_limited', BUSY);
    if (!parsed) return fail('bad_message', 'Messages must be JSON');
    const out = handleSyncMessage(this.state, msg, { timeZone: this.timeZone, empty: this.store.isEmpty() });
    if (out.timeZone && out.timeZone !== this.timeZone) {
      this.timeZone = out.timeZone;
      await this.ctx.storage.put('tz', out.timeZone);
    }
    if (out.presence) {
      try {
        ws.serializeAttachment({ ...ws.deserializeAttachment(), presence: out.presence });
      } catch {
        return fail('bad_message', 'Presence is too large'); // attachments hold at most 2 KB
      }
    }
    if (out.calendar) await this.ctx.storage.put('calendar', out.calendar);
    if (out.changed) {
      try {
        await this.save();
      } catch (e) {
        return fail(e.code === 'over_cap' ? 'over_cap' : 'save_failed', e.message);
      }
    }
    for (const reply of out.reply) send(reply);
    if (out.broadcastState) this.sendAll(stateMessage(this.state), ws);
  }

  async webSocketClose(ws, code, reason) {
    try { ws.close(code, reason); } catch { /* already closed, or a code that cannot be sent */ }
  }

  // ------------------------------------------------------------ schedules and card expiry
  async alarm() {
    const c = this.coreCtx();
    const expired = canvas.pruneExpired(this.state);
    const ran = canvas.runDue(this.state, (s) => runSchedule(this.state, s, c), this.timeZone);
    if (!expired && !ran) return this.setAlarm();
    c.commit();
    try {
      await this.save();
    } catch (e) {
      // Storage is unchanged, so the same work is due again. Try later rather than in a tight loop.
      console.error('alarm save failed:', e.message);
      return this.setAlarm(Date.now() + RETRY_FAILED_ALARM_MS);
    }
    this.sendAll(stateMessage(this.state));
  }
}

function toolError(id, message) {
  return { jsonrpc: '2.0', id: id ?? null, result: { content: [{ type: 'text', text: message }], isError: true } };
}
