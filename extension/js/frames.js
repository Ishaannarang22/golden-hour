// The sandboxed frames that hold interfaces agents made (card.html). Everything they may do passes through here:
// they get their data and look, and every message back is checked for its sender, shape, size and rate.
// Frames cost memory, so only cards on screen have one, at most MAX_LIVE at a time, and they rest while the tab is hidden.
// All of them share one process apart from this page: a card that hangs can't freeze the dashboard, but it does stop
// the others, so then every frame is closed and they come back one by one until the one that hangs is found and paused.
import { settings, data, on, emit } from './store.js';
import { h, icon } from './ui.js';
import { FONTS } from './appearance.js';

const MAX_LIVE = 8;
const KEEP = 60;               // cards whose memory is kept
const MAX_MEMORY = 4000;       // characters a card may remember
const MAX_MESSAGES = 300;      // a second, before a card counts as flooding
const MAX_EVENTS = 20;         // to the agent, in 10 seconds
const PING = 2000;
const HUNG = 6000;
const inExtension = location.protocol === 'chrome-extension:';
let kitCss = '';
let frameDoc = '';
const ready = Promise.all([
  fetch('css/kit.css').then((r) => r.text()).then((t) => { kitCss = t; }),
  // In the extension, card.html is a registered sandbox page. On the bridge page, sandboxed frames can't load documents
  // from the local server, so the same page is inlined with srcdoc.
  inExtension || fetch('card.html').then((r) => r.text()).then((t) => { frameDoc = t; }),
]).catch(() => {});

export const isLive = (card) => card.kind === 'html' || card.kind === 'design';
// A card's title, or what its design is called.
export const nameOf = (card) => card.title || (card.design ? card.design.replace(/-/g, ' ').replace(/^./, (c) => c.toUpperCase()) : firstWords(card.html) || card.agent);
const firstWords = (html = '') => html.replace(/<(style|script)[\s\S]*?<\/\1>|<[^>]*>|&\w+;/gi, ' ').trim().split(/\s+/).slice(0, 3).join(' ').slice(0, 28);
export const designOf = (card) => (data.designs || []).find((d) => d.id === card.design);
const markupOf = (card) => (card.kind === 'html' ? card.html || '' : designOf(card)?.html);

// ---------- what this browser remembers for each card ----------
// { mem: what gh.remember keeps, h: heights by place (so a new tab opens at the right size), told: the last report, stopped }
const KEY = 'gh.live';
let kept = null;
function keep(id, patch) {
  kept ||= (() => { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; } })();
  if (patch) {
    kept[id] = { ...kept[id], ...patch, at: Date.now() };
    for (const [k] of Object.entries(kept).sort((a, b) => b[1].at - a[1].at).slice(KEEP)) delete kept[k];
    try { localStorage.setItem(KEY, JSON.stringify(kept)); } catch { /* storage is full: it works without */ }
  }
  return kept[id] || {};
}
addEventListener('storage', (e) => { if (e.key === KEY) kept = null; });

// ---------- how things look ----------
const ACCENT = { sage: 'sage', sun: 'sun', sky: 'sky', rose: 'rose', sand: 'sand' };
function lookFor(card) {
  const body = document.body.classList;
  const font = FONTS[settings.appearance.font] || FONTS.classic;
  const clear = card.surface === 'clear';
  return {
    light: body.contains('theme-light') && !clear, calm: body.contains('fades'), clear, accent: `var(--gh-${ACCENT[card.accent] || 'sage'})`,
    display: font.display, font: settings.appearance.font === 'classic' ? '' : `https://fonts.googleapis.com/css2?family=${font.family}&display=swap`,
  };
}

// ---------- one frame per card on screen ----------
const live = new Set();        // records with a host on the page: { host, card, how, iframe, ... }
const byWindow = new WeakMap();
const seen = new IntersectionObserver((entries) => {
  for (const e of entries) {
    const r = e.target.live;
    if (!r) continue;
    r.visible = e.isIntersecting;
    if (r.visible) { r.lastSeen = Date.now(); load(r); } else tell(r, { type: 'gh-pause', on: true });
    if (r.visible) tell(r, { type: 'gh-pause', on: document.hidden });
  }
}, { rootMargin: '80px' });

