// Entry point: wires every widget together.
import { settings, on } from './store.js';
import { initBackground, mountPhotoInfo, next as nextPhoto } from './background.js';
import { initClock, askName } from './clock.js';
import { initGoal } from './goal.js';
import { initQuote } from './quote.js';
import { initTasks, openTasks } from './tasks.js';
import { initLinks, initSearch } from './links.js';

function applyVisibility() {
  document.querySelectorAll('[data-widget]').forEach((el) => {
    const key = el.dataset.widget;
    if (key in settings.show) el.classList.toggle('off', !settings.show[key]);
  });
}

function shortcuts() {
  document.addEventListener('keydown', (e) => {
    const typing = e.target.closest('input, textarea, [contenteditable="true"]');
    if (typing || e.metaKey || e.ctrlKey || e.altKey) return;
    const k = e.key.toLowerCase();
    if (k === 'n') nextPhoto();
    if (k === 'k') openTasks();
    if (k === '/') { e.preventDefault(); document.querySelector('#search input')?.focus(); }
  });
}

async function start() {
  initBackground();
  const dock = document.getElementById('dock');
  mountPhotoInfo(document.getElementById('bottom-left'), () => {});
  initLinks();
  initSearch();
  initClock();
  initGoal();
  initQuote();
  initTasks(dock);
  applyVisibility();
  on('settings', applyVisibility);
  shortcuts();
  if (!settings.name) await askName();
}

start();
