// Background photo: daily/hourly/per-tab rotation, crossfade, credits, favorites and "peek" mode.
import { PHOTOS } from './photos.js';
import { userPhotos, loadUserPhotos } from './userphotos.js';

const HISTORY_KEY = 'gh.photoHistory';
export const allPhotos = () => [...PHOTOS, ...userPhotos()];
// Your own photos belong to every region.
export const inRegion = (ph) => ph.mine || settings.photos.region === 'both' || ph.state === settings.photos.region;
export const photoHistory = () => JSON.parse(localStorage.getItem(HISTORY_KEY) || '[]');
import { settings, saveSettings, on, emit } from './store.js';
import { h, iconEl, toast } from './ui.js';

const STATE_KEY = 'gh.photoState';
const PEEK_DELAY = 1400;
let layers;
let front = 0;
let current = null;
let history = [];

function hash(str) {
  let x = 2166136261;
  for (let i = 0; i < str.length; i++) x = Math.imul(x ^ str.charCodeAt(i), 16777619);
  return Math.abs(x);
}

function pool() {
  const p = settings.photos;
  let list = allPhotos().filter((ph) => inRegion(ph) && !p.off.includes(ph.category) && !p.hidden.includes(ph.id));
  if (p.favoritesOnly) list = list.filter((ph) => p.favorites.includes(ph.id));
  return list.length ? list : allPhotos().filter(inRegion);
}

