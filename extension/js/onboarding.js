// First-run setup: seven scenes over slowly drifting photos, from your name to handing the screen to your agent.
// Every choice saves the moment it's made and the scene is remembered, so leaving or reloading loses nothing.
import { settings, saveSettings, data, mutate, on, bridgeConfig } from './store.js';
import { h, iconEl, toast } from './ui.js';
import { PHOTOS } from './photos.js';
import { FONTS } from './appearance.js';
import { partOfDay } from './clock.js';
import { cataStops } from './transit.js';
import { matchStops } from './cata.js';
import { getAgentPrompt, setPublicUrl, isConnected, reconnect } from './bridge.js';
import { tailscaleHelper } from './tailscale.js';
import { routineList } from './settings.js';

const ORDER = ['welcome', 'screen', 'look', 'agent', 'day', 'hand', 'finale'];
const DOTS = 6;            // the finale has no dot
const LEAVE = 620;         // ms for a scene to drift out before the next rises in
const MAX_WISHES = 2000;

// A photo per scene that sits calmly behind glass and text. From "Make it yours" on they follow the chosen state.
const PICKS = {
  welcome: 'bigsur2010-41-edited-1-copy-jpg',
  screen: 'blue-haze-over-wooded-slopes-unsplash-jpg',
  look: { ca: 'california-united-states-unsplash-kolstvm9imu-jpg', pa: 'flickr-nicholas-t-golden-eagle-trail-2-jpg', both: 'fallen-leaf-lake-united-states-unsplash-jpg' },
  agent: { ca: 'san-francisco-bay-bridge-western-span-at-dusk-dllu-jpg', pa: 'benjamin-franklin-bridge-philadelphia-49055788621-jpg' },
  day: { ca: 'half-dome-sunset-unsplash-jpg', pa: 'west-branch-research-and-demonstration-forest-3-27478357723-' },
  hand: { ca: 'lakeside-beach-lake-tahoe-03-jpg', pa: 'pine-creek-pennsylvania-bend-jpg' },
};
// Which way each scene's photo drifts.
const DRIFT = { welcome: ['-1.4%', '-0.6%'], screen: ['1.2%', '-0.8%'], look: ['-1%', '0.8%'], agent: ['1.4%', '0.4%'], day: ['-1.2%', '-1%'], hand: ['0.8%', '-1%'] };
const pickFor = (p) => (typeof p === 'string' ? p : p[settings.photos.region] || p.ca);
const photoOf = (id) => PHOTOS.find((p) => p.id === id);

const SLOT = [['goal', 'flag', 'Main goal'], ['top', 'tasks', 'Top three'], ['search', 'search', 'Search and links'], ['events', 'calendar', 'Next events']];
const TILES = [
  ['todo', 'tasks', 'Tasks', 'Your list for today'],
  ['focus', 'focus', 'Focus', 'A timer, and time focused today'],
  ['weather', 'partly', 'Weather', 'Now and the days ahead'],
  ['calendar', 'calendar', 'Next event', 'Your next meeting, up top'],
  ['agenda', 'board', 'Calendar panel', 'The day ahead in a glass panel'],
  ['transit', 'bus', 'Bus times', 'Live departures from your stop'],
  ['quote', 'quote', 'Quote', 'A line to start the day'],
  ['sounds', 'sound', 'Sounds', 'Rain, waves and focus music'],
  ['notes', 'note', 'Notes', 'Quick notes, a click away'],
  ['search', 'search', 'Search', 'A search box in the corner'],
  ['widgets', 'clock', 'Clocks and metrics', 'World clocks, countdowns, numbers'],
];
const SHOWS = { focus: ['focusButton', 'focusStat'] };   // tiles that stand for more than one piece
const showKeys = (key) => SHOWS[key] || [key];
const THEMES = [['dark', 'Dark'], ['light', 'Light'], ['photo', 'Photo match']];
const REGIONS = [['ca', 'California'], ['pa', 'Pennsylvania'], ['both', 'Both']];
const FORMS = [
  ['tools', 'laptop', 'Tools', 'ChatGPT, Claude or another app on this computer, or a connector'],
  ['commands', 'cloud', 'Commands', 'A Dot or another agent in the cloud'],
];
const CHIPS = ['Morning update when I start', 'My work board during work hours', 'Top three every hour', 'Midday check-in', 'Evening wrap-up', 'Sunday week ahead'];
const PASTE = {
  tools: ['Start a new chat with ChatGPT, Claude or another agent on this computer.', 'Paste the prompt. It shows your agent how to connect.', 'It writes a routine from your day and checks in every 15 minutes.'],
  commands: ['Open your Dot or cloud agent.', 'Send it the prompt as a message.', 'It writes a routine from your day and checks in every 15 minutes.'],
};

let root = null;
let stage;
let layers;
let front = 0;
let shown = '';
let at = 0;
let current = null;
let busy = false;
let paintHead = () => {};
let blocked = [];
let offs = [];
let finished = () => {};
const calm = () => document.body.classList.contains('fades');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const ob = (patch) => saveSettings({ onboarding: { ...settings.onboarding, ...patch } });

