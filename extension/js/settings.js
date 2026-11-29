// Settings panel: left navigation, cards of toggles and fields. Everything is customizable here.
import { settings, saveSettings, data, replaceData, resetAll, emit } from './store.js';
import { PHOTOS } from './photos.js';
import { SCENES } from './sounds.js';
import { h, iconEl, setOpen, toast } from './ui.js';

const CATEGORIES = [
  ['parks', 'National parks'], ['waterfalls', 'Waterfalls'], ['greenery', 'Greenery'], ['goldengate', 'Golden Gate'],
  ['sf', 'San Francisco'], ['wine', 'Sonoma & Napa'], ['coast', 'Coast & beaches'], ['lakes', 'Mountains & lakes'],
  ['socal', 'LA & San Diego'], ['desert', 'Desert'],
];

let panel;
let body;
let nav;
let section = 'general';

// ---------- building blocks ----------
function get(path) { return path.split('.').reduce((o, k) => o?.[k], settings); }
function set(path, value) {
  const keys = path.split('.');
  const last = keys.pop();
  keys.reduce((o, k) => o[k], settings)[last] = value;
  saveSettings();
}

function toggle(path, title, desc) {
  const input = h('input', { type: 'checkbox', class: 'switch' });
  input.checked = !!get(path);
  input.addEventListener('change', () => set(path, input.checked));
  return h('label', { class: 'row' }, h('div', {}, h('div', { class: 'row-title' }, title), desc && h('div', { class: 'row-desc' }, desc)), input);
}
function select(path, title, options, desc) {
  const sel = h('select', { class: 'field select' }, ...options.map(([v, l]) => h('option', { value: v }, l)));
  sel.value = String(get(path));
  sel.addEventListener('change', () => set(path, isNaN(Number(sel.value)) || sel.value === '' ? sel.value : Number(sel.value)));
  return h('label', { class: 'row' }, h('div', {}, h('div', { class: 'row-title' }, title), desc && h('div', { class: 'row-desc' }, desc)), sel);
}
function number(path, title, min, max, suffix) {
  const input = h('input', { type: 'number', class: 'field num', min, max, value: get(path) });
  input.addEventListener('change', () => {
    const v = Math.min(max, Math.max(min, Number(input.value) || min));
    input.value = v;
    set(path, v);
  });
  return h('label', { class: 'row' }, h('div', { class: 'row-title' }, title), h('span', { class: 'num-wrap' }, input, suffix));
}
function text(path, title, placeholder = '') {
  const input = h('input', { class: 'field', value: get(path) || '', placeholder });
  input.addEventListener('change', () => set(path, input.value.trim()));
  return h('label', { class: 'row col' }, h('div', { class: 'row-title' }, title), input);
}
const card = (title, ...rows) => h('section', { class: 'card' }, h('h4', {}, title), ...rows);
const head = (title, sub) => [h('h2', {}, title), h('p', { class: 'sub' }, sub)];