const tell = (r, msg) => { if (r.begun) r.iframe?.contentWindow?.postMessage(msg, '*'); };
const words = (r, title, action) => r.host.append(h('div', { class: 'ac-rest' }, h('p', {}, title), action || ''));

// The element that shows an html or design card. how: { place, fill, room } says where it is: fill takes the height it is
// given; otherwise it grows with its content up to room px. Keep the element in the page and call update() when things change.
export function liveEl(card, how) {
  const r = { host: h('div', { class: 'ac-live' }), card, how, visible: true, lastSeen: Date.now(), messages: 0, events: [], reloads: [] };
  r.host.live = r;
  live.add(r);
  const height = keep(card.id).h?.[how.place];
  if (!how.fill && (card.height || height)) r.host.style.height = `${card.height || Math.min(height, how.room || Infinity)}px`;
  seen.observe(r.host);
  load(r);
  return r.host;
}
const given = (card) => JSON.stringify([card.updatedAt, card.data]);   // what the frame was last given; the card itself may be changed in place
export function update(host, card, how) {
  const r = host.live;
  r.card = card;
  r.how = { ...r.how, ...how };
  if (markupOf(card) !== r.markup) { if (!r.stopped || r.markup !== undefined) reload(r); return; }
  if (r.begun && r.gave !== given(card)) { r.touched = Date.now(); r.gave = given(card); tell(r, { type: 'gh-data', data: card.data || {}, of: card.updatedAt }); }
  dress(r);
}
const placed = (r) => ({ look: lookFor(r.card), place: r.how.place, fill: !!r.how.fill || !!r.card.height, room: r.how.room });
// The frame said it is there: send it its interface, data and look.
function begin(r) {
  const { card } = r;
  r.begun = true;
  r.gave = given(card);
  r.looks = JSON.stringify(placed(r));
  tell(r, { type: 'gh-render', cardId: card.id, of: card.updatedAt, html: r.markup, data: card.data || {}, css: kitCss, icons: icon, clock24: settings.clock24, state: keep(card.id).mem || {}, paused: !r.trial && (document.hidden || !r.visible), ...placed(r) });
}
function dress(r) {
  const look = placed(r);
  const key = JSON.stringify(look);
  if (!r.begun || r.looks === key) return;
  r.looks = key;
  tell(r, { type: 'gh-look', ...look });
  if (r.sized) size(r, r.sized);
}

function load(r) {
  if (r.iframe || r.stopped || r.held || !live.has(r)) return;
  const markup = markupOf(r.card);
  r.markup = markup;
  r.host.replaceChildren();
  if (markup === undefined) return words(r, 'The design for this card is missing.');
  if (!inExtension && !frameDoc) { ready.then(() => { if (frameDoc) load(r); }); return; }
  if (keep(r.card.id).stopped === sign(markup)) return rest(r);
  const others = [...live].filter((x) => x.iframe);
  if (others.length >= MAX_LIVE) {
    const spare = others.filter((x) => !x.visible || !x.host.isConnected).sort((a, b) => a.lastSeen - b.lastSeen)[0];
    if (!spare) return words(r, 'Many cards are open.', h('button', { class: 'btn', onclick: () => { unload(others.sort((a, b) => a.lastSeen - b.lastSeen)[0], true); load(r); } }, 'Show this one'));
    unload(spare);
  }
  const iframe = h('iframe', { class: 'ac-frame', sandbox: 'allow-scripts allow-popups allow-popups-to-escape-sandbox', title: r.card.title || 'Agent card' });
  if (inExtension) iframe.src = 'card.html'; else iframe.srcdoc = frameDoc;
  Object.assign(r, { iframe, begun: false, awaiting: 0, busy: 0, loads: 0, looks: '', touched: r.touched || Date.now() });
  iframe.addEventListener('load', () => {
    if (r.iframe !== iframe || (r.loads += 1) === 1) return;
    // Loaded again: it was moved on the page, or it tried to go to another page. Either way it starts over as itself.
    r.reloads = [...r.reloads.filter((t) => Date.now() - t < 20_000), Date.now()];
    if (r.reloads.length > 3) stop(r, 'It tried to open another page inside the card'); else reload(r);
  });
  r.host.append(iframe);
}
function unload(r, waiting) {
  if (!r.iframe) return;
  r.iframe.remove();
  r.iframe = null;
  r.begun = false;
  if (waiting) words(r, 'Resting to save memory.', h('button', { class: 'btn', onclick: () => load(r) }, 'Show'));
}
function reload(r) { r.stopped = false; r.iframe?.remove(); r.iframe = null; r.begun = false; load(r); }
export function drop(host) {
  const r = host.live;
  if (!r) return;
  seen.unobserve(host);
  live.delete(r);
  r.iframe = null;
}

