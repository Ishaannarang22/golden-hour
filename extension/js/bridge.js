// The older way to keep in step: a small server the person runs on their own computer (bridge/server.mjs).
// Everything the dashboard has for it is in this file, with tailscale.js: syncing (the same interface as cloud.js,
// see sync.js), its section in Settings, and reading what it holds so it can move to an account.
import { settings, saveSettings, data, on, emit, bridgeConfig, uid } from './store.js';
import { h, iconEl, toast } from './ui.js';
import { cloud } from './cloud.js';
import { applyPatch } from './patch.js';
import { tailscaleHelper } from './tailscale.js';

let host = null;     // see sync.js
let es = null;
let probeTimer = null;
let connected = false;
let dirty = false;
let sentZone = '';   // the time zone this page last told the bridge
let status = 'Not checked';

// Changes the wholesale push (PUT /api/state) doesn't carry: ending a view, the wishes, pausing or deleting a routine item,
// data changed in a design, a moved panel, and how designs came out.
// They wait in order in one queue, kept across reloads and tabs, go out when the stream opens, and leave it only once
// the bridge has taken them. Until then they are laid over whatever the bridge sends, so nothing flashes back.
const QUEUE_KEY = 'gh.opQueue';
const CANVAS = ['card.data', 'card.place', 'card.report', 'design.report', 'design.delete'];   // only for a bridge that knows designs
const QUEUED = ['view.end', 'wishes.set', 'routine.pause', 'routine.delete', ...CANVAS];
let designs = false;
const queued = () => { try { return JSON.parse(localStorage.getItem(QUEUE_KEY)) || []; } catch { return []; } };
const keepQueue = (list) => (list.length ? localStorage.setItem(QUEUE_KEY, JSON.stringify(list)) : localStorage.removeItem(QUEUE_KEY));
let sending = false;
let retryTimer;
function sendQueued() {
  const batch = queued();
  if (!batch.length || sending || !connected) return;
  sending = true;
  clearTimeout(retryTimer);
  api('POST', '/api/ops', { ops: batch.map((q) => q.op) }).then(() => {
    const sent = new Set(batch.map((q) => q.id));
    keepQueue(queued().filter((q) => !sent.has(q.id)));
    sending = false;
    sendQueued();   // anything added meanwhile
  }, () => {
    sending = false;
    retryTimer = setTimeout(sendQueued, 5000);   // still kept; again soon, or when the stream next opens
  });
}
// The bridge's state with what is still waiting laid over it.
function withQueued(server) {
  const out = { ...server };
  for (const { op } of queued()) {
    if (op.type === 'view.end' && out.view && (!op.viewId || op.viewId === out.view.id) && (!op.startedAt || op.startedAt === out.view.startedAt)) out.view = null;
    if (op.type === 'card.data') out.cards = out.cards.map((c) => { try { return c.id === op.cardId ? { ...c, data: applyPatch(c.data, op.patch) } : c; } catch { return c; } });
    if (op.type === 'card.place') { out.spots = { ...out.spots, [op.cardId]: op.box }; if (!op.box) delete out.spots[op.cardId]; }
    if (op.type === 'design.delete') out.designs = (out.designs || []).filter((x) => x.id !== op.id);
    if (op.type === 'wishes.set') out.wishes = { text: op.text, updatedAt: op.at };
    if (op.type === 'routine.pause' || op.type === 'routine.delete') {
      const r = out.routine || { items: [] };
      out.routine = { ...r, items: op.type === 'routine.delete' ? r.items.filter((x) => x.id !== op.id) : r.items.map((x) => (x.id === op.id ? { ...x, enabled: !!op.enabled } : x)) };
    }
  }
  return out;
}

const base = () => bridgeConfig().url;
const headers = () => ({ 'Content-Type': 'application/json', ...(settings.bridge.token ? { Authorization: `Bearer ${settings.bridge.token}` } : {}) });

// Throws an Error with the bridge's own message when it refuses.
async function api(method, path, body) {
  const r = await fetch(base() + path, { method, headers: headers(), body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(5000) })
    .catch(() => { throw new Error("The bridge isn't answering"); });
  if (!r.ok) throw new Error((await r.json().catch(() => null))?.error || `${r.status}`);
  return r.status === 204 ? null : r.json();
}

