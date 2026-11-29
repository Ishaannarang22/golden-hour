// Daily quote (bottom center). In focus mode it switches to a focus mantra.
import { QUOTES } from './quotes.js';
import { settings, saveSettings, on, today } from './store.js';
import { h, iconEl, toast } from './ui.js';

// Original short affirmations shown while focusing.
const MANTRAS = [
  'One thing at a time, done well.',
  'Breathe in. Begin again.',
  'This hour is for the work that matters.',
  'Steady attention is a quiet superpower.',
  'Let the rest wait. This has your full focus.',
  'Small, calm steps add up to big things.',
  'Come back to the task, gently, every time.',
  'Depth over speed.',
];

let root;
let offset = 0;
let mode = 'quote';

function all() {
  return [...QUOTES, ...settings.quotes.custom.map((q) => [q.text, q.author || ''])];
}

function dayIndex(len) {
  const d = new Date(today());
  return (Math.floor(d.getTime() / 86_400_000) + offset) % len;
}

function render() {
  if (mode === 'mantra') {
    const m = MANTRAS[dayIndex(MANTRAS.length)];
    root.className = 'bottom-center quote mantra';
    root.replaceChildren(h('span', { class: 'q-text' }, m));
    return;
  }
  const list = all();
  const [text, author] = list[dayIndex(list.length)];
  const fav = settings.quotes.favorites.includes(text);
  root.className = 'bottom-center quote';
  root.replaceChildren(
    h('span', { class: 'q-text' }, `“${text}”`),
    h('span', { class: 'q-author' }, author),
    h('span', { class: 'q-actions' },
      h('button', {
        class: `icon-btn ${fav ? 'on' : ''}`, title: fav ? 'Unfavorite' : 'Favorite',
        onclick: () => {
          const f = settings.quotes.favorites;
          const i = f.indexOf(text);
          if (i >= 0) f.splice(i, 1); else f.push(text);
          saveSettings();
          render();
        },
      }, iconEl('heart')),
      h('button', { class: 'icon-btn', title: 'Next quote', onclick: () => { offset++; render(); } }, iconEl('skip')),
      h('button', {
        class: 'icon-btn', title: 'Copy',
        onclick: () => navigator.clipboard?.writeText(`“${text}” ${author ? `— ${author}` : ''}`).then(() => toast('Quote copied')),
      }, iconEl('copy')),
    ),
  );
}

export function setQuoteMode(m) {
  if (m === mode) return;
  mode = m;
  root.style.opacity = '0';
  setTimeout(() => { render(); root.style.opacity = ''; }, 350);
}

export function initQuote() {
  root = document.getElementById('quote');
  render();
  on('settings', render);
}