// ---------- pausing a card that misbehaves ----------
const sign = (s) => { let n = s.length; for (let i = 0; i < s.length; i += 1) n = (n * 31 + s.charCodeAt(i)) | 0; return n; };
function rest(r) {
  r.stopped = true;
  r.iframe?.remove();
  r.iframe = null;
  r.begun = false;
  r.host.style.height = '';
  r.host.replaceChildren();
  words(r, 'This card asked too much of your computer, so it is paused.', h('button', { class: 'btn', onclick: () => { keep(r.card.id, { stopped: undefined }); reload(r); } }, 'Try again'));
}
function stop(r, why) {
  if (r.stopped) return;
  if (r.trial) return r.trial(null, why);
  keep(r.card.id, { stopped: sign(r.markup || '') });
  rest(r);
  report(r, { width: Math.round(r.host.clientWidth), height: 0, problems: [{ kind: 'stopped', message: why }], text: '' });
}

let finding = false;
setInterval(() => {
  if (document.hidden || finding) return;
  const now = performance.now();
  for (const r of [...live]) {
    r.messages = 0;
    if (!r.host.isConnected && !r.trial) { drop(r.host); continue; }
    if (!r.begun) continue;
    if (r.awaiting && now - r.awaiting > HUNG) return void find();
    if (r.visible && !r.awaiting) { r.awaiting = now; tell(r, { type: 'gh-ping' }); }
  }
}, PING);
document.addEventListener('visibilitychange', () => {
  for (const r of live) { r.awaiting = 0; tell(r, { type: 'gh-pause', on: document.hidden || !r.visible }); }
});

// Nothing answers: close every frame (which ends their process), then try them alone, the last one to change first, until
// the one that hangs shows itself. The others come back together.
const WATCH = 2500;
let lastFind = 0;
async function find() {
  finding = true;
  const all = [...live].filter((r) => r.iframe).sort((a, b) => b.touched - a.touched);
  const again = Date.now() - lastFind < 60_000;
  const why = 'It stopped answering for 6 seconds, as a script that never ends does';
  const close = (r) => { r.held = true; unload(r); };
  all.forEach(close);
  if (again) stop(all.shift(), why);   // it only hangs later on, so the last one to change is the likely one
  for (const r of again ? [] : all) {
    await wait(400);
    if (await hangs(r)) { stop(r, why); break; }
    close(r);
  }
  await wait(400);
  all.forEach((r) => { r.held = false; r.awaiting = 0; load(r); });
  lastFind = Date.now();
  finding = false;
}
async function hangs(r) {
  r.held = false;
  // While its page doesn't start, the process that hung is still on its way out, and no other card would start either.
  for (const first = performance.now(); !r.begun && live.has(r) && performance.now() - first < 60_000;) {
    load(r);
    for (const from = performance.now(); !r.begun && performance.now() - from < 2000;) await wait(50);
    if (!r.begun) { unload(r); await wait(500); }
  }
  for (const from = performance.now(); r.begun && performance.now() - from < WATCH;) {
    r.awaiting = performance.now();
    tell(r, { type: 'gh-ping' });
    while (r.awaiting && r.iframe) { if (performance.now() - r.awaiting > 3000) return true; await wait(50); }
    await wait(200);
  }
  return false;
}
const wait = (ms) => new Promise((ok) => setTimeout(ok, ms));

