// Settings panel: left navigation, cards of toggles and fields. Everything is customizable here.
import { settings, saveSettings, data, replaceData, resetAll, emit, on, mutate, bridgeConfig } from './store.js';
import { SCENES } from './sounds.js';
import { h, iconEl, setOpen, toast, toggleOpen, ensurePermission } from './ui.js';
import { allPhotos, inRegion, photoHistory, showPhoto } from './background.js';
import { addUserPhotos, removeUserPhoto, userPhotos } from './userphotos.js';
import { quoteHistory } from './quote.js';
import { QUOTES } from './quotes.js';
import { BUILTIN as MANTRA_LIST, history as mantraHistory, toggleFavorite as toggleMantraFav } from './mantras.js';
import { FONTS } from './appearance.js';
import { enter as startFocus } from './focus.js';
import { resetPlacement } from './panel.js';
import { AGENDA_SIZES, agendaView } from './agenda.js';
import { COLORS, calendarState } from './events.js';
import { addCalendar } from './calview.js';
import { stopPicker } from './transit/picker.js';
import { migrateTransit } from './transit/agencies.js';
import { getAgentPrompt, setPublicUrl, getPublicUrl, isConnected } from './bridge.js';
import { tailscaleHelper } from './tailscale.js';
import { cronWords, sinceWords } from './routine.js';
import { hasPast, lookBack } from './updates.js';
import { nameOf } from './frames.js';
import { runOnboarding } from './onboarding.js';

const CATEGORIES = [
  ['parks', 'Parks'], ['waterfalls', 'Waterfalls'], ['greenery', 'Forests & greenery'], ['lakes', 'Mountains & lakes'],
  ['goldengate', 'Golden Gate'], ['sf', 'San Francisco'], ['wine', 'Sonoma & Napa'], ['coast', 'Coast & beaches'],
  ['socal', 'LA & San Diego'], ['desert', 'Desert'],
  ['philly', 'Philadelphia'], ['pittsburgh', 'Pittsburgh'], ['farmland', 'Farms & countryside'], ['mine', 'My photos'],
];
const REGIONS = { both: 'California and Pennsylvania', ca: 'California', pa: 'Pennsylvania' };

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

// Features that need an optional Chrome permission, asked for the first time they're switched on.
const NEEDS = { 'linksOpts.bookmarksBar': 'bookmarks', 'linksOpts.topSitesFolder': 'topSites', 'below.launchpad': 'topSites' };

