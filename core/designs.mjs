// Designs: interfaces agents write once (HTML, CSS and JS) and fill by sending only data (put_card with `design` and
// `data`). They belong to the person, so every agent they connected can use and improve them. The ones in ready/ ship
// with the product, written with exactly the same system; saving one under the same id makes the person's own copy.
// Pure logic over one person's `state`. Nothing here ever runs a design: that happens only in the dashboard's sandboxed frame.

import { READY } from './ready/index.mjs';

export const MAX_HTML = 120_000;
export const MAX_DATA = 60_000;
const MAX_DESIGNS = 40;
const MAX_SAMPLE = 20_000;
const MAX_ALL = 600_000;   // all saved designs together, in characters (see the limits in canvas.mjs)
const MAX_WORDS = 1200;   // description, and shape as text
const ID = /^[a-z0-9]+(-[a-z0-9]+)*$/;

export const ensure = (state) => { state.designs ||= []; };
export const findDesign = (state, id) => state.designs.find((d) => d.id === id) || READY.find((d) => d.id === id);
export const mustFind = (state, id) => {
  const d = findDesign(state, id);
  if (!d) throw new Error(`No design called ${id}. There are: ${all(state).map((x) => x.id).join(', ')}. Save yours first with save_design.`);
  return d;
};
const all = (state) => [...state.designs, ...READY.filter((r) => !state.designs.some((d) => d.id === r.id))];
export const usedBy = (state, id) => state.cards.filter((c) => c.kind === 'design' && c.design === id).map((c) => c.id);

// Data for a card or a sample: a plain object that fits in JSON.
export function checkData(v, what = 'data', max = MAX_DATA) {
  if (v === null || typeof v !== 'object' || Array.isArray(v)) throw new Error(`${what} must be an object, like {"title": "...", "items": []}`);
  const size = JSON.stringify(v).length;
  if (size > max) throw new Error(`${what} is ${size} characters; the most is ${max}. Send only what the card shows.`);
  return v;
}

function checkHtml(html) {
  if (typeof html !== 'string' || !html.trim()) throw new Error('html is required: the markup, a <style> and a <script> in one string');
  if (html.length > MAX_HTML) throw new Error(`html is ${html.length} characters; the most is ${MAX_HTML}`);
  if (/<script\b[^>]*\ssrc\s*=/i.test(html)) throw new Error('Scripts from other places never load in a card. Write the script inline in the html.');
  if (/<(iframe|object|embed)\b/i.test(html)) throw new Error('A design cannot hold another page (iframe, object or embed). Draw it with HTML, SVG or canvas.');
  return html;
}
function words(v, what) {
  const s = typeof v === 'string' ? v.trim() : JSON.stringify(v);
  if (!s) throw new Error(`${what} is required`);
  if (s.length > MAX_WORDS) throw new Error(`${what} can be up to ${MAX_WORDS} characters`);
  return typeof v === 'string' ? s : v;
}

// Saves a new design, or improves one: fields left out stay as they are, and every card using it follows.
export function saveDesign(state, a, agent, now = new Date().toISOString()) {
  const id = String(a?.id ?? '');
  if (!ID.test(id) || id.length > 60) throw new Error('id must be short lower-case words joined by dashes, like reading-list');
  const mine = state.designs.find((d) => d.id === id);
  const was = mine || READY.find((d) => d.id === id);
  if (!was) {
    const missing = ['description', 'shape', 'sample', 'html'].filter((k) => a[k] == null);
    if (missing.length) throw new Error(`A new design needs ${missing.join(', ')}. shape says what data it takes, sample is an example of it.`);
    if (state.designs.length >= MAX_DESIGNS) throw new Error(`There are already ${MAX_DESIGNS} saved designs. Delete one you no longer use, or improve one that is close.`);
  }
  if (!mine && state.designs.length >= MAX_DESIGNS) throw new Error(`There are already ${MAX_DESIGNS} saved designs. Delete one you no longer use first.`);
  const next = {
    id,
    description: words(a.description ?? was.description, 'description'),
    shape: words(a.shape ?? was.shape, 'shape'),
    sample: checkData(a.sample ?? was.sample, 'sample', MAX_SAMPLE),
    html: checkHtml(a.html ?? was.html),
    agent: String(agent || 'Agent').slice(0, 40),
    version: (was?.version || 0) + 1,
    createdAt: mine?.createdAt || now,
    updatedAt: now,
  };
  const size = state.designs.reduce((n, d) => n + (d.id === id ? 0 : JSON.stringify(d).length), JSON.stringify(next).length);
  if (size > MAX_ALL) throw new Error(`All saved designs together can hold ${MAX_ALL} characters. Delete one you no longer use first.`);
  if (mine) Object.assign(mine, next, { tried: undefined });
  else state.designs.push(next);
  return { design: next, created: !was, copied: !!was && !mine, usedBy: usedBy(state, id) };
}