// ---------- messages from frames ----------
const text = (v, most) => (typeof v === 'string' && v.length <= most ? v : null);
const fits = (v, most) => { try { return (JSON.stringify(v) ?? '').length <= most; } catch { return false; } };
function size(r, height) {
  r.sized = height;
  if (r.how.fill || r.card.height || r.trial) return;
  const tall = Math.min(height, r.how.room || 420);
  if (r.host.style.height === `${tall}px`) return;
  r.host.style.height = `${tall}px`;
  keep(r.card.id, { h: { ...keep(r.card.id).h, [r.how.place]: height } });
  r.how.sized?.();
}
function report(r, clean, of = r.card.updatedAt) {
  const told = JSON.stringify([of, r.how.place, clean.width, clean.problems]);
  if (keep(r.card.id).told === told) return;
  keep(r.card.id, { told });
  emit('op', { type: 'card.report', cardId: r.card.id, of, report: clean });
}
// A panel this window has no room for (panels.js).
export const noRoom = (host, message) => { if (host?.live) report(host.live, { width: host.clientWidth, height: host.live.sized || 0, problems: [{ kind: 'hidden', message }], text: '' }); };
function cleanReport(m) {
  const n = (v) => (Number.isFinite(v) ? Math.max(0, Math.min(20_000, Math.round(v))) : 0);
  const problems = (Array.isArray(m?.problems) ? m.problems : []).slice(0, 6).map((p) => ({ kind: String(p?.kind).slice(0, 20), message: String(p?.message ?? '').slice(0, 300) }));
  return { width: n(m?.width), height: n(m?.height), problems, text: String(m?.text ?? '').slice(0, 300) };
}

// act: { send(card, event), change(card, patch), escape() } from cards.js.
export function initFrames(act) {
  // The frame is found on the page, not on load: in the extension its first message can come before its load event.
  addEventListener('message', (e) => {
    let r = byWindow.get(e.source);
    if (!r) {
      const iframe = [...document.querySelectorAll('iframe.ac-frame')].find((x) => x.contentWindow === e.source);
      r = iframe?.closest('.ac-live')?.live;
      if (!r) return;
      byWindow.set(e.source, r);
      if (r.iframe !== iframe) Object.assign(r, { iframe, begun: false });
    }
    if (r.iframe?.contentWindow !== e.source || r.stopped) return;
    if ((r.messages += 1) > MAX_MESSAGES * (PING / 1000)) return stop(r, 'It sent far too many messages');
    const m = e.data;
    if (!m || typeof m !== 'object') return;
    const { card } = r;
    switch (m.type) {
      case 'gh-ready': {
        if (r.begun) return;
        if (!kitCss) { ready.then(() => { if (kitCss && r.iframe?.contentWindow === e.source) begin(r); }); return; }
        begin(r);
        break;
      }
      case 'gh-size': if (Number.isFinite(m.height) && m.height >= 0) size(r, Math.min(Math.ceil(m.height), 20_000)); break;
      case 'gh-more': r.host.classList.toggle('more', m.on === true); break;
      case 'gh-pong':
        r.awaiting = 0;
        r.busy = Number(m.busy) > PING * 0.6 ? r.busy + 1 : 0;
        if (r.busy >= 5) stop(r, 'It kept the processor busy for 10 seconds without a rest');
        break;
      case 'gh-report': if (r.trial) r.trial(cleanReport(m.report)); else report(r, cleanReport(m.report), text(m.of, 60) ?? undefined); break;
      case 'gh-escape': act.escape(); break;
      case 'gh-remember': {
        const mem = { ...keep(card.id).mem, [String(m.key).slice(0, 60)]: m.value };
        if (!r.trial && fits(mem, MAX_MEMORY)) keep(card.id, { mem });
        break;
      }
      case 'gh-action': case 'gh-reply': case 'gh-change': {
        if (r.trial) return;
        r.events = r.events.filter((t) => Date.now() - t < 10_000);
        if (r.events.push(Date.now()) > MAX_EVENTS) {
          if (r.events.length === MAX_EVENTS + 1) report(r, { width: r.host.clientWidth, height: r.sized || 0, problems: [{ kind: 'error', message: `It sent over ${MAX_EVENTS} events in 10 seconds; the rest were dropped` }], text: '' });
          return;
        }
        if (m.type === 'gh-action' && text(m.action, 200) && fits(m.value, 4000)) act.send(card, { eventType: 'action', action: m.action, value: m.value });
        if (m.type === 'gh-reply' && text(m.value, 4000)?.trim()) act.send(card, { eventType: 'reply', value: m.value.trim() });
        if (m.type === 'gh-change' && m.patch && typeof m.patch === 'object' && fits(m.patch, 20_000)) {
          try { act.change(card, m.patch); } catch (err) { report(r, { width: r.host.clientWidth, height: r.sized || 0, problems: [{ kind: 'error', message: `gh.change: ${err.message}` }], text: '' }); }
        }
        break;
      }
      default: break;
    }
  });
  const redress = () => live.forEach(dress);
  new MutationObserver(redress).observe(document.body, { attributes: true, attributeFilter: ['class'] });   // theme and motion
  on('settings', redress);
}