function toggle(path, title, desc) {
  const input = h('input', { type: 'checkbox', class: 'switch', 'aria-label': title });
  input.checked = path === 'bridge.enabled' ? bridgeConfig().enabled : !!get(path);
  input.addEventListener('change', async () => {
    if (input.checked && NEEDS[path] && !(await ensurePermission(NEEDS[path]))) {
      input.checked = false;
      toast('Chrome permission is needed for that.');
      return;
    }
    if (path === 'bridge.enabled') settings.bridge.optedOut = !input.checked;
    set(path, input.checked);
  });
  return h('label', { class: 'row' }, h('div', {}, h('div', { class: 'row-title' }, title), desc && h('div', { class: 'row-desc' }, desc)), input);
}
function select(path, title, options, desc) {
  const sel = h('select', { class: 'field select' }, ...options.map(([v, l]) => h('option', { value: v }, l)));
  sel.value = String(get(path));
  sel.addEventListener('change', () => set(path, isNaN(Number(sel.value)) || sel.value === '' ? sel.value : Number(sel.value)));
  return h('label', { class: 'row' }, h('div', {}, h('div', { class: 'row-title' }, title), desc && h('div', { class: 'row-desc' }, desc)), sel);
}
function seg(path, title, options, desc, after) {
  const wrap = h('div', { class: 'seg' }, ...options.map(([v, l]) => h('button', {
    class: String(get(path)) === String(v) ? 'on' : '',
    onclick: (e) => { set(path, v); wrap.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b === e.currentTarget)); after?.(); },
  }, l)));
  return h('div', { class: 'row' }, h('div', {}, h('div', { class: 'row-title' }, title), desc && h('div', { class: 'row-desc' }, desc)), wrap);
}
function tabs(key, list, onChange) {
  return h('div', { class: 'list-switch tabs-row' }, ...list.map(([k, l]) =>
    h('button', { class: `chip ${tabState[key] === k ? 'on' : ''}`, onclick: () => { tabState[key] = k; onChange(); } }, l)));
}
const tabState = { photos: 'all', quotes: 'mine', mantras: 'mine' };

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
      toggle('show.quote', 'Quote'), toggle('show.todo', 'Tasks'), toggle('show.notes', 'Notes'), toggle('show.widgets', 'Clocks, countdowns & metrics'),
      toggle('show.transit', 'Bus times'), toggle('show.agenda', 'Calendar panel')),
    card('Center',
      seg('clockStyle', 'Clock', [['digital', 'Clock'], ['percent', 'Percent'], ['analog', 'Analog']]),
      text('name', 'Your name'),
      toggle('clock24', '24-hour clock'), toggle('showSeconds', 'Show seconds'), toggle('showAmPm', 'Show AM/PM')),
    card('Below the center',
      seg('below.mode', 'Show', [['goal', 'Your #1 goal'], ['top', 'Top three'], ['search', 'Search & Links'], ['events', 'Next events']]),
      toggle('below.launchpad', 'Launchpad', 'A row of sites under the clock'),
      seg('below.launchpadSource', 'Launchpad shows', [['top', 'Most visited'], ['links', 'My links']])),
    card('Search',
      select('search.engine', 'Search engine', [['google', 'Google'], ['duckduckgo', 'DuckDuckGo'], ['bing', 'Bing'], ['chatgpt', 'ChatGPT']])),
    card('Setup',
      h('div', { class: 'row' }, h('div', {}, h('div', { class: 'row-title' }, 'Run setup again'), h('div', { class: 'row-desc' }, 'Your screen, the look and your agent, one step at a time.')),
        h('button', { class: 'btn', onclick: () => { setOpen(panel, false); runOnboarding({ from: 'settings' }); } }, 'Run setup again'))),
  ],
  focus: () => [
    h('div', { class: 'head-row' }, ...head('Focus Mode', 'Timers, sounds and fewer distractions.'),
      h('button', { class: 'btn primary', onclick: () => { setOpen(panel, false); startFocus(); } }, iconEl('play'), 'Start focusing')),
    card('Focus on one task at a time',
      toggle('focusExtras.showTasks', 'Show tasks', 'Keep the Tasks button while focusing'),
      toggle('focusExtras.topTaskInCenter', 'Top task in center', 'Use your first task for today as "I will focus on"'),
      seg('focusExtras.countUp', 'Time', [[false, 'Pomodoro'], [true, 'Count up']], 'Focus/break timers, or simply count up')),
    card('Show during focus',
      toggle('focusExtras.showLinks', 'Links'), toggle('focusExtras.showCalendar', 'Calendar'), toggle('focusExtras.showWidgets', 'Clocks, countdowns & metrics')),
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
    ...head('Photos', `${REGIONS[settings.photos.region]}, rotating on your schedule.`),
    card('Rotation',
      seg('photos.region', 'State', [['ca', 'California'], ['pa', 'Pennsylvania'], ['both', 'Both']], '', render),
      select('photos.frequency', 'New photo', [['daily', 'Every day'], ['hourly', 'Every hour'], ['tab', 'Every new tab']]),
      toggle('photos.favoritesOnly', 'Favorites only'), toggle('photos.motion', 'Slow drift', 'A gentle zoom on the photo')),
    places(),
    gallery(),
  ],
  quotes: () => [
    ...head('Quotes', 'A line to start the day.'),
    quotesCard(),
  ],
  links: () => [
    ...head('Links & Bookmarks', 'Quick access to your favorite places.'),
    card('Links',
      toggle('linksOpts.newTab', 'Open links in a new tab'),
      toggle('linksOpts.stayOpen', 'Stay open', 'Keep the Links menu open on every new tab')),
    card('Bookmarks bar',
      toggle('linksOpts.bookmarksBar', 'Show bookmarks bar', 'Your Chrome bookmarks along the top (extension only)'),
      toggle('linksOpts.iconsOnly', 'Icons only', 'Hide titles for a clean, compact look'),
      toggle('linksOpts.topSitesFolder', 'Top sites folder', 'Your most visited sites as the first folder'),
      toggle('linksOpts.bookmarksManager', 'Bookmarks manager shortcut')),
    card('Your links', ...settings.links.map((l, i) => h('div', { class: 'row' },
      h('div', {}, h('div', { class: 'row-title' }, l.title), h('div', { class: 'row-desc' }, l.url)),
      h('button', { class: 'icon-btn', title: 'Remove', onclick: () => { settings.links.splice(i, 1); saveSettings(); render(); } }, iconEl('trash'))))),
  ],
  calendar: () => [
    ...head('Calendar', 'Private iCal links from Google, Outlook or iCloud.'),
    card('Calendars', ...settings.calendar.sources.map((s, i) => h('div', { class: 'row' },
      h('div', {}, h('div', { class: 'row-title' }, s.name), h('div', { class: 'row-desc' }, calendarState().failed.includes(s.name)
        ? 'Did not load. Copy the link from your calendar again, then add it here.' : `${s.url.slice(0, 40)}…`)),
      calendarColors(s),
      h('button', { class: 'icon-btn', title: 'Remove', onclick: () => { settings.calendar.sources.splice(i, 1); saveSettings(); emit('calendar-sources'); render(); } }, iconEl('trash')))),
    calendarForm()),
    card('Calendar panel',
      toggle('show.agenda', 'Show calendar panel', 'Your day in a glass panel.'),
      agendaSize(),
      seg('agenda.scale', 'Text size', [[0.85, 'Small'], [1, 'Medium'], [1.3, 'Large']]),
      h('div', { class: 'row' },
        h('div', {}, h('div', { class: 'row-title' }, 'Position'), h('div', { class: 'row-desc' }, 'Drag the top of the panel to move it')),
        h('button', { class: 'btn', onclick: () => { resetPlacement('agenda'); render(); } }, 'Reset'))),
  ],
  weather: () => [
    ...head('Weather', 'From Open-Meteo, no account needed.'),
    card('Weather',
      select('weather.units', 'Units', [['f', 'Fahrenheit'], ['c', 'Celsius']]),
      h('div', { class: 'row' }, h('div', {}, h('div', { class: 'row-title' }, 'Location'), h('div', { class: 'row-desc' }, settings.weather.place?.name || 'Automatic')),
        settings.weather.place && h('button', { class: 'btn', onclick: () => { saveSettings({ weather: { ...settings.weather, place: null } }); localStorage.removeItem('gh.weather'); render(); } }, 'Use my location'))),
  ],
  bus: () => [
    ...head('Bus', 'The next buses, trams or trains from your stop.'),
    card('Your stop', stopPicker({ showStop: true })),
    card('Bus times',
      toggle('show.transit', 'Show bus times', 'Kept up to date while the page is open. Drag the panel\'s corner down to see more.'),
      seg('transit.scale', 'Size', [[0.85, 'Small'], [1, 'Medium'], [1.3, 'Large']], "Or drag the panel's bottom-right corner"),
      h('div', { class: 'row' },
        h('div', {}, h('div', { class: 'row-title' }, 'Position'), h('div', { class: 'row-desc' }, 'Drag the top of the panel to move it. Double-click it to put it back.')),
        h('button', { class: 'btn', onclick: () => { resetPlacement('transit'); render(); } }, 'Reset'))),
  ],
  appearance: () => [
    ...head('Appearance', 'Make it yours.'),
    card('Style',
      seg('appearance.theme', 'Theme', [['dark', 'Dark'], ['light', 'Light'], ['system', 'System'], ['photo', 'Photo match']], 'Color of panels and menus'),
      h('div', { class: 'row col' }, h('div', { class: 'row-title' }, 'Font'), h('div', { class: 'font-grid' }, ...Object.entries(FONTS).map(([k, f]) =>
        h('button', { class: `font-opt ${settings.appearance.font === k ? 'on' : ''}`, style: { fontFamily: f.display }, onclick: () => { set('appearance.font', k); render(); } }, f.label)))),
      seg('appearance.labels', 'Text labels', [['always', 'Always'], ['hover', 'Only on hover']], 'Text under the icons in the corners')),
    card('Comfort',
      toggle('appearance.lowPerformance', 'Low performance', 'Fewer blurs and animations for a faster, lighter page'),
      seg('appearance.contrast', 'Contrast boost', [['off', 'Off'], ['low', 'Low'], ['high', 'High']], 'Darken the photo behind text')),
  ],
  mantras: () => [
    ...head('Mantras', 'Simple phrases to shape your mindset.'),
    card('General',
      toggle('mantras.enabled', 'Enable mantras', 'Show a mantra in place of the greeting now and then'),
      seg('mantras.frequency', 'Frequency', [['rarely', 'Rarely'], ['often', 'Often'], ['always', 'Always']])),
    card('Feeds',
      toggle('mantras.useBuiltin', 'Golden Hour mantras', 'A curated set of calm phrases'),
      toggle('mantras.useMine', 'My mantras', 'Your own phrases, mixed in')),
    mantrasCard(),
  ],
  balance: () => [
    ...head('Balance', 'Uptime for work, downtime for you.'),
    card('Balance mode',
      toggle('balance.enabled', 'Enable Balance mode', 'Hide tasks, focus and work widgets outside your uptime')),
    card('Uptime schedule',
      seg('balance.hours', 'Hours of the day', [['8:30-4:30', '8:30-4:30'], ['9-5', '9:00-5:00'], ['9:30-5:30', '9:30-5:30'], ['custom', 'Custom']]),
      settings.balance.hours === 'custom' ? h('div', { class: 'row' }, h('div', { class: 'row-title' }, 'Custom hours'), h('span', { class: 'num-wrap' },
        hourInput('balance.customStart'), 'to', hourInput('balance.customEnd'))) : '',
      seg('balance.days', 'Days', [['weekdays', 'Weekdays'], ['every', 'Every day'], ['custom', 'Custom']]),
      settings.balance.days === 'custom' ? h('div', { class: 'chips' }, ...['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((d, i) => {
        const on = settings.balance.customDays.includes(i);
        return h('button', { class: `chip ${on ? 'on' : ''}`, onclick: () => { settings.balance.customDays = on ? settings.balance.customDays.filter((x) => x !== i) : [...settings.balance.customDays, i]; saveSettings(); render(); } }, d);
      })) : ''),
  ],
  help: () => [
    ...head('Help', 'Tips and tricks for getting around.'),
    tipCard(),
    card('Keyboard shortcuts', ...HOTKEYS.map(([k, d]) => h('div', { class: 'row' }, h('span', { class: 'row-title' }, d), h('kbd', {}, k)))),
    card('Guides',
      h('a', { class: 'row link', href: 'https://github.com/Ishaannarang22/golden-hour#readme', target: '_blank', rel: 'noopener' }, h('span', {}, 'README and setup guides'), iconEl('external')),
      h('a', { class: 'row link', href: 'https://github.com/Ishaannarang22/golden-hour/issues/new', target: '_blank', rel: 'noopener' }, h('span', {}, 'Report a problem or idea'), iconEl('external'))),
    h('a', { class: 'made-by', href: 'https://ishaannarang.xyz', target: '_blank', rel: 'noopener' }, 'Made by ', h('b', {}, 'Ishaan Narang')),
  ],
  agents: () => {
    const cards = data.cards || [];
    const agents = [...new Set(cards.map((c) => c.agent).concat(settings.agents.hidden))];
    const designs = (data.designs || []).filter((x) => !x.ready);
    const when = (iso) => (iso ? new Date(iso).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' }) : '');
    return [
      ...head('Agents', 'Your day, the routine your agent keeps, and what agents put on your dashboard.'),
      ...(isConnected() ? [dayCard(), routineCard(), promptCard()] : [card('Your day and routine', h('div', { class: 'rt-empty' }, iconEl('plug'),
        h('div', {}, h('div', { class: 'row-title' }, "Your bridge isn't connected"), h('div', { class: 'row-desc' }, "Your day, your agent's routine and its prompt live on your bridge.")),
        h('button', { class: 'btn', onclick: () => { section = 'connections'; render(); } }, 'Open Connections')))]),
      card('Permissions',
        toggle('agents.allowHtml', 'Allow custom interfaces', 'Agents can design their own. They run closed off from this page and your data'),
        ...agents.map((a) => h('div', { class: 'row' }, h('span', { class: 'row-title' }, a),
          h('button', {
            class: 'btn',
            onclick: () => { const hid = settings.agents.hidden; settings.agents.hidden = hid.includes(a) ? hid.filter((x) => x !== a) : [...hid, a]; saveSettings(); render(); },
          }, settings.agents.hidden.includes(a) ? 'Show cards' : 'Hide cards')))),
      card(`On the dashboard (${cards.length})`, ...(cards.length ? cards.map((c) => h('div', { class: 'row' },
        h('div', {}, h('div', { class: 'row-title' }, nameOf(c)), h('div', { class: 'row-desc' }, `${c.agent} \u00B7 ${c.kind || 'text'} \u00B7 ${c.place || 'stack'}${c.expiresAt ? ` \u00B7 until ${when(c.expiresAt)}` : ''}`)),
        h('button', { class: 'icon-btn', title: 'Remove', onclick: () => { mutate((d) => { d.cards = d.cards.filter((x) => x.id !== c.id); }, { type: 'card.dismiss', cardId: c.id }); render(); } }, iconEl('trash'))))
        : [h('p', { class: 'muted' }, 'Nothing yet. Connect an agent and it can place cards here.')]),
        hasPast() && h('div', { class: 'row' }, h('div', {}, h('div', { class: 'row-title' }, 'Earlier updates'), h('div', { class: 'row-desc' }, 'The last ones you dismissed or that ran out')),
          h('button', { class: 'btn', onclick: () => { setOpen(panel, false); lookBack(); } }, 'Look back'))),
      card('Designs', ...(designs.length ? designs.map((x) => h('div', { class: 'row', 'data-id': x.id },
        h('div', {}, h('div', { class: 'row-title' }, x.id.replace(/-/g, ' ').replace(/^./, (c) => c.toUpperCase())), h('div', { class: 'row-desc' }, `${x.description} Made by ${x.agent}.`)),
        h('button', { class: 'icon-btn', title: 'Delete, with the cards that use it', onclick: () => { mutate((d) => { d.designs = d.designs.filter((y) => y.id !== x.id); }, { type: 'design.delete', id: x.id }); render(); } }, iconEl('trash'))))
        : [h('p', { class: 'muted' }, 'None yet. When an agent designs something for you, it is kept here to use again.')])),
      card('Schedules', ...((data.schedules || []).length ? data.schedules.map((s) => h('div', { class: 'row' },
        h('div', {}, h('div', { class: 'row-title' }, s.name || `${s.do.type}${s.do.title ? `: ${s.do.title}` : ''}`), h('div', { class: 'row-desc' }, `${s.agent} \u00B7 ${s.cron ? `repeats (${s.cron})` : 'once'} \u00B7 next ${when(s.nextRun)}`)),
        h('button', { class: 'icon-btn', title: 'Cancel', onclick: () => { mutate((d) => { d.schedules = d.schedules.filter((x) => x.id !== s.id); }, { type: 'schedule.cancel', id: s.id }); render(); } }, iconEl('trash'))))
        : [h('p', { class: 'muted' }, 'No schedules. Agents create them with the schedule tool.')])),
      card('Connect an agent',
        h('p', { class: 'muted' }, 'Any agent can connect over MCP or plain HTTP. Point it at the guide first; it explains every tool and the design system.'),
        h('ol', { class: 'steps' },
          h('li', {}, 'Guide: ', h('code', {}, `${settings.bridge.url.replace(/\/$/, '')}/api/guide`)),
          h('li', {}, 'Tools: ', h('code', {}, `${settings.bridge.url.replace(/\/$/, '')}/api/tools`)),
          h('li', {}, 'MCP: ', h('code', {}, `${settings.bridge.url.replace(/\/$/, '')}/mcp`)),
          h('li', {}, 'Full instructions: CONNECTING.md in the project.'))),
    ];
  },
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
      h('div', { class: 'row' }, h('div', {}, h('div', { class: 'row-title' }, 'Reset this browser'), h('div', { class: 'row-desc' }, 'Clears settings, tasks and your uploaded photos here. A connected bridge keeps its own copy.')), h('button', { class: 'btn danger', onclick: () => { if (confirm('Reset all settings, tasks and uploaded photos on this browser?')) { resetAll(); indexedDB.deleteDatabase('golden-hour'); indexedDB.deleteDatabase('gh-transit'); setTimeout(() => location.reload(), 150); } } }, 'Reset'))),
  ],
};