// ---------- sections ----------
const SECTIONS = {
  general: () => [
    ...head('General', 'Choose what shows on your dashboard.'),
    card('Show',
      toggle('show.links', 'Links'), toggle('show.focusButton', 'Focus button'), toggle('show.search', 'Search box'),
      toggle('show.sounds', 'Sounds'), toggle('show.focusStat', 'Focused today'), toggle('show.calendar', 'Next event'),
      toggle('show.weather', 'Weather'), toggle('show.greeting', 'Greeting'), toggle('show.goal', 'Main goal'),
      toggle('show.quote', 'Quote'), toggle('show.todo', 'Tasks')),
    card('Clock & greeting',
      text('name', 'Your name'),
      toggle('clock24', '24-hour clock'), toggle('showSeconds', 'Show seconds'), toggle('showAmPm', 'Show AM/PM')),
    card('Search',
      select('search.engine', 'Search engine', [['google', 'Google'], ['duckduckgo', 'DuckDuckGo'], ['bing', 'Bing'], ['chatgpt', 'ChatGPT']])),
  ],
  focus: () => [
    ...head('Focus Mode', 'Timers, sounds and fewer distractions.'),
    card('Timer',
      number('timer.work', 'Focus length', 1, 180, 'min'), number('timer.short', 'Short break', 1, 60, 'min'),
      number('timer.long', 'Long break', 1, 90, 'min'), number('timer.longEvery', 'Long break after', 2, 10, 'sessions'),
      toggle('timer.autoBreaks', 'Start breaks and next sessions automatically'), toggle('timer.chime', 'Chime when a session ends')),
    card('Avoid distractions',
      toggle('focusMode.blockSites', 'Site blocker', 'Block distracting sites during focus sessions (extension only)'),
      blockedSites(),
      toggle('focusMode.blurBackground', 'Blur background', 'Soften the photo while you focus')),
    card('Make focusing a habit',
      toggle('focusMode.mantras', 'Focus mantras', 'Calm affirmations at the bottom while focusing'),
      select('timer.focusSound', 'Sound when focus starts', [['none', 'None'], ['spotify', settings.timer.focusSpotify ? `Spotify: ${settings.timer.focusSpotify.name}` : 'Spotify (pick a playlist in Sounds)'], ...SCENES.map((s) => [s.id, s.label])])),
    stashes(),
  ],
  photos: () => [
    ...head('Photos', 'California, rotating on your schedule.'),
    card('Rotation',
      select('photos.frequency', 'New photo', [['daily', 'Every day'], ['hourly', 'Every hour'], ['tab', 'Every new tab']]),
      toggle('photos.favoritesOnly', 'Favorites only'), toggle('photos.motion', 'Slow drift', 'A gentle zoom on the photo')),
    card('Places', h('div', { class: 'chips' }, ...CATEGORIES.map(([id, label]) => {
      const on = settings.photos.categories.includes(id);
      return h('button', {
        class: `chip ${on ? 'on' : ''}`,
        onclick: (e) => {
          const c = settings.photos.categories;
          if (on && c.length === 1) return toast('Keep at least one place');
          settings.photos.categories = on ? c.filter((x) => x !== id) : [...c, id];
          saveSettings();
          e.currentTarget.classList.toggle('on');
          render();
        },
      }, label, h('span', { class: 'n' }, PHOTOS.filter((p) => p.category === id).length));
    }))),
    card('Favorites', settings.photos.favorites.length
      ? h('div', { class: 'thumbs' }, ...settings.photos.favorites.map((id) => PHOTOS.find((p) => p.id === id)).filter(Boolean)
        .map((p) => h('div', { class: 'thumb', style: { backgroundImage: `url("${p.preview}")` }, title: p.title })))
      : h('p', { class: 'muted' }, 'Tap the heart next to a photo’s location to save it here.')),
  ],
  quotes: () => [
    ...head('Quotes', 'A line to start the day.'),
    card('Your quotes', customQuotes()),
  ],
  links: () => [
    ...head('Links & Bookmarks', 'Shortcuts in the top-left Links menu.'),
    card('Links', ...settings.links.map((l, i) => h('div', { class: 'row' },
      h('div', {}, h('div', { class: 'row-title' }, l.title), h('div', { class: 'row-desc' }, l.url)),
      h('button', { class: 'icon-btn', title: 'Remove', onclick: () => { settings.links.splice(i, 1); saveSettings(); render(); } }, iconEl('trash'))))),
  ],
  calendar: () => [
    ...head('Calendar', 'Private iCal links from Google, Outlook or iCloud.'),
    card('Calendars', ...settings.calendar.sources.map((s, i) => h('div', { class: 'row' },
      h('div', {}, h('div', { class: 'row-title' }, s.name), h('div', { class: 'row-desc' }, `${s.url.slice(0, 48)}…`)),
      h('button', { class: 'icon-btn', title: 'Remove', onclick: () => { settings.calendar.sources.splice(i, 1); saveSettings(); emit('calendar-sources'); render(); } }, iconEl('trash')))),
    addCalendar()),
  ],
  weather: () => [
    ...head('Weather', 'From Open-Meteo, no account needed.'),
    card('Weather',
      select('weather.units', 'Units', [['f', 'Fahrenheit'], ['c', 'Celsius']]),
      h('div', { class: 'row' }, h('div', {}, h('div', { class: 'row-title' }, 'Location'), h('div', { class: 'row-desc' }, settings.weather.place?.name || 'Automatic')),
        settings.weather.place && h('button', { class: 'btn', onclick: () => { saveSettings({ weather: { ...settings.weather, place: null } }); localStorage.removeItem('gh.weather'); render(); } }, 'Use my location'))),
  ],
  connections: () => [
    ...head('Connections', 'Let ChatGPT, Claude or Friday read and update this dashboard.'),
    card('Local bridge',
      toggle('bridge.enabled', 'Connect to the bridge'),
      text('bridge.url', 'Bridge URL', 'http://localhost:7788'),
      text('bridge.token', 'Access token', 'Printed when the bridge starts'),
      h('div', { class: 'row' }, h('div', { class: 'row-title' }, 'Status'), h('span', { class: 'status', id: 'bridge-status' }, statusText()))),
    card('How to connect',
      h('ol', { class: 'steps' },
        h('li', {}, 'Run ', h('code', {}, 'node bridge/server.mjs'), ' in the project folder.'),
        h('li', {}, 'Paste the token it prints above.'),
        h('li', {}, 'For Claude or Friday, add the MCP server shown in the README.'),
        h('li', {}, 'For ChatGPT, run ', h('code', {}, 'node bridge/server.mjs --tunnel'), ' and add the printed MCP URL as a connector.'))),
  ],
  data: () => [
    ...head('Data', 'Back up or move your dashboard.'),
    card('Backup',
      h('div', { class: 'row' }, h('div', { class: 'row-title' }, 'Export settings and tasks'), h('button', { class: 'btn', onclick: exportAll }, 'Export')),
      h('label', { class: 'row' }, h('div', { class: 'row-title' }, 'Import from a backup'), h('input', { type: 'file', accept: 'application/json', class: 'file', onchange: importAll })),
      h('div', { class: 'row' }, h('div', { class: 'row-title' }, 'Reset everything'), h('button', { class: 'btn danger', onclick: () => { if (confirm('Reset all settings and tasks on this browser?')) { resetAll(); location.reload(); } } }, 'Reset'))),
  ],
};

