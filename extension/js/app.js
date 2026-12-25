// Entry point: wires every widget together.
import { settings, saveSettings, on, restoreFromBackup } from './store.js';
import { initBackground, mountPhotoInfo, next as nextPhoto } from './background.js';
import { initClock } from './clock.js';
import { initGoal } from './goal.js';
import { initQuote } from './quote.js';
import { initTasks, openTasks } from './tasks.js';
import { initLinks, initSearch } from './links.js';
import { initFocus } from './focus.js';
import { initSoundsUI } from './soundsui.js';
import { initWeather } from './weather.js';
import { initCalendar } from './calendar.js';
import { initSettings, openSettings } from './settings.js';
import { initBoard, toggleBoard } from './board.js';
import { initSync } from './sync.js';
import { initUsage } from './usage.js';
import { completeRedirect } from './spotify.js';
import { initWidgets } from './widgets.js';
import { initBelow } from './below.js';
import { initAppearance } from './appearance.js';
import { initBalance } from './balance.js';
import { initNotes } from './notes.js';
import { initBookmarks } from './bookmarks.js';
import { initCards } from './cards.js';
import { initViews } from './views.js';
import { initTransit } from './transit.js';
import { initAgenda } from './agenda.js';
import { needsOnboarding, runOnboarding } from './onboarding.js';
import { initFooterTip } from './footertip.js';
import { toast } from './ui.js';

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
    if (k === ',') openSettings();
    if (k === '/') {
      e.preventDefault();
      if (settings.show.search) document.querySelector('#search input')?.focus();
      else { saveSettings({ below: { ...settings.below, mode: 'search' } }); setTimeout(() => document.querySelector('.big-search')?.focus(), 50); }
    }
  });
}

async function start() {
  if (await restoreFromBackup()) { location.reload(); return; }
  // Returning from Spotify sign-in on the bridge page.
  completeRedirect().then((ok) => ok && toast('Spotify connected')).catch((e) => toast(e.message));
  await initBackground();
  initAppearance();
  initBalance();
  initBookmarks();
  const topLeft = document.querySelector('.top-left');
  const topRight = document.querySelector('.top-right');
  initSettings();
  mountPhotoInfo(document.getElementById('bottom-left'), () => openSettings());
  initClock();
  initGoal();
  initQuote();
  initLinks();
  initFocus({ topLeft, topRight });
  initNotes(topLeft);
  initSoundsUI(topLeft);
  initSearch();
  initTasks(document.getElementById('dock'), { onExpand: () => toggleBoard(true) });
  initWeather();
  initCalendar();
  initWidgets(topRight);
  initTransit();
  initAgenda();
  initBelow();
  initCards();
  initViews();
  initBoard();
  initUsage();
  const synced = initSync();
  applyVisibility();
  on('settings', applyVisibility);
  shortcuts();
  if (needsOnboarding(settings)) { await synced; await runOnboarding({ from: 'start' }); }   // setup needs to know who is signed in
  initFooterTip();
}

start();