const NAV = [['general', 'General'], ['appearance', 'Appearance'], ['focus', 'Focus Mode'], ['calendar', 'Calendar'], ['mantras', 'Mantras'],
  ['photos', 'Photos'], ['quotes', 'Quotes'], ['links', 'Links & Bookmarks'], ['balance', 'Balance'], ['weather', 'Weather'], ['bus', 'Bus'],
  ['agents', 'Agents'], ['connections', 'Connections'], ['data', 'Data'], ['help', 'Help']];

const HOTKEYS = [['F', 'Focus mode on or off'], ['Space', 'Pause or resume the timer'], ['T', 'Today board'], ['K', 'Tasks'], ['N', 'Next photo'], [',', 'Settings'], ['/', 'Search'], ['Esc', 'Close panels, leave focus mode']];
const TIPS = [
  'Double-click your name in the greeting to change it.',
  'Rest the pointer on the photo location for a moment to see just the photo.',
  'Hover the area under the greeting to switch between your goal, top three, search and next events.',
  'Pin any Spotify playlist as your focus playlist and it starts with every session.',
  'Ask ChatGPT or Claude to "set my main goal" or "start a 50 minute focus session".',
  'Click Focused today to see your week of focus.',
  'Hover the clock for clock styles: classic, percent of the day or analog.',
  'Press T for a full-screen view of today.',
  'Chrome adds a bar under this page. Right-click it and choose to hide the footer for the whole screen.',
];
let tipIndex = Math.floor(Math.random() * TIPS.length);
function tipCard() {
  const text = h('span', {}, TIPS[tipIndex]);
  return card('Tip', h('div', { class: 'row' }, text, h('button', { class: 'btn', onclick: () => { tipIndex = (tipIndex + 1) % TIPS.length; text.textContent = TIPS[tipIndex]; } }, 'Next tip')));
}