// For agents. A design still on screen has to be taken off first, so a card never loses its face by surprise.
export function deleteDesign(state, id) {
  if (!state.designs.some((d) => d.id === id)) {
    if (READY.some((d) => d.id === id)) throw new Error(`${id} comes with Golden Hour and can't be deleted. Just don't use it.`);
    return false;
  }
  const cards = usedBy(state, id);
  if (cards.length && !READY.some((d) => d.id === id)) throw new Error(`Still used by ${cards.join(', ')}. Remove or change ${cards.length > 1 ? 'those cards' : 'that card'} first.`);
  state.designs = state.designs.filter((d) => d.id !== id);
  return true;
}

export const listDesigns = (state) => all(state).map((d) => ({ id: d.id, description: d.description, shape: d.shape, ready: READY.includes(d) || undefined, by: d.agent, version: d.version, updatedAt: d.updatedAt, usedBy: usedBy(state, d.id) }));

// What dashboards get: every saved design by name (Settings lists them), and the html of the ones a card uses.
export function publicDesigns(state) {
  const used = new Set(state.cards.filter((c) => c.kind === 'design').map((c) => c.design));
  return all(state).filter((d) => used.has(d.id) || !READY.includes(d)).map((d) => ({
    id: d.id, description: d.description, agent: d.agent, ready: READY.includes(d) || undefined, version: d.version, updatedAt: d.updatedAt, html: used.has(d.id) ? d.html : undefined,
  }));
}

// ---------------------------------------------------------------- what a dashboard saw
// Agents can't see the screen, so the dashboard says how a design came out: its size, and anything wrong.
const PROBLEMS = {
  error: (p) => `it threw an error: ${p.message}`,
  blocked: (p) => `something was blocked: ${p.message}`,
  empty: () => 'it shows nothing',
  wide: (p) => `it is wider than its place: ${p.message}`,
  tall: (p) => `it is taller than its place, so it scrolls: ${p.message}`,
  hidden: (p) => `it is not showing: ${p.message}`,
  stopped: (p) => `it was paused: ${p.message}`,
};
const num = (v) => (Number.isFinite(v) ? Math.max(0, Math.min(20_000, Math.round(v))) : 0);

export function cleanReport(r) {
  const problems = (Array.isArray(r?.problems) ? r.problems : []).filter((p) => Object.hasOwn(PROBLEMS, p?.kind)).slice(0, 6)
    .map((p) => ({ kind: p.kind, message: String(p.message ?? '').slice(0, 300) }));
  return { width: num(r?.width), height: num(r?.height), problems, text: String(r?.text ?? '').slice(0, 300) };
}
export const problemWords = (problems) => problems.map((p) => PROBLEMS[p.kind](p)).join('; ');

// A new or improved design is tried out of sight on an open dashboard: its sample at three widths, long text, and no data.
export function noteTried(state, { id, version, tries }) {
  const d = state.designs.find((x) => x.id === id && x.version === version);
  if (!d || !Array.isArray(tries)) return;
  d.tried = tries.slice(0, 6).map((t) => ({ with: ['sample', 'long text', 'no data'].includes(t?.with) ? t.with : 'sample', ...cleanReport(t) }));
}
export function triedWords(tried) {
  const at = (t) => `${t.width} px wide`;
  const sizes = tried.filter((t) => t.with === 'sample').map((t) => `${t.height} px tall at ${t.width} wide`).join(', ');
  const wrong = tried.filter((t) => t.problems.length).map((t) => `With ${t.with === 'sample' ? 'your sample' : t.with}, ${at(t)}: ${problemWords(t.problems)}.`);
  const reads = tried.find((t) => t.text)?.text;
  return [`Tried it on an open dashboard: ${sizes}.`, ...(wrong.length ? wrong : ['No problems, also with long text and with no data.']), reads ? `It reads: "${reads}"` : ''].filter(Boolean).join('\n');
}