// For its section in Settings: the prompt that hands the screen to an agent (form tools or commands),
// and the public address a cloud agent uses, which the bridge checks before saving.
const getAgentPrompt = async (form) => (await api('GET', `/api/agent-prompt?form=${encodeURIComponent(form)}`)).prompt;
const setPublicUrl = async (url) => { await api('PUT', '/api/public-url', { url }); };
const getPublicUrl = async () => (await api('GET', '/api/status')).publicUrl || '';
// Tailscale on this computer: { public, publicUrl, port, tailscale: { found, running, address, funnel } }.
export const getPublicSetup = () => api('GET', '/api/public-setup');
// Turns on Funnel and the token, then checks and saves the address. The bridge answers with its token, which this
// dashboard keeps so it stays connected once local requests need it. Throws with { step, url } when a step is left.
export async function runPublicSetup() {
  const r = await fetch(`${base()}/api/public-setup`, { method: 'POST', headers: headers(), signal: AbortSignal.timeout(45_000) })
    .catch(() => { throw new Error("The bridge isn't answering"); });
  const body = await r.json().catch(() => ({}));
  if (body.token && body.token !== settings.bridge.token) saveSettings({ bridge: { ...settings.bridge, token: body.token } });
  if (!r.ok) throw Object.assign(new Error(body.error || `${r.status}`), { step: body.step || '', url: body.url || '' });
  return body.url;
}

function setStatus(ok) {
  const was = `${connected}${status}`;
  if (ok !== connected) emit('bridge', ok);   // events.js can then read calendars through it
  connected = ok;
  status = ok ? 'Connected' : bridgeConfig().enabled ? 'Not running. Start it with node bridge/server.mjs' : 'Off';
  if (host && `${connected}${status}` !== was) host.changed();   // the connection came or went
}

async function onServerState(server) {
  designs = Array.isArray(server.designs);
  if (!designs) keepQueue(queued().filter((q) => !CANVAS.includes(q.op.type)));   // an older bridge would refuse the whole queue
  if (dirty || data.updatedAt > server.updatedAt) {
    // Changed here while the bridge was away (or raced it): push our copy; the server keeps the newest.
    dirty = false;
    const merged = await api('PUT', '/api/state', data).catch(() => null);
    if (merged) host?.setData(withQueued(merged));
    return;
  }
  host?.setData(withQueued(server));
}

function presence() {
  if (!connected) return;
  const zone = host.timeZone();
  const { presence: now, layout } = host.status();
  // The zone only when the stream opens or it changes here, so two dashboards in different zones don't take turns.
  api('POST', '/api/presence', { ...now, layout, timeZone: zone !== sentZone ? zone : undefined }).then(() => { sentZone = zone; }, () => {});
}
let presenceTimer;
const nudge = () => { clearTimeout(presenceTimer); if (connected) presenceTimer = setTimeout(presence, 300); };

function pushCalendars() {
  if (connected) api('PUT', '/api/calendar/sources', { sources: settings.calendar.sources }).catch(() => {});
}

function open() {
  if (es || !host) return;
  const q = settings.bridge.token ? `?token=${encodeURIComponent(settings.bridge.token)}` : '';
  es = new EventSource(`${base()}/api/stream${q}`);
  es.addEventListener('open', () => {
    setStatus(true);
    sendQueued();
    pushCalendars();
    sentZone = '';   // the most recently opened dashboard sets the zone
    presence();
  });
  es.addEventListener('state', (e) => onServerState(JSON.parse(e.data)));
  es.addEventListener('command', (e) => host?.command(JSON.parse(e.data)));
  es.addEventListener('layout', (e) => host?.layout(JSON.parse(e.data)));
  es.addEventListener('error', () => {
    close();
    setStatus(false);
    probe();
  });
}
function close() { es?.close(); es = null; }

// Check quietly whether the bridge is up before opening a stream (avoids noisy reconnect loops).
function probe() {
  clearTimeout(probeTimer);
  if (!host) return;
  if (!bridgeConfig().enabled) return setStatus(false);
  fetch(`${base()}/api/health`, { headers: headers(), signal: AbortSignal.timeout(2000) })
    .then((r) => (r.ok ? open() : Promise.reject()))
    .catch(() => { setStatus(false); probeTimer = setTimeout(probe, 15_000); });
}