// ---------- Agents: your day, the routine, the prompt ----------
const MAX_WISHES = 2000;
let live = {};   // the Agents cards on screen, updated in place as the bridge's state changes
let draft = null;   // unsaved words in Your day, kept while the card is redrawn (the bridge going and coming back)

function dayCard() {
  const saved = () => data.wishes?.text || '';
  let known = saved();   // the text before any edit here, so an update from elsewhere never overwrites a draft
  let justSaved = 0;
  const input = h('textarea', { class: 'field wishes', rows: 4, maxlength: MAX_WISHES, 'aria-label': 'Your day', placeholder: 'A morning update when I start, my work board during the day, and a wrap-up at 6.' });
  input.value = draft ?? known;
  const note = h('span', { class: 'day-note' });
  const save = h('button', { class: 'btn primary' }, 'Save');
  const refresh = () => {
    const left = MAX_WISHES - input.value.length;
    save.disabled = input.value.trim() === saved();
    note.classList.toggle('warn', left <= 200);
    note.textContent = left <= 200 ? `${left} characters left`
      : Date.now() - justSaved < 5000 ? 'Saved. Your agent reads it at its next check-in.'
        : !save.disabled ? 'Your agent turns this into its routine.'
          : data.wishes?.updatedAt ? `Updated ${sinceWords(data.wishes.updatedAt, { clock24: settings.clock24 })}` : 'In your own words. Your agent turns this into its routine.';
  };
  const commit = () => {
    if (save.disabled) return;
    known = input.value.trim();
    draft = null;
    justSaved = Date.now();
    mutate((d) => { d.wishes = { text: known, updatedAt: Date.now() }; }, { type: 'wishes.set', text: known });
    setTimeout(refresh, 5100);
  };
  save.addEventListener('click', commit);
  input.addEventListener('input', () => { draft = input.value.trim() === saved() ? null : input.value; refresh(); });
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) commit(); });
  const el = card('Your day', h('p', { class: 'muted' }, 'What should your screen do for you through the day?'), input, h('div', { class: 'day-foot' }, note, save));
  el.sync = () => {
    if (input.value.trim() === known && saved() !== known) input.value = known = saved();
    refresh();
  };
  refresh();
  return el;
}

