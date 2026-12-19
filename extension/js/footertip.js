// Chrome adds its own footer under a new tab page that an extension provides, and no API can hide or detect it.
// So once, in the extension only, a small note shows how to hide it. "Got it" (or a third showing) ends it for good.
import { settings, saveSettings } from './store.js';
import { h } from './ui.js';

const MAX_SHOWS = 3;

export function initFooterTip({ delay = 2500, inExtension = location.protocol === 'chrome-extension:' } = {}) {
  const tip = settings.tips?.footer || { done: false, shown: 0 };
  if (tip.done || !inExtension || document.querySelector('.footer-tip')) return;
  const shown = tip.shown + 1;
  saveSettings({ tips: { ...settings.tips, footer: { done: shown >= MAX_SHOWS, shown } } });
  setTimeout(() => {
    const close = () => {
      saveSettings({ tips: { ...settings.tips, footer: { done: true, shown } } });
      el.classList.add('leaving');
      setTimeout(() => el.remove(), 400);
    };
    const el = h('div', { class: 'footer-tip', role: 'status' },
      h('div', { class: 'ft-text' },
        h('b', {}, 'Give Golden Hour the whole screen'),
        h('span', {}, 'Chrome adds a bar below this page. Right-click it and choose to hide the footer.')),
      h('button', { class: 'ft-ok', onclick: close }, 'Got it'));
    document.body.append(el);
  }, delay);
}