// New people (no name yet) and anyone who left in the middle. People who had a name before setup existed never see it,
// and once it is done only "Run setup again" brings it back.
export const needsOnboarding = (s) => !s.onboarding?.done && (!s.name || !!s.onboarding?.started);

export function runOnboarding({ from = 'start' } = {}) {
  if (root) return Promise.resolve();
  const o = settings.onboarding;
  at = from === 'start' && settings.name && o.started ? Math.min(o.step, DOTS - 1) : 0;
  if (from === 'settings') ob({ started: true, done: false, step: 0 });
  mount();
  enter(1);
  return new Promise((r) => { finished = r; });
}

// ---------- frame: photos, progress line, keyboard ----------
function mount() {
  layers = [h('div', { class: 'ob-photo' }), h('div', { class: 'ob-photo' })];
  shown = '';
  const back = h('button', { class: 'ob-back', onclick: () => at > 0 && go(at - 1) }, iconEl('prev'), 'Back');
  const skip = h('button', { class: 'ob-skip', onclick: () => finale() }, 'Skip setup');
  const dots = Array.from({ length: DOTS }, () => h('span', { class: 'ob-dot' }));
  const progress = h('div', { class: 'ob-progress', role: 'progressbar', 'aria-label': 'Setup', 'aria-valuemin': '1', 'aria-valuemax': String(DOTS) }, h('span', { class: 'ob-fill' }), ...dots);
  paintHead = () => {
    for (const [el, gone] of [[back, at === 0], [skip, at === 0]]) { el.classList.toggle('gone', gone); el.inert = gone; }
    progress.style.setProperty('--p', at / (DOTS - 1));
    progress.setAttribute('aria-valuenow', String(at + 1));
    dots.forEach((d, i) => { d.classList.toggle('done', i < at); d.classList.toggle('now', i === at); });
  };
  stage = h('main', { class: 'ob-stage' });
  root = h('div', { class: 'ob', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Set up Golden Hour' },
    h('div', { class: 'ob-bg', 'aria-hidden': 'true' }, ...layers, h('div', { class: 'ob-shade' })),
    h('header', { class: 'ob-head' }, back, progress, skip), stage);
  // Nothing on the dashboard can be reached behind it, and its shortcuts stay quiet.
  blocked = [...document.body.children].filter((el) => !['bg', 'scrim', 'toasts'].includes(el.id) && el.tagName !== 'SCRIPT');
  blocked.forEach((el) => { el.inert = true; });
  document.body.append(root);
  root.addEventListener('keydown', onKey);
  root.addEventListener('pointerdown', () => root.classList.remove('keys'));
  const guard = (e) => {
    if (root?.contains(e.target)) return;
    e.stopPropagation();
    if (e.key === 'Enter') { e.preventDefault(); current?.next?.(); }
  };
  addEventListener('keydown', guard, true);
  const theme = () => { root.dataset.theme = settings.appearance.theme; };
  theme();
  offs = [() => removeEventListener('keydown', guard, true), on('settings', theme)];
}

function onKey(e) {
  e.stopPropagation();   // F, T, K, N, comma and / never reach the dashboard
  if (e.key === 'Tab') root.classList.add('keys');   // focus rings only for someone moving with the keyboard
  if (e.key !== 'Enter' || e.isComposing || e.target.closest('button, a, [data-own-enter]')) return;
  if (e.target.matches('textarea') && !(e.metaKey || e.ctrlKey)) return;
  e.preventDefault();
  current?.next?.();
}

// Crossfade to a scene's photo once it has loaded; offline, the last one (or the dusk gradient) stays.
function setPhoto(id, drift = [0, 0]) {
  const ph = photoOf(id);
  if (!ph || id === shown) return;
  shown = id;
  const big = Math.max(screen.width, screen.height) * (devicePixelRatio || 1) <= 2200 ? ph.src.replace('/3840px-', '/1920px-') : ph.src;
  load(ph.preview).then(() => {
    if (shown !== id || !root) return;
    const layer = layers[1 - front];
    layer.style.backgroundImage = `url("${ph.preview}")`;
    layer.style.setProperty('--x', drift[0]);
    layer.style.setProperty('--y', drift[1]);
    layer.style.animation = 'none';   // restart the drift for the new photo
    void layer.offsetWidth;
    layer.style.animation = '';
    layer.classList.add('show');
    layers[front].classList.remove('show');
    front = 1 - front;
    load(big).then(() => { if (shown === id) layer.style.backgroundImage = `url("${big}")`; }, () => {});
  }, () => {});
}
function load(url) {
  return new Promise((resolve, reject) => { const img = new Image(); img.onload = resolve; img.onerror = reject; img.src = url; });
}

// ---------- moving between scenes ----------
function enter(dir) {
  const key = ORDER[at];
  current = SCENES[key]();
  const el = current.el;
  el.classList.add('ob-scene', `ob-s-${key}`);
  el.style.setProperty('--dir', dir);
  [...el.querySelectorAll('.ob-p, .ob-g')].forEach((p, i) => { if (!p.style.getPropertyValue('--i')) p.style.setProperty('--i', i); });
  stage.replaceChildren(el);
  stage.scrollTop = 0;
  setPhoto(current.photo, DRIFT[key]);
  paintHead();
  current.focus?.focus({ preventScroll: true });
  const after = PICKS[ORDER[at + 1]] && photoOf(pickFor(PICKS[ORDER[at + 1]]));
  if (after) new Image().src = after.preview;   // ready before it's needed
}

function leave(dir) {
  const el = current?.el;
  current?.cleanup?.();
  if (!el) return Promise.resolve();
  el.style.setProperty('--dir', dir);
  el.classList.add('leaving');
  el.inert = true;
  return wait(LEAVE);
}

async function go(to) {
  if (busy || !root || to === at) return;
  busy = true;
  const dir = to > at ? 1 : -1;
  const out = leave(dir);
  at = to;
  ob({ step: to });
  setPhoto(pickFor(PICKS[ORDER[to]]), DRIFT[ORDER[to]]);   // the photo crossfades while the content drifts out
  await out;
  enter(dir);
  busy = false;
}

// "Welcome, Sam." on a pane of glass, then the glass dissolves and the dashboard assembles piece by piece.
async function finale() {
  if (busy || !root) return;
  busy = true;
  ob({ done: true, step: ORDER.length - 1 });
  root.classList.add('ending');
  await leave(1);
  at = ORDER.length - 1;
  const el = h('section', { class: 'ob-scene ob-finale' }, h('div', { class: 'ob-pane ob-glass' }),
    h('h1', { class: 'ob-welcome' }, ...words(['Welcome,', `${settings.name}.`])));
  current = { el };
  stage.replaceChildren(el);
  await wait(calm() ? 1500 : 2200);
  el.classList.add('leaving');
  await wait(calm() ? 300 : 420);
  root.classList.add('dissolve');
  blocked.forEach((b) => { b.inert = false; });
  document.body.classList.remove('loading');
  const n = assemble();
  await wait(1700 + n * 110);
  teardown();
}

// The chosen pieces of the dashboard rise in, top to bottom.
function assemble() {
  const sel = ['#clock-wrap', '#greeting', '.below-wrap', '.launchpad', '.top-left > *', '.top-right > *', '.gpanel', '.card-stack', '#bottom-left', '#quote', '#dock'];
  const pieces = [...new Set(sel.flatMap((s) => [...document.querySelectorAll(s)]))]
    .filter((el) => !el.closest('.ob') && el.getClientRects().length && !el.hidden);
  pieces.forEach((el, i) => { el.style.setProperty('--ob-i', i); el.classList.add('ob-rise'); });
  return pieces.length;
}

function teardown() {
  offs.forEach((off) => off());
  offs = [];
  root.remove();
  root = null;
  current = null;
  busy = false;
  document.querySelectorAll('.ob-rise').forEach((el) => { el.classList.remove('ob-rise'); el.style.removeProperty('--ob-i'); });
  finished();
}

// ---------- building blocks ----------
const piece = (tag, cls, ...kids) => h(tag, { class: `${cls} ob-p` }, ...kids);
const intro = (eyebrow, title, lede) => [piece('div', 'ob-eyebrow', eyebrow), piece('h1', 'ob-title', title), lede && piece('p', 'ob-lede', lede)];
const label = (text) => piece('div', 'ob-label', text);
const actions = (...kids) => piece('div', 'ob-actions', ...kids);
const cta = (text, onclick) => h('button', { class: 'ob-cta', onclick }, text, iconEl('next'));
function words(list, from = 0) {
  return list.flatMap((w, i) => [i ? ' ' : '', h('span', { class: 'ob-word', style: { '--w': from + i } }, w)]);
}
// A small spring when something is picked (a plain moment in the calm modes).
function spring(el) {
  if (!calm()) el.animate([{ scale: 1 }, { scale: 0.95, offset: 0.3 }, { scale: 1.025, offset: 0.7 }, { scale: 1 }], { duration: 520, easing: 'ease-out' });
}
// Buttons that read as one choice of several; `paint` marks the one that's on.
function choices(items, isOn, pick, cls) {
  const btns = items.map(([value, ...kids]) => {
    const b = h('button', { class: `ob-opt ob-glass ob-g ${cls}`, 'aria-pressed': 'false' }, ...kids, h('span', { class: 'ob-tick' }, iconEl('check')));
    b.addEventListener('click', () => { pick(value); paint(); spring(b); });
    b.choice = value;
    return b;
  });
  const paint = () => btns.forEach((b) => { const v = isOn(b.choice); b.classList.toggle('on', v); b.setAttribute('aria-pressed', String(v)); });
  paint();
  return btns;
}
const onOf = (btns) => btns.find((b) => b.classList.contains('on')) || btns[0];

// ---------- the scenes ----------
const SCENES = {
  welcome() {
    const title = h('h1', { class: 'ob-title ob-hello' },
      h('span', { class: 'ob-line' }, ...words(['Good', `${partOfDay(new Date())}.`])),
      h('span', { class: 'ob-line ob-ask' }, ...words(['What’s', 'your', 'name?'], 2)));
    const input = h('input', { class: 'ob-name', 'aria-label': 'Your name', maxlength: '40', autocomplete: 'off', spellcheck: 'false' });
    input.value = settings.name;
    const hint = h('button', { class: 'ob-enter', tabindex: '-1', onclick: () => next() }, 'Press Enter', h('kbd', {}, '↵'));
    const ready = () => hint.classList.toggle('ready', !!input.value.trim());
    input.addEventListener('input', ready);
    ready();
    const next = () => {
      const name = input.value.trim();
      if (!name) {
        input.focus();
        if (!calm()) input.animate([{ translate: '0' }, { translate: '-8px' }, { translate: '6px' }, { translate: '-3px' }, { translate: '0' }], { duration: 380 });
        return;
      }
      saveSettings({ name });
      ob({ started: true });
      go(1);
    };
    const field = h('div', { class: 'ob-name-wrap ob-p', style: { '--i': 9 } }, input, hint);
    return { el: h('section', {}, title, field), photo: PICKS.welcome, focus: input, next };
  },

  screen() {
    const slot = h('div', { class: 'ob-slot ob-glass ob-g', role: 'radiogroup', 'aria-label': 'Under the greeting' }, ...SLOT.map(([mode, icon, text]) => {
      const b = h('button', { role: 'radio', onclick: () => { saveSettings({ below: { ...settings.below, mode }, show: { goal: true } }); paintSlot(); } }, iconEl(icon), text);
      b.dataset.mode = mode;
      return b;
    }));
    const paintSlot = () => slot.querySelectorAll('button').forEach((b) => {
      const v = b.dataset.mode === settings.below.mode;
      b.classList.toggle('on', v);
      b.setAttribute('aria-checked', String(v));
    });
    paintSlot();
    const bus = busPicker();
    const isOn = (key) => !!settings.show[showKeys(key)[0]];
    const tiles = TILES.map(([key, icon, title, line]) => {
      const t = h('button', { class: 'ob-tile ob-glass ob-g', 'aria-pressed': String(isOn(key)) },
        h('span', { class: 'ob-tile-ico' }, iconEl(icon)), h('b', {}, title), h('small', {}, line), h('span', { class: 'ob-tick' }, iconEl('check')));
      t.classList.toggle('on', isOn(key));
      t.addEventListener('click', () => {
        const v = !isOn(key);
        saveSettings({ show: Object.fromEntries(showKeys(key).map((k) => [k, v])) });
        t.classList.toggle('on', v);
        t.setAttribute('aria-pressed', String(v));
        spring(t);
        if (key === 'transit') bus.toggle(v);
      });
      return t;
    });
    const el = h('section', {}, ...intro('Your screen', 'What do you want to see?', 'Pick what sits under the greeting, then everything else. You can change any of it later in Settings.'),
      label('Under the greeting'), slot, label('On your screen'), h('div', { class: 'ob-tiles' }, ...tiles), bus,
      actions(cta('Continue', () => go(2))));
    return { el, photo: PICKS.screen, focus: slot.querySelector('.on'), next: () => go(2) };
  },

  look() {
    loadFonts();
    const greet = `Good ${partOfDay(new Date())}, ${settings.name}.`;
    const look = (patch) => saveSettings({ appearance: { ...settings.appearance, ...patch } });
    const themes = choices(THEMES.map(([v, text]) => [v, h('span', { class: `ob-sw ${v}` }, h('i'), h('i')), h('span', { class: 'ob-opt-name' }, text)]),
      (v) => settings.appearance.theme === v, (theme) => look({ theme }), 'ob-theme');
    const regions = choices(REGIONS.map(([v, text]) => [v, h('span', { class: 'ob-thumb', style: { backgroundImage: `url("${photoOf(PICKS.look[v]).preview}")` } }), h('span', { class: 'ob-opt-name' }, text)]),
      (v) => settings.photos.region === v, (region) => { saveSettings({ photos: { ...settings.photos, region } }); setPhoto(pickFor(PICKS.look), DRIFT.look); }, 'ob-region');
    const fonts = choices(Object.entries(FONTS).map(([k, f]) => [k, h('span', { class: 'ob-font-sample', style: { fontFamily: f.display } }, greet), h('span', { class: 'ob-opt-name' }, f.label)]),
      (k) => settings.appearance.font === k, (font) => look({ font }), 'ob-font');
    const el = h('section', {}, ...intro('The look', 'Make it yours.', 'A theme, a typeface and the places your photos come from. Each one shows right away.'),
      h('div', { class: 'ob-look' },
        h('div', { class: 'ob-col' }, label('Theme'), h('div', { class: 'ob-row3' }, ...themes), label('Photos'), h('div', { class: 'ob-row3' }, ...regions)),
        h('div', { class: 'ob-col' }, label('Font'), h('div', { class: 'ob-fonts' }, ...fonts))),
      actions(cta('Continue', () => go(3))));
    return { el, photo: pickFor(PICKS.look), focus: onOf(themes), next: () => go(3) };
  },

  agent() {
    let state = '';
    let timer = 0;
    let form = settings.onboarding.agent || 'tools';
    const self = {};
    // Your bridge: found, needs its token, or not running yet (with the one command that starts it).
    const status = h('div', { class: 'ob-bstate', role: 'status' });
    const body = h('div', { class: 'ob-bbody' });
    const custom = otherBridge(() => check(true));
    const other = h('button', { class: 'ob-link small', 'aria-expanded': 'false' }, 'Use a different bridge');
    other.addEventListener('click', () => {
      custom.hidden = !custom.hidden;
      other.setAttribute('aria-expanded', String(!custom.hidden));
      if (!custom.hidden) custom.querySelector('input').focus();
    });
    const show = (next) => {
      const was = state;
      state = next;
      paint();
      if (was === next) return;
      const dot = (kind) => h('span', { class: `ob-dot-s ${kind}` });
      const where = bridgeConfig().url.replace(/^https?:\/\//, '');
      if (next === 'looking') status.replaceChildren(dot('wait'), h('span', {}, 'Looking for your bridge…'));
      if (next === 'found') status.replaceChildren(dot('ok'), h('span', {}, 'Bridge found. Connecting…'));
      if (next === 'connected') status.replaceChildren(h('span', { class: 'ob-dot-s ok' }, iconEl('check')), h('b', {}, 'Bridge running'), h('span', { class: 'ob-addr' }, where));
      if (next === 'token') status.replaceChildren(dot('warn'), h('b', {}, 'Your bridge needs its access token'));
      if (next === 'missing') status.replaceChildren(dot('idle'), h('b', {}, 'Start your bridge'));
      body.replaceChildren(...{
        connected: [h('ul', { class: 'ob-checks' }, ...['This screen stays in sync with it.', 'Your agent reads and changes your screen through it.', 'Keep it running while you use your agent.']
          .map((line) => h('li', {}, iconEl('check'), line)))],
        token: [tokenField(() => check(true)), h('p', { class: 'small' }, 'It’s printed when the bridge starts.')],
        missing: [
          h('p', {}, 'In the golden-hour folder, run:'),
          command('npm run bridge'),
          h('p', { class: 'small' }, 'On a Mac that should keep it running, run ', h('code', {}, 'npm run mac-setup'), ' once instead.'),
          h('div', { class: 'ob-again' }, h('button', { class: 'ob-btn', onclick: () => check(true) }, 'Check again'), h('span', { class: 'small' }, h('span', { class: 'ob-breath' }), 'Checking every few seconds')),
        ],
      }[next] || []);
      bridge.classList.toggle('is-ok', next === 'connected');
      if (next === 'connected' && was) spring(bridge);
    };
    async function check(now) {
      clearTimeout(timer);
      if (isConnected()) show('connected');
      else {
        if (now || !state) show('looking');
        const found = await probe();
        if (current !== self) return;
        if (found === 'found') {
          if (!bridgeConfig().enabled) saveSettings({ bridge: { ...settings.bridge, enabled: true, optedOut: false } });   // turn sync on
          reconnect();
        }
        show(isConnected() ? 'connected' : found);
      }
      timer = setTimeout(() => check(false), 4000);
    }
    // Between checks, follow the dashboard's own connection as it comes and goes.
    const watch = setInterval(() => { if (isConnected() !== (state === 'connected')) (isConnected() ? show('connected') : check(false)); }, 400);
    const bridge = h('div', { class: 'ob-panel ob-glass ob-g' }, h('h3', {}, iconEl('plug'), 'Your bridge'), h('div', { class: 'ob-bmain' }, status, body), h('div', { class: 'ob-panel-foot' }, other), custom);

    // How your agent connects. Commands needs the public address that reaches this same bridge.
    const forms = FORMS.map(([value, icon, title, line]) => {
      const b = h('button', { class: 'ob-form', role: 'radio' }, h('span', { class: 'ob-radio' }), h('span', { class: 'ob-form-text' }, h('b', {}, title), h('small', {}, line)), iconEl(icon));
      b.addEventListener('click', () => { form = value; ob({ agent: value }); paint(); if (value === 'commands' && !saved()) { ts.refresh(); url.focus(); } });
      b.dataset.form = value;
      return b;
    });
    const url = h('input', { class: 'ob-field', type: 'url', placeholder: 'https://your-mac.your-tailnet.ts.net', 'aria-label': 'Public address', 'data-own-enter': '', spellcheck: 'false' });
    url.value = settings.onboarding.publicUrl || '';
    const save = h('button', { class: 'ob-btn' }, 'Check and save');
    const msg = h('div', { class: 'ob-msg', role: 'alert' });
    const clean = (v) => v.trim().replace(/\/+$/, '');
    const saved = () => !!settings.onboarding.publicUrl && clean(url.value) === settings.onboarding.publicUrl;
    async function saveUrl() {
      if (!clean(url.value) || save.disabled) return;
      save.disabled = true;
      save.textContent = 'Checking…';
      msg.className = 'ob-msg';
      msg.textContent = '';
      try {
        await setPublicUrl(clean(url.value));
        ob({ publicUrl: clean(url.value) });
        msg.classList.add('ok');
        msg.replaceChildren(iconEl('check'), savedLine(clean(url.value)));
      } catch (e) {
        ob({ publicUrl: '' });
        msg.textContent = e.message;   // the bridge's own words
      }
      save.textContent = 'Check and save';
      paint();
    }
    save.addEventListener('click', saveUrl);
    url.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); saveUrl(); } });
    url.addEventListener('input', () => { msg.textContent = ''; paint(); });
    // Tailscale first: one click finds the address, turns on Funnel and saves it.
    // With Tailscale ready, the address box folds behind a link so the scene still fits.
    const manual = h('div', { class: 'ob-manual' });
    const another = h('button', { class: 'ob-link small ob-another', hidden: true, onclick: () => { manual.hidden = false; another.hidden = true; url.focus(); } }, 'Use another address');
    const ts = tailscaleHelper({ btn: 'ob-btn', link: 'ob-link', extra: another, onReady: (ready) => { const fold = ready && !clean(url.value); manual.hidden = fold; another.hidden = !fold; }, onSaved: (u) => {
      url.value = u;
      ob({ publicUrl: u });
      msg.className = 'ob-msg ok';
      msg.replaceChildren(iconEl('check'), savedLine(u));
      paint();
    } });
    manual.append(h('p', { class: 'small' }, 'Or any public address that reaches this same bridge, like a Cloudflare Tunnel. Golden Hour checks it before saving.'),
      h('div', { class: 'ob-pub-line' }, url, save));
    const pub = h('div', { class: 'ob-pub' }, ts, manual, msg);
    if (saved()) { msg.classList.add('ok'); msg.replaceChildren(iconEl('check'), savedLine(settings.onboarding.publicUrl)); }
    const connects = h('div', { class: 'ob-panel ob-glass ob-g' }, h('h3', {}, iconEl('spark'), 'How your agent connects'),
      h('div', { class: 'ob-forms', role: 'radiogroup', 'aria-label': 'How your agent connects' }, ...forms), pub,
      h('p', { class: 'small ob-panel-foot' }, 'Next, your agent gets one prompt that sets everything up.'));

    const ready = () => state === 'connected' && (form === 'tools' || saved());
    const cont = cta('Continue', () => next());
    function paint() {
      forms.forEach((b) => { const v = b.dataset.form === form; b.classList.toggle('on', v); b.setAttribute('aria-checked', String(v)); });
      pub.hidden = form !== 'commands';
      save.disabled = state !== 'connected' || !clean(url.value);
      save.title = state === 'connected' ? '' : 'Start your bridge first';
      cont.disabled = !ready();
    }
    function next() {
      if (ready()) { ob({ agent: form }); go(4); } else if (form === 'commands' && state === 'connected' && !saved()) saveUrl();
    }
    const el = h('section', {}, ...intro('Your agent', 'Bring your agent.', 'Your agent decides what your screen shows through the day. It reaches Golden Hour through a small bridge on this computer.'),
      h('div', { class: 'ob-two' }, bridge, connects),
      actions(cont, h('button', { class: 'ob-link', onclick: () => finale() }, 'Later')));
    Object.assign(self, { el, photo: pickFor(PICKS.agent), focus: forms.find((b) => b.dataset.form === form), next, cleanup: () => { clearTimeout(timer); clearInterval(watch); } });
    show('looking');
    setTimeout(() => check(false), 0);
    return self;
  },

  day() {
    const input = h('textarea', { class: 'ob-wish', maxlength: String(MAX_WISHES), rows: '5', 'aria-label': 'Your day', placeholder: 'Or in your own words: a morning update when I start, my work board during the day, a wrap-up at 6.' });
    input.value = data.wishes?.text || '';
    const count = h('span', { class: 'ob-count' });
    const chips = CHIPS.map((text) => {
      const b = h('button', { class: 'ob-chip ob-glass ob-g', 'aria-pressed': 'false' }, iconEl('plus', 'ico add'), iconEl('check', 'ico yes'), h('span', {}, text));
      b.addEventListener('click', () => { toggle(text); spring(b); });
      return b;
    });
    const has = (text) => input.value.split('\n').some((l) => l.trim() === text);
    function toggle(text) {
      const lines = input.value.split('\n');
      input.value = (has(text) ? lines.filter((l) => l.trim() !== text).join('\n').trim() : `${input.value.trimEnd()}${input.value.trim() ? '\n' : ''}${text}`).slice(0, MAX_WISHES);
      paint();
      flush();
    }
    function paint() {
      chips.forEach((b, i) => { const v = has(CHIPS[i]); b.classList.toggle('on', v); b.setAttribute('aria-pressed', String(v)); });
      const left = MAX_WISHES - input.value.length;
      count.textContent = left <= 200 ? `${left} characters left` : 'Your agent turns this into its routine.';
      count.classList.toggle('warn', left <= 200);
    }
    // Saved as you go: on every tap, and a moment after typing stops.
    let timer = 0;
    function flush() {
      clearTimeout(timer);
      const text = input.value.trim().slice(0, MAX_WISHES);
      if (text !== (data.wishes?.text || '')) mutate((d) => { d.wishes = { text, updatedAt: Date.now() }; }, { type: 'wishes.set', text });
    }
    input.addEventListener('input', () => { paint(); clearTimeout(timer); timer = setTimeout(flush, 700); });
    paint();
    const el = h('section', {}, ...intro('Your day', 'What should your screen do for you through the day?', 'Tap a suggestion or say it your way. Your agent turns it into a routine.'),
      h('div', { class: 'ob-chips' }, ...chips),
      h('div', { class: 'ob-wishbox ob-glass ob-g' }, input, h('div', { class: 'ob-wish-foot' }, count)),
      actions(cta('Continue', () => { flush(); go(5); })));
    return { el, photo: pickFor(PICKS.day), focus: input, next: () => { flush(); go(5); }, cleanup: flush };
  },

  hand() {
    const form = settings.onboarding.agent || 'tools';
    let text = '';   // the real prompt; the commands form holds the agent key, so it is copied but never shown or kept
    const box = h('div', { class: 'ob-prompt-text', tabindex: '0', 'aria-label': 'The prompt for your agent' }, 'Getting your prompt…');
    const copy = h('button', { class: 'ob-btn', disabled: true }, iconEl('copy'), 'Copy');
    let failed = false;
    const fetchPrompt = () => getAgentPrompt(form).then((t) => {
      failed = false;
      text = t;
      box.textContent = t.replace(/(Bearer\s+)[^\s'"]+/g, '$1••••••••••••');
      copy.disabled = false;
    }, (e) => {
      failed = true;
      box.replaceChildren(h('span', { class: 'ob-msg' }, e.message), ' ', h('button', { class: 'ob-link', onclick: fetchPrompt }, 'Try again'));
    });
    const retry = on('bridge', (ok) => { if (ok && failed) fetchPrompt(); });   // the bridge is back: try again by itself
    copy.addEventListener('click', async () => {
      try { await navigator.clipboard.writeText(text); } catch { toast("Couldn't copy. Try once more."); return; }
      copy.replaceChildren(iconEl('check'), 'Copied');
      copy.classList.add('done');
      toast(form === 'tools' ? 'Copied. Paste it into a new chat with your agent.' : 'Copied. It holds your agent key, so give it only to your agent.');
      setTimeout(() => { copy.replaceChildren(iconEl('copy'), 'Copy'); copy.classList.remove('done'); }, 2400);
    });
    fetchPrompt();
    // A live line: waiting for the first check-in, then the routine the agent wrote, in plain words.
    const live = h('div', { class: 'ob-live ob-glass ob-g', role: 'status' });
    const prompt = h('div', { class: 'ob-prompt ob-glass ob-g' }, h('div', { class: 'ob-prompt-head' }, h('span', { class: 'ob-label-s' }, 'Your prompt'), copy), box);
    const steps = piece('ol', 'ob-steps', ...PASTE[form].map((line) => h('li', {}, line)));
    const done = cta('Done', () => finale());
    let list = null;
    const paintLive = () => {
      const r = data.routine || { items: [] };
      if (!r.items.length) {
        if (list || !live.childNodes.length) {
          list = null;
          for (const el of [live, prompt, steps]) el.classList.remove('arrived');
          live.replaceChildren(h('span', { class: 'ob-beacon' }), h('div', {}, h('b', {}, 'Waiting for your agent’s first check-in'),
            h('small', {}, 'Its routine shows up here the moment it writes one. You can finish now too.')));
        }
        return;
      }
      if (!list) {
        list = routineList(r.items, { manage: false });
        for (const el of [live, prompt, steps]) el.classList.add('arrived');
        live.replaceChildren(h('span', { class: 'ob-beacon' }), h('div', { class: 'ob-live-body' }, h('b', { class: 'ob-live-title' }), list));
        // The scene now fits (see .ob-s-hand in app.css); on a very small window, show Done with room below it.
        setTimeout(() => stage.scrollTo({ top: stage.scrollHeight, behavior: calm() ? 'auto' : 'smooth' }), 700);
      }
      const n = r.items.length;
      live.querySelector('.ob-live-title').textContent = `${r.owner || 'Your agent'} set up a routine of ${n} ${n === 1 ? 'item' : 'items'}`;
      list.update(r.items);
    };
    paintLive();
    const off = on('data', paintLive);
    const el = h('section', {}, ...intro('Your agent', 'Hand it to your agent.', form === 'tools'
      ? 'One prompt sets everything up. Paste it into a new chat with your agent.'
      : 'One prompt sets everything up. It holds your agent key, so give it only to your agent.'),
    prompt, steps, live, actions(done));
    return { el, photo: pickFor(PICKS.hand), focus: copy.disabled ? box : copy, next: () => finale(), cleanup: () => { off(); retry(); } };
  },
};

// ---------- small parts of the agent scene ----------
async function probe() {
  const { url, token } = bridgeConfig();
  try {
    const r = await fetch(`${url}/api/health`, { headers: token ? { Authorization: `Bearer ${token}` } : {}, signal: AbortSignal.timeout(2500) });
    if (r.status === 401) return 'token';
    return r.ok && (await r.json()).ok ? 'found' : 'missing';
  } catch {
    return 'missing';
  }
}

// The bridge accepts a local address too, but only an agent on this computer reaches it there.
const savedLine = (url) => (/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(url) ? 'Saved. This address works only for an agent on this computer.' : 'Saved. Your agent reaches this bridge there.');

function command(text) {
  const btn = h('button', { class: 'icon-btn', title: 'Copy', 'aria-label': `Copy ${text}` }, iconEl('copy'));
  btn.addEventListener('click', () => navigator.clipboard.writeText(text).then(() => toast('Copied. Paste it into Terminal.'), () => toast("Couldn't copy. Try once more.")));
  return h('div', { class: 'ob-cmd' }, h('code', {}, h('span', { 'aria-hidden': 'true' }, '$ '), text), btn);
}

function tokenField(recheck) {
  const input = h('input', { class: 'ob-field', type: 'password', placeholder: 'Access token', 'aria-label': 'Access token', autocomplete: 'off', 'data-own-enter': '' });
  input.value = settings.bridge.token;
  const apply = () => { saveSettings({ bridge: { ...settings.bridge, token: input.value.trim() } }); recheck(); };
  input.addEventListener('change', apply);
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); apply(); } });
  setTimeout(() => input.isConnected && input.focus({ preventScroll: true }), 0);
  return input;
}