function routineCard() {
  const top = h('div', { class: 'rt-head' });
  const late = h('div', { class: 'rt-late', role: 'status' });
  const list = routineList();
  const empty = h('div', { class: 'rt-empty' }, iconEl('calendar'), h('div', {},
    h('div', { class: 'row-title' }, 'No routine yet'),
    h('div', { class: 'row-desc' }, 'Copy the prompt below and give it to your agent. It writes a routine from your day, and it shows up here.')));
  const el = card("Your agent's routine", top, late, list, empty);
  el.update = () => {
    const r = data.routine;
    const since = (ms) => sinceWords(ms, { clock24: settings.clock24 });
    const who = r.owner || 'Your agent';
    top.hidden = !r.owner;
    top.replaceChildren(h('span', { class: 'rt-owner' }, h('span', { class: 'rt-badge', 'aria-hidden': 'true' }, who[0].toUpperCase()), h('span', {}, h('b', {}, who), ' keeps your routine')),
      r.staleSince ? '' : h('span', { class: 'rt-seen' }, r.lastCheckIn ? `Last check-in ${since(r.lastCheckIn)}` : 'No check-in yet'));
    late.hidden = !r.staleSince;
    late.textContent = r.lastCheckIn ? `${who} hasn't checked in since ${since(r.lastCheckIn)}. Make sure its recurring task is still on.`
      : `${who} hasn't checked in yet, and something has been due since ${since(r.staleSince)}.`;
    list.update(r.items);
    empty.hidden = r.items.length > 0;
  };
  el.update();
  return el;
}