on('calendar-sources', pushCalendars);
setInterval(presence, 30_000);
let lastUrl = settings.bridge.url + settings.bridge.token + settings.bridge.enabled;
on('settings', () => {
  const now = settings.bridge.url + settings.bridge.token + settings.bridge.enabled;
  if (now === lastUrl) return;
  lastUrl = now;
  close();
  probe();
});

export const bridge = {
  start(given) { if (host) return; host = given; probe(); },
  stop() { host = null; clearTimeout(probeTimer); close(); connected = false; status = 'Off'; },
  connected: () => connected,
  push(op) {
    if (CANVAS.includes(op.type) && connected && !designs) return;
    if (QUEUED.includes(op.type)) {
      keepQueue([...queued(), { id: uid(), op: op.type === 'wishes.set' ? { ...op, at: Date.now() } : op }]);
      return sendQueued();
    }
    if (!connected) { dirty = true; return; }
    api('POST', '/api/ops', { op }).catch(() => { dirty = true; });
  },
  // An imported backup should win on the bridge too.
  pushAll() { if (connected) api('PUT', '/api/state', data).then((s) => s && host?.setData(s)).catch(() => { dirty = true; }); else dirty = true; },
  nudge,
};

// ---------- moving to an account ----------
// One step, for someone signed in whose browser has used a bridge: add what it holds to the account. The bridge is only
// read. `btn` is the caller's button class.
export function bringOver({ btn }) {
  if (!inUse() || !cloud.account()) return null;
  const line = h('span', { class: 'cn-small' }, 'Tasks, notes, goal, tiles, your day, cards and routine from the older setup. They are added to your account.');
  const go = h('button', { class: btn }, 'Bring them over');
  const el = h('div', { class: 'cn-move', role: 'status' }, iconEl('laptop'), h('div', {}, h('b', {}, 'Your things on this computer'), line), go);
  go.addEventListener('click', async () => {
    go.disabled = true;
    go.textContent = 'Bringing them over…';
    try {
      const held = await api('GET', '/api/state').catch(() => { throw new Error('The older setup isn’t running on this computer. What this browser had is already in your account. Start it and try again to bring the rest.'); });
      // The state has designs without their shape and sample, and html only for those in use. Bring them whole.
      held.designs = await Promise.all((held.designs || []).filter((d) => !d.ready).map((d) => api('POST', '/api/tools/get_design', { id: d.id }).then((r) => JSON.parse(r.result)).catch(() => d)));
      await cloud.bring(held);
      saveSettings({ bridge: { ...settings.bridge, enabled: false, token: '', optedOut: true } });
      const n = (list, one) => (list?.length ? `${list.length} ${one}${list.length === 1 ? '' : 's'}` : '');
      const all = [n(held.tasks, 'task'), n(held.notes, 'note'), n(held.cards, 'card'), held.routine?.items?.length ? 'your routine' : ''].filter(Boolean);
      el.classList.add('done');
      el.replaceChildren(iconEl('check'), h('div', {}, h('b', {}, 'Everything is in your account'),
        h('span', { class: 'cn-small' }, `${all.length ? `${new Intl.ListFormat('en').format(all)}. `.replace(/^y/, 'Y') : ''}Connect your agent again, so it works with your account.`)));
    } catch (e) {
      line.textContent = e.message;
      go.disabled = false;
      go.textContent = 'Try again';
    }
  });
  return el;
}

// ---------- Settings ----------
// Only for people who already use a bridge.
export function bridgeSection({ card, head, toggle, text }) {
  return [
    ...head('Local bridge', 'The older way to connect agents, through a small server on your own computer.'),
    card('Bridge',
      toggle('bridge.enabled', 'Connect to the bridge'),
      text('bridge.url', 'Bridge URL', 'http://localhost:7788'),
      text('bridge.token', 'Access token', 'Printed when the bridge starts'),
      h('div', { class: 'row' }, h('div', { class: 'row-title' }, 'Status'), h('span', { class: 'status', id: 'bridge-status' }, status))),
    connected ? promptCard(card) : '',
  ];
}
export const inUse = () => settings.bridge.enabled || !!settings.bridge.token || bridgeConfig().enabled;

