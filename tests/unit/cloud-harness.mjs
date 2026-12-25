// A browser for cloud.js without a browser: storage, a lock and a channel that several tabs share, and a clock that can
// be made late. Used with a pretend server here, and with the real server code in server/tests/client.test.mjs.
import { createHash, randomBytes } from 'node:crypto';
import { createCloud } from '../../extension/js/cloud.js';
import { applyOp } from '../../extension/js/ops.js';

export const sleep = (ms) => new Promise((r) => { setTimeout(r, ms); });
export async function until(fn, what = 'it to happen', ms = 4000) {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error(`Waited for ${what}`);
    await sleep(5);
  }
}

export const emptyData = () => ({ tasks: [], goal: { text: '', date: '', done: false }, top: { items: [], at: 0, source: '' }, focusLog: {}, focusSessions: {}, widgets: { clocks: [], countdowns: [], metrics: [] }, notes: [], cards: [], designs: [], spots: {}, schedules: [], view: null, wishes: { text: '', updatedAt: 0 }, routine: { owner: '', items: [] }, transit: { title: '', stop: '', departures: [], updatedAt: 0, source: '' } });

// The Web Locks a page has, as far as cloud.js uses them: one holder, the rest wait in line.
function makeLocks() {
  const line = [];
  let held = false;
  const next = () => {
    if (held || !line.length) return;
    held = true;
    const { fn, done } = line.shift();
    Promise.resolve().then(fn).finally(() => { held = false; done(); next(); });
  };
  return {
    request: (name, { signal }, fn) => new Promise((done, fail) => {
      const me = { fn, done };
      line.push(me);
      signal.addEventListener('abort', () => { const i = line.indexOf(me); if (i >= 0) { line.splice(i, 1); fail(new Error('aborted')); } });
      next();
    }),
  };
}

export function browser({ fetch, extensionId = 'abcdefghijklmnopabcdefghijklmnop', signInWindow } = {}) {
  const local = new Map();
  const saved = {};
  const watchers = new Set();
  const channels = new Set();
  const locks = makeLocks();
  const b = { local, saved, late: 0, requests: [], tabs: [], fetch };

  const change = (key, value) => { if (value === undefined) delete saved[key]; else saved[key] = value; for (const fn of [...watchers]) queueMicrotask(() => fn({ [key]: { newValue: value } })); };
  b.tab = async ({ visible = true, data = emptyData(), status } = {}) => {
    const tab = { visible, data, commands: [], layouts: [], refused: [], signedOut: 0, seen: () => {}, status: status || (() => ({ presence: {}, layout: { clock24: false } })) };
    const cloud = tab.cloud = createCloud({
      available: () => true, random: Math.random, now: () => Date.now() + b.late, extensionId: () => extensionId, label: () => 'Chrome on Test',
      randomBytes: (n) => new Uint8Array(randomBytes(n)), sha256: async (t) => createHash('sha256').update(t).digest(),
      fetch: async (url, init = {}) => { b.requests.push({ url, method: init.method, body: init.body && JSON.parse(init.body), text: init.body, token: init.headers?.Authorization, tab }); return b.fetch(url, init); },
      local: { getItem: (k) => local.get(k) ?? null, setItem(k, v) { if (b.storageFull) throw new Error('quota'); local.set(k, v); }, removeItem: (k) => local.delete(k), keys: () => [...local.keys()] },
      session: { get: async (k) => ({ [k]: saved[k] }), set: async (v) => { for (const [k, x] of Object.entries(v)) change(k, structuredClone(x)); }, remove: async (k) => change(k, undefined), onChange: (fn) => watchers.add(fn) },
      locks,
      channel() {
        const ch = { onmessage: null, close: () => channels.delete(ch), postMessage(m) { const copy = structuredClone(m); for (const x of channels) if (x !== ch) queueMicrotask(() => x.onmessage?.({ data: copy })); } };
        channels.add(ch);
        return ch;
      },
      visible: () => tab.visible, onSeen: (fn) => { tab.seen = fn; }, signInWindow: (url) => signInWindow(url),
    });
    await cloud.start({
      data: () => tab.data, setData: (d) => { tab.data = d; }, command: (c) => tab.commands.push(c), layout: (l) => tab.layouts.push(l),
      status: () => tab.status(), timeZone: () => 'America/New_York', changed() {}, refused: (why) => tab.refused.push(why), signedOut: () => { tab.signedOut += 1; },
    });
    tab.do = (op) => { tab.data = applyOp(tab.data, op); cloud.push(op); };   // what store.mutate does
    tab.show = (v) => { tab.visible = v; tab.seen(); };
    tab.titles = () => tab.data.tasks.map((t) => t.title);
    b.tabs.push(tab);
    return tab;
  };
  b.close = () => b.tabs.forEach((t) => t.cloud.stop());
  return b;
}

let n = 0;
export const task = (title, id = `t${++n}`) => ({ id, title, done: false, list: 'today', createdAt: Date.now(), doneAt: null, source: 'you' });
export const addTask = (title, id) => ({ type: 'task.add', task: task(title, id) });