// The routine's items in plain words, updated in place: a paused row quiets down, a deleted one slides away.
// Without `manage` the rows only read (for onboarding).
export function routineList(items = data.routine.items, { manage = true } = {}) {
  const el = h('div', { class: 'rt-list' });
  const rows = new Map();
  const make = (id) => {
    const when = h('span', {});
    const what = h('div', { class: 'rt-what' });
    const sw = manage ? h('input', { type: 'checkbox', class: 'switch' }) : null;
    sw?.addEventListener('change', () => mutate((d) => {
      const it = d.routine.items.find((x) => x.id === id);
      if (it) it.enabled = sw.checked;
    }, { type: 'routine.pause', id, enabled: sw.checked }));
    const del = manage ? h('button', {
      class: 'icon-btn', title: 'Delete',
      onclick: () => {
        mutate((d) => { d.routine.items = d.routine.items.filter((x) => x.id !== id); }, { type: 'routine.delete', id });
        toast("Deleted. Your agent won't add it back unless your day changes.");
      },
    }, iconEl('trash')) : null;
    const row = h('div', { class: 'rt-item', 'data-id': id }, h('div', { class: 'rt-text' }, h('div', { class: 'rt-when' }, when, h('span', { class: 'rt-tag' }, 'Paused')), what), manage ? h('div', { class: 'rt-acts' }, sw, del) : '');
    row.fill = (it) => {
      when.textContent = cronWords(it.when, { clock24: settings.clock24 });
      what.textContent = it.what;   // agent text: always text
      row.classList.toggle('paused', !it.enabled);
      if (sw) { sw.checked = it.enabled; sw.setAttribute('aria-label', `${it.enabled ? 'On' : 'Paused'}: ${it.what}`); }
      del?.setAttribute('aria-label', `Delete: ${it.what}`);
    };
    return row;
  };
  const leave = (row) => {
    row.style.height = `${row.offsetHeight}px`;
    void row.offsetHeight;
    row.classList.add('leaving');
    setTimeout(() => row.remove(), 480);
  };
  el.update = (next = []) => {
    for (const [id, row] of rows) if (!next.some((it) => it.id === id)) { rows.delete(id); leave(row); }
    let prev = null;
    for (const it of next) {
      let row = rows.get(it.id);
      if (!row) { row = make(it.id); rows.set(it.id, row); if (el.isConnected) row.classList.add('arrive'); }
      row.fill(it);
      let at = prev ? prev.nextSibling : el.firstChild;
      while (at?.classList.contains('leaving')) at = at.nextSibling;   // a row on its way out keeps its place
      if (row !== at) el.insertBefore(row, at);
      prev = row;
    }
  };
  el.update(items);
  return el;
}

