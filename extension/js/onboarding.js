// First-run setup: eight scenes over slowly drifting photos, from your name to handing the screen to your agent.
// Every choice saves the moment it's made and the scene is remembered, so leaving or reloading loses nothing.
import { settings, saveSettings, data, mutate, on } from './store.js';
import { h, iconEl, toast } from './ui.js';
import { PHOTOS } from './photos.js';
import { WHAT, WHERE, fits, photosFor, tapped } from './photochoice.js';
import { FONTS } from './appearance.js';
import { partOfDay } from './clock.js';
import { stopPicker } from './transit/picker.js';
import { cloud } from './cloud.js';
import { FINE_PRINT, REASONS, signInButton } from './account.js';
import { connectAgent, copyButton, startingMessage } from './connect.js';
import { count } from './usage.js';
import { routineList } from './settings.js';

const ORDER = ['welcome', 'screen', 'look', 'account', 'agent', 'day', 'hand', 'finale'];
const DOTS = 7;            // the finale has no dot
const LEAVE = 620;         // ms for a scene to drift out before the next rises in
const MAX_WISHES = 2000;

// Photos that sit calmly behind each scene's glass and text, one from every part of the world. The first that fits their choice is used.
const PICKS = {
  welcome: ['paints-of-sunrise-on-langtang-national-park-jpg', 'moonlight-in-the-sahara-jpg', 'matterhorn-sunset-2016-unsplash-jpg', 'dove-lake-tasmania-dusk-jpg',
    'amanhecer-no-hercules-jpg', 'bigsur2010-41-edited-1-copy-jpg', 'flickr-nicholas-t-wolf-rocks-3-jpg'],
  screen: ['wanaka-new-zealand-unsplash-konwfwuaauk-jpg', 'sunset-in-the-drakensberge-jpg', 'li-river-43871411004-jpg', 'odles-da-seceda-da-duman-tl-nibl-gherd-ina-jpg',
    'cuernos-del-paine-in-torres-del-paine-national-park-jpg', 'blue-haze-over-wooded-slopes-unsplash-jpg', 'flickr-nicholas-t-golden-eagle-trail-2-jpg'],
  look: ['salar-de-uyuni-bolivia-2016-02-04-dd-10-12-hdr-jpg', 'sunset-on-baobabs-38598813956-jpg', 'mount-fuji-at-sunset-march-2025-jpg', 'cypress-tree-alley-at-sunset-in-asciano-tuscany-jpg',
    'ulurupinksunrise-jpg', 'fallen-leaf-lake-united-states-unsplash-jpg', 'pine-creek-pennsylvania-bend-jpg'],
  account: ['moonlight-in-the-sahara-jpg', 'photo-f45d628a', 'foggy-fanal-forest-in-seixal-porto-moniz-madeira-2023-may-jp', 'milford-sound-new-zealand-unsplash-hrdv2awvp7o-jpg',
    'arauc-rias-ao-fundo-parque-nacional-da-serra-da-bocaina-deno', 'big-sur-united-states-unsplash-znektmmobrm-jpg', 'flickr-nicholas-t-wolf-rocks-3-jpg'],
  agent: ['notre-dame-de-paris-and-le-de-la-cit-at-dusk-140516-1-jpg', 'ksar-a-t-benhaddou-marocco-jpg', 'tokyo-tower-minato-city-jpg', 'sydney-opera-house-and-harbour-bridge-dusk-2-2019-06-21-jpg',
    'rio-de-janeiro-just-before-the-sunrise-2-jpg', 'san-francisco-bay-bridge-western-span-at-dusk-dllu-jpg', 'benjamin-franklin-bridge-philadelphia-49055788621-jpg'],
  day: ['morning-at-tham-sakoen-jpg', 'okavango-delta-sunrise-april-2025-jpg', 'hommik-viru-rabas-jpg', 'the-pinnacle-grampians-national-park-sunrise-jpg',
    'guaratiba-morning-jpg', 'half-dome-sunset-unsplash-jpg', 'west-branch-research-and-demonstration-forest-3-27478357723-'],
  hand: ['dove-lake-tasmania-dusk-jpg', '198-granite-rock-in-la-digue-island-at-sunset-photo-by-giles', 'sunset-on-ha-long-bay-vietnam-15155023914-jpg', 'litl-topp-ya-by-reinefjorden-and-festh-ltinden-in-moskenes-n',
    'purple-dawn-with-moai-49124667486-jpg', 'lakeside-beach-lake-tahoe-03-jpg', 'pine-creek-pennsylvania-bend-jpg'],
};
// The little photo on each choice of place; '' is the whole world.
const THUMBS = {
  '': 'salar-de-uyuni-bolivia-2016-02-04-dd-10-12-hdr-jpg', africa: 'sunset-on-baobabs-38598813956-jpg', asia: 'mount-fuji-at-sunset-march-2025-jpg', europe: 'matterhorn-sunset-2016-unsplash-jpg',
  'north-america': 'forrest-gump-point-monument-valley-november-2018-001-jpg', oceania: 'ulurupinksunrise-jpg', 'south-america': 'machupicchu-2026-jpg',
};
// Which way each scene's photo drifts.
const DRIFT = { welcome: ['-1.4%', '-0.6%'], screen: ['1.2%', '-0.8%'], look: ['-1%', '0.8%'], account: ['1%', '-1%'], agent: ['1.4%', '0.4%'], day: ['-1.2%', '-1%'], hand: ['0.8%', '-1%'] };
const photoOf = (id) => PHOTOS.find((p) => p.id === id);
// The scene's first photo that fits what they chose, otherwise one of theirs.
function pickFor(scene, choice = settings.photos) {
  const list = photosFor(PHOTOS, { ...settings.photos, ...choice, favoritesOnly: false });
  return PICKS[scene].find((id) => list.some((ph) => ph.id === id)) || list[ORDER.indexOf(scene) % list.length].id;
}