function otherBridge(recheck) {
  const addr = h('input', { class: 'ob-field', placeholder: 'http://localhost:7788', 'aria-label': 'Bridge address', spellcheck: 'false', 'data-own-enter': '' });
  const token = h('input', { class: 'ob-field', type: 'password', placeholder: 'If it asks for one', 'aria-label': 'Access token', autocomplete: 'off', 'data-own-enter': '' });
  addr.value = settings.bridge.url;
  token.value = settings.bridge.token;
  const apply = () => { saveSettings({ bridge: { ...settings.bridge, url: addr.value.trim() || 'http://localhost:7788', token: token.value.trim() } }); recheck(); };
  for (const input of [addr, token]) {
    input.addEventListener('change', apply);
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); apply(); } });
  }
  return h('div', { class: 'ob-custom', hidden: true }, h('label', {}, h('span', {}, 'Address'), addr), h('label', {}, h('span', {}, 'Access token'), token));
}

// ---------- small parts of the other scenes ----------
// Every font at once, so each option can show the greeting in its own face.
function loadFonts() {
  if (document.querySelector('link[data-ob-fonts]')) return;
  document.head.append(h('link', { rel: 'stylesheet', 'data-ob-fonts': '', href: `https://fonts.googleapis.com/css2?${Object.values(FONTS).map((f) => `family=${f.family}`).join('&')}&display=swap` }));
}