// Copy the prompt that hands the screen to an agent. The commands form holds the agent key, so it is never shown.
const LOCAL = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/;   // the bridge accepts these, but a cloud agent can't reach them
const FORMS = [
  ['tools', 'ChatGPT, Claude or a connector', 'An app on this computer with the Golden Hour tools. Paste it into a new chat.'],
  ['commands', 'A Dot or another cloud agent', 'An agent on a computer of its own, using ready-made commands. Send it as a message.'],
];
function promptCard() {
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

function hourInput(path) {
  const input = h('input', { type: 'number', class: 'field num', min: 0, max: 24, step: 0.5, value: get(path) });
  input.addEventListener('change', () => set(path, Math.min(24, Math.max(0, Number(input.value) || 0))));
  return input;
}

// Place chips for the chosen state, with how many photos each holds there.
function places() {
  const pool = allPhotos().filter(inRegion);
  const shown = CATEGORIES.filter(([id]) => id === 'mine' || pool.some((p) => p.category === id));
  return card('Places', h('div', { class: 'chips' }, ...shown.map(([id, label]) => {
    const on = !settings.photos.off.includes(id);
    return h('button', {
      class: `chip ${on ? 'on' : ''}`,
      onclick: () => {
        const off = settings.photos.off;
        if (on && shown.filter(([x]) => !off.includes(x)).length === 1) return toast('Keep at least one place');
        settings.photos.off = on ? [...off, id] : off.filter((x) => x !== id);
        saveSettings();
        render();
      },
    }, label, h('span', { class: 'n' }, pool.filter((p) => p.category === id).length));
  })));
}

function gallery() {
  const favs = settings.photos.favorites;
  const byId = new Map(allPhotos().map((p) => [p.id, p]));
  const sets = {
    all: allPhotos().filter((p) => !p.mine && inRegion(p)),
    history: photoHistory().map((id) => byId.get(id)).filter(Boolean),
    favorites: favs.map((id) => byId.get(id)).filter(Boolean),
    mine: userPhotos(),
  };
  const items = sets[tabState.photos];
  const upload = h('input', { type: 'file', accept: 'image/*', multiple: true, hidden: true });
  upload.addEventListener('change', async () => {
    if (!upload.files.length) return;
    toast('Adding your photos\u2026');
    await addUserPhotos([...upload.files]);
    if (settings.photos.off.includes('mine')) { settings.photos.off = settings.photos.off.filter((x) => x !== 'mine'); saveSettings(); }
    tabState.photos = 'mine';
    toast('Photos added to the rotation');
    render();
  });
  return card('Gallery',
    h('div', { class: 'head-row' }, tabs('photos', [['all', 'All'], ['history', 'History'], ['favorites', 'Favorites'], ['mine', 'My photos']], render),
      h('button', { class: 'btn primary', onclick: () => upload.click() }, iconEl('plus'), 'Add photo'), upload),
    items.length ? h('div', { class: 'thumbs' }, ...items.map((p) => h('div', { class: 'thumb-wrap' },
      h('button', { class: 'thumb', style: { backgroundImage: `url("${p.preview}")` }, title: `Show ${p.title}`, onclick: () => showPhoto(p.id) }),
      h('div', { class: 'thumb-title' }, p.title),
      p.mine ? h('button', { class: 'icon-btn thumb-x', title: 'Remove', onclick: async () => { await removeUserPhoto(p.id); render(); } }, iconEl('trash')) : '')))
      : h('p', { class: 'muted' }, { history: 'Photos you see will show up here.', favorites: 'Tap the heart next to a photo\u2019s location to save it here.', mine: 'Add your own photos and they join the rotation.', all: '' }[tabState.photos]));
}

function quotesCard() {
  const fav = settings.quotes.favorites;
  const authorOf = (text) => QUOTES.find(([t]) => t === text)?.[1] || settings.quotes.custom.find((q) => q.text === text)?.author || '';
  const row = (q) => h('div', { class: 'row' }, h('div', {}, h('div', { class: 'row-title' }, `\u201C${q.text}\u201D`), h('div', { class: 'row-desc' }, q.author)),
    h('button', {
      class: `icon-btn ${fav.includes(q.text) ? 'pinned' : ''}`, title: 'Favorite',
      onclick: () => { const i = fav.indexOf(q.text); if (i >= 0) fav.splice(i, 1); else fav.push(q.text); saveSettings(); render(); },
    }, iconEl('heart')));
  const views = {
    mine: () => [customQuotes()],
    favorites: () => (fav.length ? fav.map((t) => row({ text: t, author: authorOf(t) })) : [h('p', { class: 'muted' }, 'Heart a quote on the dashboard to keep it here.')]),
    history: () => quoteHistory().map(row),
  };
  return card('Quotes', tabs('quotes', [['mine', 'My quotes'], ['favorites', 'Favorites'], ['history', 'History']], render), ...views[tabState.quotes]());
}

function mantrasCard() {
  const m = settings.mantras;
  const row = (text, removable) => h('div', { class: 'row' }, h('span', { class: 'row-title' }, text), h('span', {},
    h('button', { class: `icon-btn ${m.favorites.includes(text) ? 'pinned' : ''}`, title: 'Favorite', onclick: () => { toggleMantraFav(text); render(); } }, iconEl('heart')),
    removable ? h('button', { class: 'icon-btn', title: 'Remove', onclick: () => { m.custom = m.custom.filter((c) => c.text !== text); saveSettings(); render(); } }, iconEl('trash')) : ''));
  const input = h('input', { class: 'field', placeholder: 'Add a mantra, e.g. "Slow is smooth."' });
  input.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' || !input.value.trim()) return;
    m.custom.push({ text: input.value.trim() });
    saveSettings();
    render();
  });
  const views = {
    mine: () => [...m.custom.map((c) => row(c.text, true)), input, h('div', { class: 'row-desc' }, `Built in: ${MANTRA_LIST.length} mantras`)],
    favorites: () => (m.favorites.length ? m.favorites.map((t) => row(t)) : [h('p', { class: 'muted' }, 'Heart a mantra to keep it here.')]),
    history: () => (mantraHistory().length ? mantraHistory().map((t) => row(t)) : [h('p', { class: 'muted' }, 'Mantras you see will show up here.')]),
  };
  return card('Your mantras', tabs('mantras', [['mine', 'My mantras'], ['favorites', 'Favorites'], ['history', 'History']], render), ...views[tabState.mantras]());
}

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

