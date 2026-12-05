// Below the greeting: switch between your #1 goal, Top three, Search & Links, and Next events. Plus the Launchpad row.
import { settings, saveSettings, on } from './store.js';
import { h, iconEl } from './ui.js';
import { upcomingEvents } from './calendar.js';
import { openSettings } from './settings.js';
import { buildTop } from './top.js';

const MODES = [['goal', 'flag', 'Your #1 goal'], ['top', 'tasks', 'Top three'], ['search', 'search', 'Search & Links'], ['events', 'calendar', 'Next events']];
let goalEl;
let topEl;
let searchEl;
let eventsEl;
let switcher;
let launchpad;

const ENGINE = { google: 'https://www.google.com/search?q=', duckduckgo: 'https://duckduckgo.com/?q=', bing: 'https://www.bing.com/search?q=', chatgpt: 'https://chatgpt.com/?q=' };
const favicon = (url) => { try { return `https://www.google.com/s2/favicons?sz=64&domain=${new URL(url).hostname}`; } catch { return ''; } };

function buildSearch() {
  const input = h('input', { class: 'big-search', placeholder: 'Search the web', 'aria-label': 'Search' });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && input.value.trim()) location.href = (ENGINE[settings.search.engine] || ENGINE.google) + encodeURIComponent(input.value.trim());
  });
  const links = h('div', { class: 'quick-links' }, ...settings.links.slice(0, 8).map((l) =>
    h('a', { href: l.url, title: l.title, class: 'ql', target: settings.linksOpts.newTab ? '_blank' : '_self' }, h('img', { src: favicon(l.url), alt: '' }), h('span', {}, l.title))));
  searchEl.replaceChildren(input, links);
}

function buildEvents() {
  const now = Date.now();
  const next = upcomingEvents().filter((e) => !e.allDay && e.end > now).slice(0, 3);
  if (!settings.calendar.sources.length) {
    eventsEl.replaceChildren(
      h('button', { class: 'pill-btn', onclick: () => openSettings('calendar') }, iconEl('calendar'), 'Connect a calendar'),
      h('div', { class: 'below-hint' }, 'Connect your calendar to see your next events'));
    return;
  }
  if (!next.length) { eventsEl.replaceChildren(h('div', { class: 'below-hint big' }, 'No more events today')); return; }
  const t = (ms) => new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const rel = (ms) => { const m = Math.round((ms - now) / 60_000); return m <= 0 ? 'now' : m < 60 ? `in ${m} min` : `at ${t(ms)}`; };
  eventsEl.replaceChildren(
    h('div', { class: 'next-big' }, next[0].title, h('span', {}, ` ${rel(next[0].start)}`),
      next[0].link ? h('a', { class: 'chip', href: next[0].link, target: '_blank', rel: 'noopener' }, 'Join') : ''),
    ...next.slice(1).map((e) => h('div', { class: 'below-hint' }, `${t(e.start)}  ${e.title}`)));
}

function apply() {
  const mode = settings.below.mode;
  goalEl.hidden = mode !== 'goal';
  topEl.hidden = mode !== 'top';
  searchEl.hidden = mode !== 'search';
  eventsEl.hidden = mode !== 'events';
  if (mode === 'search') buildSearch();
  if (mode === 'events') buildEvents();
  switcher.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.mode === mode));
  buildLaunchpad();
}

async function buildLaunchpad() {
  launchpad.hidden = !settings.below.launchpad;
  if (launchpad.hidden) return;
  let sites = settings.links;
  if (settings.below.launchpadSource !== 'links' && typeof chrome !== 'undefined' && chrome.topSites) {
    try { sites = (await chrome.topSites.get()).slice(0, 8); } catch { /* fall back to Links */ }
  }
  launchpad.replaceChildren(...sites.slice(0, 8).map((s) =>
    h('a', { class: 'lp', href: s.url, title: s.title }, h('img', { src: favicon(s.url), alt: '' }), h('span', {}, s.title))));
}

export function initBelow() {
  goalEl = document.getElementById('focus');
  topEl = buildTop();
  searchEl = h('div', { class: 'below search-mode', hidden: true });
  eventsEl = h('div', { class: 'below events-mode', hidden: true });
  switcher = h('div', { class: 'below-switch' }, ...MODES.map(([mode, icon, label]) =>
    h('button', { class: 'icon-btn', 'data-mode': mode, title: label, onclick: () => { saveSettings({ below: { ...settings.below, mode } }); } }, iconEl(icon))));
  const wrap = h('div', { class: 'below-wrap', 'data-widget': 'goal' });
  goalEl.replaceWith(wrap);
  goalEl.removeAttribute('data-widget');
  wrap.append(switcher, goalEl, topEl, searchEl, eventsEl);
  launchpad = h('div', { class: 'launchpad', hidden: true });
  document.getElementById('clock-wrap').after(launchpad);
  apply();
  on('settings', apply);
  on('events', () => settings.below.mode === 'events' && buildEvents());
  setInterval(() => settings.below.mode === 'events' && buildEvents(), 60_000);
}