const NAV = [['general', 'General'], ['focus', 'Focus Mode'], ['photos', 'Photos'], ['quotes', 'Quotes'], ['links', 'Links & Bookmarks'],
  ['calendar', 'Calendar'], ['weather', 'Weather'], ['connections', 'Connections'], ['data', 'Data']];

function blockedSites() {
  const input = h('textarea', { class: 'field', rows: '3' }, settings.focusMode.blocked.join(', '));
  input.addEventListener('change', () => {
    settings.focusMode.blocked = input.value.split(/[\s,]+/).map((s) => s.trim().replace(/^https?:\/\//, '').replace(/\/.*$/, '')).filter(Boolean);
    saveSettings();
  });
  return h('label', { class: 'row col' }, h('div', { class: 'row-desc' }, 'Sites to block'), input);
}

function stashes() {
  const list = settings.focusMode.stashes || [];
  if (!list.length) return '';
  return card('Stashed tabs', ...list.map((s, i) => h('div', { class: 'row' },
    h('div', {}, h('div', { class: 'row-title' }, `${s.tabs.length} tabs`), h('div', { class: 'row-desc' }, new Date(s.at).toLocaleString())),
    h('button', {
      class: 'btn',
      onclick: async () => {
        for (const t of s.tabs) await chrome.tabs.create({ url: t.url, active: false });
        settings.focusMode.stashes.splice(i, 1);
        saveSettings();
        render();
      },
    }, 'Restore'))));
}

function customQuotes() {
  const t = h('input', { class: 'field', placeholder: 'Quote' });
  const a = h('input', { class: 'field', placeholder: 'Author (optional)' });
  return h('div', { class: 'stack' },
    ...settings.quotes.custom.map((q, i) => h('div', { class: 'row' }, h('div', {}, h('div', { class: 'row-title' }, `“${q.text}”`), h('div', { class: 'row-desc' }, q.author)),
      h('button', { class: 'icon-btn', onclick: () => { settings.quotes.custom.splice(i, 1); saveSettings(); render(); } }, iconEl('trash')))),
    t, a, h('button', {
      class: 'btn primary',
      onclick: () => {
        if (!t.value.trim()) return;
        settings.quotes.custom.push({ text: t.value.trim(), author: a.value.trim() });
        saveSettings();
        render();
      },
    }, 'Add quote'));
}

function addCalendar() {
  const n = h('input', { class: 'field', placeholder: 'Name' });
  const u = h('input', { class: 'field', placeholder: 'https://calendar.google.com/calendar/ical/…/basic.ics' });
  return h('div', { class: 'stack' }, n, u, h('button', {
    class: 'btn primary',
    onclick: () => {
      if (!u.value.trim()) return;
      settings.calendar.sources.push({ name: n.value.trim() || 'Calendar', url: u.value.trim() });
      saveSettings();
      emit('calendar-sources');
      render();
    },
  }, 'Add calendar'));
}

let bridgeStatus = 'Not checked';
function statusText() { return bridgeStatus; }
export function setBridgeStatus(s) {
  bridgeStatus = s;
  const el = document.getElementById('bridge-status');
  if (el) el.textContent = s;
}

function exportAll() {
  const blob = new Blob([JSON.stringify({ settings, data }, null, 2)], { type: 'application/json' });
  const a = h('a', { href: URL.createObjectURL(blob), download: `golden-hour-${new Date().toISOString().slice(0, 10)}.json` });
  a.click();
  URL.revokeObjectURL(a.href);
}
async function importAll(e) {
  try {
    const json = JSON.parse(await e.target.files[0].text());
    if (json.settings) saveSettings(json.settings);
    if (json.data) replaceData(json.data);
    toast('Backup imported');
    render();
  } catch {
    toast('That file is not a Golden Hour backup');
  }
}

function render() {
  nav.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.s === section));
  const scroll = body.scrollTop;
  body.replaceChildren(...SECTIONS[section]());
  body.scrollTop = scroll;
}

export function openSettings(which) {
  if (which) section = which;
  if (panel.hidden) render();
  setOpen(panel, panel.hidden);
}

export function initSettings() {
  panel = document.getElementById('settings');
  nav = h('nav', {}, ...NAV.map(([id, label]) => h('button', { 'data-s': id, onclick: () => { section = id; body.scrollTop = 0; render(); } }, label)));
  body = h('div', { class: 'settings-body' });
  panel.append(nav, body, h('button', { class: 'icon-btn settings-close', title: 'Close', onclick: () => setOpen(panel, false) }, iconEl('close')));
  panel.classList.add('pop');
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !panel.hidden) setOpen(panel, false); });
  document.addEventListener('pointerdown', (e) => {
    if (!panel.hidden && !panel.contains(e.target) && !e.target.closest('.settings-btn')) setOpen(panel, false);
  });
}