// Bus times opens a stop search: the same CATA stops the Bus settings use.
function busPicker() {
  const input = h('input', { class: 'ob-field', placeholder: 'Search stops, like Vairo or Pattee', 'aria-label': 'Search bus stops', 'data-own-enter': '' });
  const results = h('div', { class: 'ob-results' });
  const picked = h('span', { class: 'ob-picked' });
  let all = [];
  const paint = () => {
    const stop = all.find((x) => x.StopId === settings.transit.stop);
    picked.replaceChildren(...(settings.transit.stop ? [iconEl('check'), stop ? stop.Name : `Stop ${settings.transit.stop}`] : []));
  };
  cataStops().then((list) => { all = list; paint(); }, () => {
    results.replaceChildren(h('div', { class: 'small' }, 'Can’t reach CATA right now. You can pick a stop later in Settings > Bus.'));
  });
  input.addEventListener('input', () => {
    results.replaceChildren(...matchStops(all, input.value, 5).map((x) => h('button', {
      onclick: () => { saveSettings({ transit: { ...settings.transit, stop: x.StopId } }); input.value = ''; results.replaceChildren(); paint(); },
    }, h('span', {}, x.Name), h('small', {}, `#${x.StopId}`))));
  });
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); results.querySelector('button')?.click(); } });
  paint();
  const el = h('div', { class: 'ob-bus ob-glass ob-g', hidden: !settings.show.transit },
    h('div', { class: 'ob-bus-head' }, iconEl('bus'), h('b', {}, 'Which stop?'), picked), input, results);
  el.toggle = (v) => {
    el.style.setProperty('--i', 0);
    el.hidden = !v;
    if (!v) return;
    input.focus({ preventScroll: true });
    setTimeout(() => el.scrollIntoView({ block: 'nearest', behavior: calm() ? 'auto' : 'smooth' }), 60);
  };
  return el;
}
