// Links popover (top left), the optional search box, and searching the web from anywhere on the page.
import { settings, saveSettings } from './store.js';
import { h, iconEl, setOpen, dismissible, toggleOpen } from './ui.js';

// Without one picked here, Chrome searches with the engine the person already uses.
const ENGINES = {
  google: 'https://www.google.com/search?q=',
  duckduckgo: 'https://duckduckgo.com/?q=',
  bing: 'https://www.bing.com/search?q=',
  chatgpt: 'https://chatgpt.com/?q=',
};

export function searchWeb(words) {
  const q = words.trim();
  const engine = ENGINES[settings.search.engine];
  if (!q) return;
  if (engine) location.href = engine + encodeURIComponent(q);
  else chrome.search.query({ text: q });
}

function favicon(url) {
  try {
    return `https://www.google.com/s2/favicons?sz=64&domain=${new URL(url).hostname}`;
  } catch {
    return '';
  }
}

// The icon of a site, or its first letter where there is none: offline, or without Chrome's permission for icons.
export function siteIcon(url, from = favicon) {
  const img = h('img', { src: from(url), alt: '' });
  img.addEventListener('error', () => {
    const name = URL.canParse(url) ? new URL(url).hostname.replace(/^www\./, '') : '';
    img.replaceWith(h('i', { class: 'site-letter', 'aria-hidden': 'true' }, name[0] || '?'));
  });
  return img;
}

export function initLinks() {
  const root = document.getElementById('links');
  const list = h('div', { class: 'links-list' });
  const title = h('input', { class: 'field', placeholder: 'Name' });
  const url = h('input', { class: 'field', placeholder: 'https://' });
  const pop = h('div', { class: 'pop links-pop', hidden: true },
    h('h3', {}, iconEl('links'), 'Links'),
    list,
    h('form', {
      class: 'link-add',
      onsubmit: (e) => {
        e.preventDefault();
        let u = url.value.trim();
        if (!u) return;
        if (!/^https?:\/\//.test(u)) u = `https://${u}`;
        settings.links.push({ title: title.value.trim() || new URL(u).hostname, url: u });
        saveSettings();
        title.value = url.value = '';
        render();
      },
    }, title, url, h('button', { class: 'icon-btn', title: 'Add link', type: 'submit' }, iconEl('plus'))),
  );
  const render = () => list.replaceChildren(...settings.links.map((l, i) =>
    h('a', { class: 'link-row', href: l.url, target: settings.linksOpts.newTab ? '_blank' : '_self' },
      siteIcon(l.url), l.title,
      h('button', {
        class: 'icon-btn x', title: 'Remove',
        onclick: (e) => { e.preventDefault(); settings.links.splice(i, 1); saveSettings(); render(); },
      }, iconEl('close')))));
  render();
  const btn = h('button', { class: 'tile', onclick: () => toggleOpen(pop) }, iconEl('links'), 'Links');
  root.classList.add('anchor');
  root.append(btn, pop);
  dismissible(pop, () => { if (!settings.linksOpts.stayOpen) setOpen(pop, false); }, [btn]);
  if (settings.linksOpts.stayOpen) setOpen(pop, true);
}

export function initSearch() {
  const form = document.getElementById('search');
  const input = h('input', { placeholder: 'Search', 'aria-label': 'Search the web' });
  form.append(iconEl('search'), input);
  form.parentElement.append(form); // keep it last so it never leaves a gap when hidden
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    searchWeb(input.value);
  });
}