// Copy the prompt that hands the screen to an agent. The commands form holds the agent key, so it is never shown.
const LOCAL = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/;   // the bridge accepts these, but a cloud agent can't reach them
const FORMS = [
  ['tools', 'ChatGPT, Claude or a connector', 'An app on this computer with the Golden Hour tools. Paste it into a new chat.'],
  ['commands', 'A Dot or another cloud agent', 'An agent on a computer of its own, using ready-made commands. Send it as a message.'],
];
function promptCard(card) {
  return card('Hand your screen to your agent',
    h('p', { class: 'muted' }, 'One prompt sets everything up: your agent reads your day, writes its routine and checks in every 15 minutes.'),
    ...FORMS.map(promptRow));
}
function promptRow([form, title, desc]) {
  const btn = h('button', { class: 'btn', onclick: () => copy() });
  const show = (icon, text, busy = false) => { btn.replaceChildren(iconEl(icon), text); btn.disabled = busy; btn.classList.toggle('done', icon === 'check'); };
  show('copy', 'Copy prompt');
  const url = h('input', { class: 'field', type: 'url', placeholder: 'https://your-mac.your-tailnet.ts.net', 'aria-label': 'Public address' });
  const error = h('div', { class: 'pa-error', role: 'alert' });
  const save = h('button', { class: 'btn primary', onclick: () => saveAddress() }, 'Save and copy');
  const ts = form === 'commands' ? tailscaleHelper({ onSaved: (u) => { current = u; paintWhere(); copy(); } }) : '';
  const box = h('div', { class: 'pa-box', hidden: true },
    h('div', { class: 'row-desc' }, 'A cloud agent reaches this bridge through a public address.'), ts,
    h('div', { class: 'row-desc' }, 'Or any public address that reaches this same bridge, like a Cloudflare Tunnel. Golden Hour checks it before saving.'),
    h('div', { class: 'pa-line' }, url, save), error);
  url.addEventListener('keydown', (e) => { if (e.key === 'Enter') saveAddress(); });
  url.addEventListener('input', () => { error.textContent = ''; });
  // The address saved now, quietly under the title, with a way to change it (a tunnel's address can change).
  let current = '';
  const where = h('div', { class: 'row-desc pa-where', hidden: true });
  const paintWhere = () => {
    where.hidden = !current;
    where.replaceChildren(h('span', {}, 'Public address: ', h('b', {}, current.replace(/^https:\/\//, '')), LOCAL.test(current) ? ', which works only for an agent on this computer.' : ''),
      h('button', { class: 'pa-change', onclick: () => { box.hidden = !box.hidden; if (!box.hidden) { url.value = current; ts.refresh(); url.focus(); } } }, 'Change'));
  };
  if (form === 'commands') getPublicUrl().then((u) => { current = u; paintWhere(); }, () => {});
  async function copy() {
    show('copy', 'Copying…', true);
    try {
      await navigator.clipboard.writeText(await getAgentPrompt(form));
    } catch (e) {
      show('copy', 'Copy prompt');
      if (form === 'commands' && /public address/i.test(e.message)) { box.hidden = false; ts.refresh(); url.focus(); }   // the bridge needs it first
      else toast(e.name === 'NotAllowedError' ? "Couldn't copy. Try once more." : e.message);
      return;
    }
    box.hidden = true;
    show('check', 'Copied');
    toast(form === 'tools' ? 'Prompt copied. Paste it into a new chat with your agent.' : 'Prompt copied. It holds your agent key, so give it only to your agent.');
    setTimeout(() => show('copy', 'Copy prompt'), 2400);
  }
  async function saveAddress() {
    if (!url.value.trim() || save.disabled) return;
    save.disabled = true;
    save.textContent = 'Checking…';
    try {
      await setPublicUrl(url.value.trim());
      current = url.value.trim().replace(/\/+$/, '');
      paintWhere();
      await copy();
    } catch (e) {
      error.textContent = e.message;   // the bridge's own words, e.g. that the address doesn't reach it
    }
    save.disabled = false;
    save.textContent = 'Save and copy';
  }
  return h('div', { class: 'pr' },
    h('div', { class: 'row' }, h('div', {}, h('div', { class: 'row-title' }, title), h('div', { class: 'row-desc' }, desc), form === 'commands' ? where : ''), btn),
    form === 'commands' ? box : '');
}