// One dot per color; picking one repaints every view.
function calendarColors(s) {
  return h('div', { class: 'cal-colors', role: 'group', 'aria-label': `Color of ${s.name}` }, ...COLORS.map((c, i) => h('button', {
    class: s.color === c ? 'on' : '', style: { '--cal': c }, 'aria-label': `Color ${i + 1}`, 'aria-pressed': String(s.color === c),
    onclick: () => { s.color = c; saveSettings(); emit('events'); render(); },
  })));
}
// Sizes that each show something else. A size dragged by hand lights the one it amounts to.
function agendaSize() {
  const { w, h: tall } = settings.agenda;
  const now = agendaView(w || 320, tall || (w >= 500 ? 520 : null));
  return h('div', { class: 'row' }, h('div', {}, h('div', { class: 'row-title' }, 'Shows'), h('div', { class: 'row-desc cal-hint' }, "Or drag the panel's corner: more room shows more")),
    h('div', { class: 'seg cal-shows' }, ...AGENDA_SIZES.map(([id, label, size]) => h('button', {
      class: id === now ? 'on' : '', onclick: () => { Object.assign(settings.agenda, size); saveSettings(); render(); },
    }, label))));
}

function calendarForm() {
  const n = h('input', { class: 'field', placeholder: 'Name', 'aria-label': 'Calendar name' });
  const u = h('input', { class: 'field', placeholder: 'https://calendar.google.com/calendar/ical/…/basic.ics', 'aria-label': 'Secret iCal address' });
  return h('div', { class: 'stack' }, n, u, h('button', {
    class: 'btn primary',
    onclick: () => {
      if (!u.value.trim()) return;
      addCalendar(n.value, u.value);
      render();
    },
  }, 'Add calendar'));
}

let bridgeStatus = 'Not checked';
function statusText() { return bridgeStatus; }
export function setBridgeStatus(s) {
  const was = bridgeStatus;
  bridgeStatus = s;
  const el = document.getElementById('bridge-status');
  if (el) el.textContent = s;
  if (section === 'agents' && !panel.hidden && (was === 'Connected') !== (s === 'Connected')) render();   // the bridge came or went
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
    if (json.settings?.transit) migrateTransit(json.settings.transit);
    if (json.settings) saveSettings(json.settings);
    if (json.data) { replaceData({ ...json.data, updatedAt: Date.now() }); emit('local-import'); }
    toast('Backup imported');
    render();
  } catch {
    toast('That file is not a Golden Hour backup');
  }
}

function render() {
  nav.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.s === section));
  const scroll = body.scrollTop;
  const els = SECTIONS[section]();
  live = { day: els.find((el) => el.sync), routine: els.find((el) => el.update) };
  body.replaceChildren(...els);
  body.scrollTop = scroll;
}

export function openSettings(which) {
  if (which) section = which;
  if (panel.hidden) render();
  toggleOpen(panel);
}

export function initSettings() {
  panel = document.getElementById('settings');
  nav = h('nav', {}, ...NAV.map(([id, label]) => h('button', { 'data-s': id, onclick: () => { section = id; body.scrollTop = 0; render(); } }, label)));
  body = h('div', { class: 'settings-body' });
  panel.append(nav, body, h('button', { class: 'icon-btn settings-close', title: 'Close', onclick: () => setOpen(panel, false) }, iconEl('close')));
  panel.classList.add('pop');
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !panel.hidden) setOpen(panel, false); });
  on('events', () => { if (section === 'calendar' && !panel.hidden && !body.contains(document.activeElement)) render(); });   // a calendar loaded or failed
  on('data', () => { if (live.routine?.isConnected) { live.routine.update(); live.day?.sync(); } });
  document.addEventListener('pointerdown', (e) => {
    if (!panel.hidden && !panel.contains(e.target) && !e.target.closest('.settings-btn')) setOpen(panel, false);
  });
}
