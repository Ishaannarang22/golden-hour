// Bookmarks bar along the top of the dashboard (chrome.bookmarks and chrome.topSites).
import { settings, on } from './store.js';
import { h, iconEl, setOpen, dismissible, toggleOpen } from './ui.js';
import { siteIcon } from './links.js';

let bar;
let cleanups = [];
let listening = false;
// From Chrome's own icons, so no other service learns which sites someone visits.
export const ownIcon = (url) => `${chrome.runtime.getURL('/_favicon/')}?size=32&pageUrl=${encodeURIComponent(url)}`;
const target = () => (settings.linksOpts.newTab ? '_blank' : '_self');

function link(node) {
  return h('a', { class: 'bm', href: node.url, target: target(), title: node.title || node.url },
    siteIcon(node.url, ownIcon), settings.linksOpts.iconsOnly ? '' : h('span', {}, node.title || new URL(node.url).hostname));
}

function folder(title, children, icon = 'board') {
  const pop = h('div', { class: 'pop bm-pop', hidden: true }, ...children.map((c) => (c.url ? h('a', { class: 'link-row', href: c.url, target: target() },
    siteIcon(c.url, ownIcon), c.title || c.url) : '')));
  const btn = h('button', { class: 'bm', onclick: () => toggleOpen(pop) }, iconEl(icon), settings.linksOpts.iconsOnly ? '' : h('span', {}, title));
  const wrap = h('div', { class: 'anchor' }, btn, pop);
  cleanups.push(dismissible(pop, () => setOpen(pop, false), [btn]));
  return wrap;
}

async function render() {
  const o = settings.linksOpts;
  bar.hidden = !o.bookmarksBar || !chrome.bookmarks;
  document.body.classList.toggle('with-bookmarks', !bar.hidden);
  if (bar.hidden) return;
  cleanups.forEach((c) => c());
  cleanups = [];
  // The bookmarks permission may have just been granted: start listening for changes now.
  if (!listening) {
    listening = true;
    chrome.bookmarks.onChanged.addListener(render);
    chrome.bookmarks.onCreated.addListener(render);
    chrome.bookmarks.onRemoved.addListener(render);
  }
  const [root] = await chrome.bookmarks.getTree();
  const barNode = root.children.find((c) => c.id === '1') || root.children[0];
  const items = [];
  if (o.topSitesFolder && chrome.topSites) items.push(folder('Top sites', await chrome.topSites.get(), 'external'));
  for (const n of barNode.children || []) items.push(n.url ? link(n) : folder(n.title, n.children || []));
  if (o.bookmarksManager) items.push(h('a', { class: 'bm', href: 'chrome://bookmarks', title: 'Bookmarks manager' }, iconEl('board'), o.iconsOnly ? '' : h('span', {}, 'Bookmarks')));
  bar.replaceChildren(...items);
}

export function initBookmarks() {
  if (typeof chrome === 'undefined' || !chrome.runtime?.id) return;
  bar = h('nav', { class: 'bookmarks-bar', hidden: true });
  document.body.prepend(bar);
  render();
  on('settings', render);
}