// ---------- trying a design out of sight ----------
// An agent saved a design: draw it where nobody sees it, with its sample at three widths, with long text and with no data,
// and say how each came out. One tab does it for all.
const longer = (v) => (typeof v === 'string' ? (/\s/.test(v) ? `${v} ${v} ${v}`.slice(0, 400) : v) : Array.isArray(v) ? v.map(longer) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, longer(x)])) : v);
export async function tryDesign({ id, version, html, sample }) {
  const claim = `${id}|${version}`;
  if (localStorage.getItem('gh.trying') === claim) return;
  localStorage.setItem('gh.trying', claim);
  await ready;
  const box = h('div', { class: 'ac-tries', 'aria-hidden': 'true', inert: true });
  document.body.append(box);
  const one = (what, width, given) => new Promise((done) => {
    const card = { id: `try-${what}-${width}`, kind: 'html', html, data: given, updatedAt: claim };
    const r = { host: h('div', { class: 'ac-live', style: { width: `${width}px`, height: '700px' } }), card, how: { place: 'try' }, visible: true, lastSeen: Date.now(), messages: 0, events: [], reloads: [] };
    r.host.live = r;
    const finish = (out, why) => { clearTimeout(limit); done({ with: what, ...(out || { width, height: 0, problems: [{ kind: 'stopped', message: why }], text: '' }), width }); drop(r.host); r.host.remove(); };
    r.trial = finish;
    const limit = setTimeout(() => finish(null, 'It had not finished drawing after 6 seconds'), 6000);
    live.add(r);
    box.append(r.host);
    r.markup = html;
    const iframe = h('iframe', { class: 'ac-frame', sandbox: 'allow-scripts', title: 'Trying a design' });
    if (inExtension) iframe.src = 'card.html'; else iframe.srcdoc = frameDoc;
    Object.assign(r, { iframe, begun: false, awaiting: 0, busy: 0 });
    r.host.append(iframe);
  });
  const tries = await Promise.all([one('sample', 300, sample), one('sample', 620, sample), one('sample', 1080, sample), one('long text', 300, longer(sample)), one('no data', 300, {})]);
  box.remove();
  emit('op', { type: 'design.report', id, version, tries });
}