const SLOT = [['goal', 'flag', 'Main goal'], ['top', 'tasks', 'Top three'], ['search', 'search', 'Search and links'], ['events', 'calendar', 'Next events']];
const TILES = [
  ['todo', 'tasks', 'Tasks', 'Your list for today'],
  ['focus', 'focus', 'Focus', 'A timer, and time focused today'],
  ['weather', 'partly', 'Weather', 'Sends your location to Open-Meteo'],
  ['calendar', 'calendar', 'Next event', 'Your next meeting, up top'],
  ['agenda', 'board', 'Calendar panel', 'The day ahead in a glass panel'],
  ['transit', 'bus', 'Bus times', 'The next ones from your stop'],
  ['quote', 'quote', 'Quote', 'A line to start the day'],
  ['sounds', 'sound', 'Sounds', 'Rain, waves and focus music'],
  ['notes', 'note', 'Notes', 'Quick notes, a click away'],
  ['search', 'search', 'Search', 'A search box in the corner'],
  ['widgets', 'clock', 'Clocks and metrics', 'World clocks, countdowns, numbers'],
];
const SHOWS = { focus: ['focusButton', 'focusStat'] };   // tiles that stand for more than one piece
const showKeys = (key) => SHOWS[key] || [key];
const THEMES = [['dark', 'Dark'], ['light', 'Light'], ['photo', 'Photo match']];
const KINDS = WHAT.filter(([id]) => id !== 'mine');
const CHIPS = ['Morning update when I start', 'My work board during work hours', 'Top three every hour', 'Midday check-in', 'Evening wrap-up', 'Sunday week ahead'];
const PASTE = {
  app: ['Open a new chat with your agent.', 'Paste the message and send it.', 'It writes a routine from your day, then keeps checking in.'],
  key: ['Open your agent.', 'Send it the message, if you haven’t yet.', 'It writes a routine from your day, then keeps checking in.'],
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
// Scenes that need something the person skipped: an agent and a day to give it need an account, and handing over needs an agent that may show things.
const skips = (key) => (key === 'account' ? !cloud.available() : key === 'agent' || key === 'day' ? !cloud.account() : key === 'hand' ? !cloud.account() || !['app', 'key'].includes(settings.onboarding.agent) : false);
const near = (from, dir) => { let i = from + dir; while (skips(ORDER[i])) i += dir; return i; };
const onward = () => { const to = near(at, 1); if (ORDER[to] === 'finale') finale(); else go(to); };
const ob = (patch) => saveSettings({ onboarding: { ...settings.onboarding, ...patch } });

// New people (no name yet) and anyone who left in the middle. People who had a name before setup existed never see it,
// and once it is done only "Run setup again" brings it back.
export const needsOnboarding = (s) => !s.onboarding?.done && (!s.name || !!s.onboarding?.started);

export function runOnboarding({ from = 'start' } = {}) {
  if (root) return Promise.resolve();
  const o = settings.onboarding;
  at = from === 'start' && settings.name && o.started ? Math.min(o.step, DOTS - 1) : 0;
  if (skips(ORDER[at])) at = near(at, -1);
  if (from === 'settings') ob({ started: true, done: false, step: 0 });
  mount();
  enter(1);
  return new Promise((r) => { finished = r; });
}

// ---------- frame: photos, progress line, keyboard ----------
function mount() {
  layers = [h('div', { class: 'ob-photo' }), h('div', { class: 'ob-photo' })];
  shown = '';
  const back = h('button', { class: 'ob-back', onclick: () => at > 0 && go(near(at, -1)) }, iconEl('prev'), 'Back');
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
  const then = ORDER[near(at, 1)];
  if (PICKS[then]) new Image().src = photoOf(pickFor(then)).preview;   // ready before it's needed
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
  setPhoto(pickFor(ORDER[to]), DRIFT[ORDER[to]]);   // the photo crossfades while the content drifts out
  await out;
  enter(dir);
  busy = false;
}

// "Welcome, Sam." on a pane of glass, then the glass dissolves and the dashboard assembles piece by piece.
async function finale() {
  if (busy || !root) return;
  busy = true;
  ob({ done: true, step: ORDER.length - 1 });
  count('onboarding_finished');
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
    return { el: h('section', {}, title, field), photo: pickFor('welcome'), focus: input, next };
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
    const next = () => {
      if (settings.show.weather) saveSettings({ weather: { ...settings.weather, auto: true } });   // the tile says what that sends
      go(2);
    };
    const el = h('section', {}, ...intro('Your screen', 'What do you want to see?', 'Pick what sits under the greeting, then everything else. You can change any of it later in Settings.'),
      label('Under the greeting'), slot, label('On your screen'), h('div', { class: 'ob-tiles' }, ...tiles), bus,
      actions(cta('Continue', next)));
    return { el, photo: pickFor('screen'), focus: slot.querySelector('.on'), next };
  },

  look() {
    loadFonts();
    const greet = `Good ${partOfDay(new Date())}, ${settings.name}.`;
    const look = (patch) => saveSettings({ appearance: { ...settings.appearance, ...patch } });
    const themes = choices(THEMES.map(([v, text]) => [v, h('span', { class: `ob-sw ${v}` }, h('i'), h('i')), h('span', { class: 'ob-opt-name' }, text)]),
      (v) => settings.appearance.theme === v, (theme) => look({ theme }), 'ob-theme');
    // Any number of places and kinds of scene; '' is all of them. The background shows the one just picked.
    const pickPhotos = (key, options) => (id) => {
      const list = id ? tapped(settings.photos[key], id, options) : [];
      saveSettings({ photos: { [key]: list } });
      setPhoto(pickFor('look', list.includes(id) ? { [key]: [id] } : {}), DRIFT.look);
    };
    const isPicked = (key) => (id) => (id ? settings.photos[key].includes(id) : !settings.photos[key].length);
    const where = choices([['', 'Whole world'], ...WHERE].map(([v, text]) => [v, h('span', { class: 'ob-thumb', style: { backgroundImage: `url("${photoOf(THUMBS[v]).preview}")` } }), h('span', { class: 'ob-opt-name' }, text)]),
      isPicked('where'), pickPhotos('where', WHERE), 'ob-where');
    const what = choices([['', 'Everything'], ...KINDS].map(([v, text]) => [v, h('span', { class: 'ob-opt-name' }, text)]),
      isPicked('what'), pickPhotos('what', KINDS), 'ob-what');
    const fonts = choices(Object.entries(FONTS).map(([k, f]) => [k, h('span', { class: 'ob-font-sample', style: { fontFamily: f.display } }, greet), h('span', { class: 'ob-opt-name' }, f.label)]),
      (k) => settings.appearance.font === k, (font) => look({ font }), 'ob-font');
    const el = h('section', {}, ...intro('The look', 'Make it yours.', 'A theme, a typeface, and photos from anywhere you like.'),
      h('div', { class: 'ob-look' },
        h('div', { class: 'ob-col' }, label('Theme'), h('div', { class: 'ob-row3' }, ...themes), label('Photos of'), h('div', { class: 'ob-kinds' }, ...what)),
        h('div', { class: 'ob-col' }, label('Font'), h('div', { class: 'ob-fonts' }, ...fonts)),
        h('div', { class: 'ob-from' }, label('Photos from'), h('div', { class: 'ob-places' }, ...where))),
      actions(cta('Continue', onward)));
    return { el, photo: pickFor('look'), focus: onOf(themes), next: onward };
  },

  account() {
    const self = {};
    const { btn, say } = signInButton({ cls: 'ob-cta', onDone: () => paint(true) });
    const panel = h('div', { class: 'ob-signin ob-glass ob-g' });
    const acts = actions();
    function paint(now) {
      const me = cloud.account();
      if (me) {
        panel.replaceChildren(h('div', { class: 'cn-done' }, h('span', { class: 'cn-mark' }, iconEl('check')), h('b', {}, 'You’re signed in'), h('span', { class: 'cn-small' }, me.email)));
        const cont = cta('Continue', onward);
        acts.replaceChildren(cont);
        if (now) { spring(panel); cont.focus({ preventScroll: true }); }
      } else {
        panel.replaceChildren(...REASONS.map(([icon, title, line]) => h('div', { class: 'ac-reason' }, iconEl(icon), h('div', {}, h('b', {}, title), h('small', {}, line)))));
        acts.replaceChildren(btn, h('button', { class: 'ob-link', onclick: onward }, 'Not now'));
      }
      panel.classList.toggle('in', !!me);
      fine.hidden = !!me;
      sub.textContent = me ? 'What you had here came along, and it stays with you from now on.' : PITCH;
    }
    const PITCH = 'Sign in so your agent can reach this screen and your day follows you to every browser. Golden Hour works without it too.';
    const heading = intro('Your account', 'Keep it all with you.', PITCH);
    const sub = heading.at(-1);
    const fine = piece('p', 'ob-fine', 'With Google or a code by email. ', ...FINE_PRINT());
    paint();
    // Signed in or out in another tab.
    let was = !!cloud.account();
    const off = on('sync', () => { if (!!cloud.account() !== was && !btn.disabled) { was = !!cloud.account(); paint(); } });
    const el = h('section', {}, ...heading,
      panel, piece('div', 'ob-say', say), acts, fine);
    return Object.assign(self, { el, photo: pickFor('account'), focus: cloud.account() ? acts.querySelector('button') : btn, next: () => (cloud.account() ? onward() : btn.click()), cleanup: off });
  },

  agent() {
    let got = null;   // one that connected here, even while looking at the steps for another
    const kindOf = (agent) => (agent.level === 'read' ? 'look' : agent.kind === 'key' ? 'key' : 'app');
    // How much it may do can still change here, so that is read on the way out.
    const next = () => {
      if (cont.disabled) return;
      if (connect.agent() || got) ob({ agent: kindOf(connect.agent() || got) });
      onward();
    };
    const cont = cta('Continue', next);
    const later = h('button', { class: 'ob-link', onclick: () => { ob({ agent: '' }); onward(); } }, 'Later');
    const connect = connectAgent({
      btn: 'ob-btn', strong: 'ob-btn strong', panel: 'ob-panel ob-glass ob-g',
      onConnected: (agent) => { got = agent; if (!cont.disabled) return; cont.disabled = false; later.hidden = true; spring(cont); },
    });
    cont.disabled = !settings.onboarding.agent;
    later.hidden = !cont.disabled;
    const el = h('section', {}, ...intro('Your agent', 'Bring your agent.', 'Your own agent knows your day, so it decides what this screen shows and when. Who should it be?'), connect, actions(cont, later));
    return { el, photo: pickFor('agent'), focus: el.querySelector('.cn-agent'), next };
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
      actions(cta('Continue', () => { flush(); onward(); })));
    return { el, photo: pickFor('day'), focus: input, next: () => { flush(); onward(); }, cleanup: flush };
  },

  hand() {
    const how = settings.onboarding.agent;
    let text = '';   // the real message; the one for a key holds it, so it is copied but never shown whole or kept
    const box = h('div', { class: 'ob-prompt-text', tabindex: '0', 'aria-label': 'The message for your agent' }, 'One moment…');
    const copy = copyButton('ob-btn', 'Copy', async () => { count('agent_prompt_copied'); return text; }, how === 'key' ? 'Copied. It holds your agent’s key, so send it only to your agent.' : 'Copied. Paste it into a new chat with your agent.');
    copy.disabled = true;
    const getMessage = () => startingMessage(how).then((t) => {
      text = t;
      if (!t) box.replaceChildren('A key is shown only once, and this page was reloaded since. If your agent has its message, you’re all set. If not, ', h('button', { class: 'ob-link', onclick: () => go(ORDER.indexOf('agent')) }, 'make a new key'), '.');
      else box.textContent = t.replace(/(Bearer\s+)[^\s'"]+/g, '$1••••••••••••');
      copy.disabled = !t;
    }, (e) => { box.replaceChildren(h('span', { class: 'ob-msg' }, e.message), ' ', h('button', { class: 'ob-link', onclick: getMessage }, 'Try again')); });
    getMessage();
    // While this is open, ask a little more often, so the first check-in shows as it happens.
    const asking = setInterval(() => { if (document.visibilityState === 'visible') cloud.syncNow(); }, 4000);
    // A live line: waiting for the first check-in, then the routine the agent wrote, in plain words.
    const live = h('div', { class: 'ob-live ob-glass ob-g', role: 'status' });
    const prompt = h('div', { class: 'ob-prompt ob-glass ob-g' }, h('div', { class: 'ob-prompt-head' }, h('span', { class: 'ob-label-s' }, 'Your message'), copy), box);
    const steps = piece('ol', 'ob-steps', ...PASTE[how].map((line) => h('li', {}, line)));
    const done = cta('Done', () => finale());
    let list = null;
    const paintLive = () => {
      const r = data.routine || { items: [] };
      if (!r.items.length) {
        if (list || !live.childNodes.length) {
          list = null;
          for (const el of [live, prompt, steps]) el.classList.remove('arrived');
          live.replaceChildren(h('span', { class: 'ob-beacon' }), h('div', {}, h('b', {}, 'Waiting for your agent’s first check-in'),
            h('small', {}, 'Its routine shows up here the moment it writes one. You can finish now and it will be there later.')));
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
    const el = h('section', {}, ...intro('Your agent', 'Hand it over.', how === 'key'
      ? 'One message sets everything up. It holds your agent’s key, so send it only to your agent.'
      : 'One message sets everything up. Paste it into a new chat with your agent.'),
    prompt, steps, live, actions(done));
    return { el, photo: pickFor('hand'), focus: copy.disabled ? box : copy, next: () => finale(), cleanup: () => { off(); clearInterval(asking); } };
  },
};

// ---------- small parts of the scenes ----------
// Every font at once, so each option can show the greeting in its own face.
function loadFonts() {
  if (document.querySelector('link[data-ob-fonts]')) return;
  document.head.append(h('link', { rel: 'stylesheet', 'data-ob-fonts': '', href: `https://fonts.googleapis.com/css2?${Object.values(FONTS).map((f) => `family=${f.family}`).join('&')}&display=swap` }));
}

// Bus times opens the same agency and stop search as Settings > Bus.
function busPicker() {
  const picker = stopPicker({ showStop: true });
  const el = h('div', { class: 'ob-bus ob-glass ob-g', hidden: !settings.show.transit }, picker);
  el.toggle = (v) => {
    el.style.setProperty('--i', 0);
    el.hidden = !v;
    if (!v) return;
    picker.focusFirst();
    setTimeout(() => el.scrollIntoView({ block: 'nearest', behavior: calm() ? 'auto' : 'smooth' }), 60);
  };
  return el;
}