function periodKey() {
  const d = new Date();
  const day = `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
  if (settings.photos.frequency === 'hourly') return `${day}-${d.getHours()}`;
  if (settings.photos.frequency === 'tab') return `tab-${Date.now()}-${Math.random()}`;
  return day;
}

function choose() {
  const list = pool();
  if (settings.photos.pinned) {
    const pinned = allPhotos().find((ph) => ph.id === settings.photos.pinned);
    if (pinned) return pinned;
  }
  const key = periodKey();
  const saved = JSON.parse(localStorage.getItem(STATE_KEY) || 'null');
  if (saved && saved.key === key) {
    const ph = list.find((x) => x.id === saved.id);
    if (ph) return ph;
  }
  const ph = list[hash(key) % list.length];
  localStorage.setItem(STATE_KEY, JSON.stringify({ key, id: ph.id }));
  return ph;
}

function load(url) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => resolve(url);
    img.onerror = reject;
    img.src = url;
  });
}

// A photo is committed (caption, history, saved choice) only after its image has loaded, so the
// caption never names a photo that isn't on screen. Offline, the current photo simply stays.
let showToken = 0;
let offlineNoted = false;

async function show(photo, { remember = true, attempt = 0 } = {}) {
  if (!photo) return;
  const token = ++showToken;
  const ok = await load(photo.preview).then(() => true, () => false);
  if (token !== showToken) return;          // a newer request won
  if (!ok) return failed(photo, remember, attempt);

  if (current && remember && current !== photo) history.push(current.id);
  current = photo;
  if (remember) localStorage.setItem(STATE_KEY, JSON.stringify({ key: periodKey(), id: photo.id }));
  localStorage.setItem(HISTORY_KEY, JSON.stringify([photo.id, ...photoHistory().filter((x) => x !== photo.id)].slice(0, 60)));
  renderInfo();
  const target = layers[1 - front];
  target.style.backgroundImage = `url("${photo.preview}")`;
  swap(target);
  emit('photo', photo);
  // Sharpen with the full-size image when it arrives; if it can't load, the preview stays.
  const full = sized(photo);
  load(full).then(() => { if (current === photo && token === showToken) target.style.backgroundImage = `url("${full}")`; }, () => {});
}

function failed(photo, remember, attempt) {
  // Offline, or several photos in a row failed: keep what's on screen and say so once.
  if (!navigator.onLine || attempt >= 2) {
    document.body.classList.remove('loading');
    if (!offlineNoted) {
      offlineNoted = true;
      toast(navigator.onLine ? 'Photos aren\u2019t loading right now. Keeping this one.' : 'You\u2019re offline. New photos will load when you\u2019re back online.');
    }
    return;
  }
  show(after(photo), { remember, attempt: attempt + 1 });
}

const after = (photo) => {
  const list = pool();
  const i = list.findIndex((p) => p.id === photo.id);
  return list[(i + 1 + list.length) % list.length];
};

// 1920px is plenty for most screens; 3840px only for large or high-density displays.
function sized(photo) {
  const need = Math.max(screen.width, screen.height) * (devicePixelRatio || 1);
  return need <= 2200 && photo.src.includes('/3840px-') ? photo.src.replace('/3840px-', '/1920px-') : photo.src;
}

function swap(target) {
  layers[front].classList.remove('show');
  target.classList.add('show');
  front = 1 - front;
  document.body.classList.remove('loading');
}

export function next() {
  if (!navigator.onLine) { failed(current, true, 0); return; }
  show(current ? after(current) : pool()[0]);
}
export function prev() {
  const id = history[history.length - 1];
  const ph = allPhotos().find((p) => p.id === id);
  if (!ph) return;
  // Only drop it from history once it's actually on screen.
  show(ph, { remember: false }).then(() => { if (current === ph) history.pop(); });
}

function toggleFavorite() {
  const favs = settings.photos.favorites;
  const i = favs.indexOf(current.id);
  if (i >= 0) favs.splice(i, 1); else favs.push(current.id);
  saveSettings();
  toast(i >= 0 ? 'Removed from favorites' : 'Added to favorites');
  renderInfo();
}
function togglePin() {
  settings.photos.pinned = settings.photos.pinned === current.id ? null : current.id;
  saveSettings();
  toast(settings.photos.pinned ? 'Photo pinned. It stays until you unpin it.' : 'Photo unpinned');
  renderInfo();
}

// ---------- bottom-left: settings button + photo info ----------
let infoEl;
export function mountPhotoInfo(container, openSettings) {
  const settingsBtn = h('button', { class: 'icon-btn settings-btn', title: 'Settings', 'aria-label': 'Settings', onclick: openSettings }, iconEl('settings'));
  infoEl = h('div', { class: 'photo-info' });
  container.append(settingsBtn, infoEl);
  renderInfo();
}

function renderInfo() {
  if (!infoEl || !current) return;
  const fav = settings.photos.favorites.includes(current.id);
  const pinned = settings.photos.pinned === current.id;
  const title = h('div', { class: 'photo-title', title: 'Hover to see just the photo' }, current.title);
  infoEl.replaceChildren(
    // Signed like a print: it rises in above the location only while you peek at the photo.
    h('a', { class: 'signature', href: 'https://ishaannarang.xyz', target: '_blank', rel: 'noopener', tabindex: '-1' }, h('i', {}, 'Golden Hour'), ' made by Ishaan Narang'),
    title,
    h('div', { class: 'peek-ring' }),
    h('div', { class: 'photo-meta' },
      h('span', { class: 'photo-credit' },
        current.mine ? 'Your photo' : h('a', { href: current.page, target: '_blank', rel: 'noopener' }, `Photo by ${current.author}`),
        current.license ? ` · ${current.license}` : ''),
      h('button', { class: `icon-btn ${fav ? 'on' : ''}`, title: fav ? 'Unfavorite' : 'Favorite', onclick: toggleFavorite }, iconEl('heart')),
      h('button', { class: `icon-btn ${pinned ? 'pinned' : ''}`, title: pinned ? 'Unpin photo' : 'Keep this photo', onclick: togglePin }, iconEl('pin')),
      h('button', { class: 'icon-btn', title: 'Previous photo', onclick: prev }, iconEl('prev')),
      h('button', { class: 'icon-btn', title: 'Next photo', onclick: next }, iconEl('next'))),
  );
  // Peek: hold the pointer on the location name and everything else fades away.
  let timer;
  title.addEventListener('mouseenter', () => { timer = setTimeout(() => document.body.classList.add('peek'), PEEK_DELAY); });
  title.addEventListener('mouseleave', () => { clearTimeout(timer); });
  infoEl.addEventListener('mouseleave', () => { clearTimeout(timer); document.body.classList.remove('peek'); });
}

export function showPhoto(id) {
  const ph = allPhotos().find((p) => p.id === id);
  if (ph) show(ph);
}

export async function initBackground() {
  // Your uploaded photos live in IndexedDB. Never let a slow or stuck database hold up the first paint.
  await Promise.race([loadUserPhotos(), new Promise((r) => setTimeout(r, 400))]);
  addEventListener('online', () => {
    offlineNoted = false;
    if (!current) show(choose(), { remember: false });
  });
  addEventListener('offline', () => { offlineNoted = false; });
  layers = [...document.querySelectorAll('.bg-layer')];
  document.body.classList.toggle('motion', settings.photos.motion);
  on('settings', () => {
    document.body.classList.toggle('motion', settings.photos.motion);
    // Switching state in Settings moves the background there right away.
    if (current && !inRegion(current) && current.id !== settings.photos.pinned) show(pool()[0]);
  });
  show(choose(), { remember: false });
  // Roll over to the next photo when the period changes while the tab stays open.
  setInterval(() => {
    if (settings.photos.pinned || settings.photos.frequency === 'tab') return;
    const saved = JSON.parse(localStorage.getItem(STATE_KEY) || 'null');
    if (!saved || saved.key !== periodKey()) show(choose(), { remember: false });
  }, 60_000);
}

export const currentPhoto = () => current;
