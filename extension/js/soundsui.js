// Sounds pill (top left) and the Sounds panel: Soundscapes and Spotify tabs.
import { settings, saveSettings, on, emit } from './store.js';
import { h, iconEl, setOpen, toggleOpen, dismissible, toast } from './ui.js';
import { SCENES, play, stop, setVolume, playing, sceneLabel, togglePause, isPaused, restoreSounds } from './sounds.js';
import * as sp from './spotify.js';

let panel;
let tab = localStorage.getItem('gh.soundTab') || 'scenes';
let spotifyNow = null;          // { mode: 'remote' | 'embed', item, track, isPlaying }
let pollTimer;
let embedFrame;
let renderAll = () => {};
let lastNow = 'null';
let searchResults = [];
let lastQuery = '';

// ---------- Spotify playback ----------
export async function playSpotifyItem(item) {
  if (playing()) await stop(0.4);
  if (sp.isPremium()) {
    try {
      const device = await sp.playContext(item.uri);
      spotifyNow = { mode: 'remote', item, isPlaying: true, device: device.name };
      toast(`Playing ${item.name} on ${device.name}`);
      poll();
      renderAll();
      return;
    } catch (e) {
      if (e.reason !== 'NO_ACTIVE_DEVICE') toast(e.message);
    }
  }
  if (item.kind === 'collection') {
    window.open('https://open.spotify.com/collection/tracks', '_blank');
    return;
  }
  spotifyNow = { mode: 'embed', item, isPlaying: true };
  embedFrame.src = sp.embedUrl(item);
  embedFrame.parentElement.hidden = false;
  if (!sp.isPremium()) toast('Press play in the Spotify player. Full songs play when you’re signed in to Spotify in this browser.', { timeout: 6000 });
  renderAll();
}

export async function stopSpotify() {
  if (!spotifyNow) return;
  if (spotifyNow.mode === 'remote') await sp.pause().catch(() => {});
  else { embedFrame.src = 'about:blank'; embedFrame.parentElement.hidden = true; }
  spotifyNow = null;
  clearTimeout(pollTimer);
  renderAll();
}

// Find a playlist by name (yours first, then Spotify search) and play it. Used by assistants.
export async function playSpotifyQuery(query) {
  if (!sp.isLoggedIn()) return toast('Sign in to Spotify in Sounds to let your assistant play music.');
  const q = String(query || '').toLowerCase();
  const mine = await sp.playlists();
  const hit = (q.includes('liked') && { uri: sp.likedUri(), kind: 'collection', name: 'Liked Songs' })
    || mine.find((p) => p.name.toLowerCase() === q) || mine.find((p) => p.name.toLowerCase().includes(q))
    || (await sp.search(query))[0];
  if (!hit) return toast(`Couldn’t find "${query}" on Spotify`);
  return playSpotifyItem(hit);
}

async function poll() {
  clearTimeout(pollTimer);
  if (!spotifyNow || spotifyNow.mode !== 'remote') return;
  try {
    const s = await sp.state();
    if (s) {
      spotifyNow.isPlaying = s.is_playing;
      spotifyNow.track = s.item ? `${s.item.name} · ${s.item.artists?.map((a) => a.name).join(', ')}` : '';
    }
  } catch { /* transient */ }
  renderAll(false);
  pollTimer = setTimeout(poll, 12_000);
}

// ---------- Spotify tab ----------
function setupView(rerender) {
  const id = h('input', { class: 'field', placeholder: 'Client ID', value: settings.spotify.clientId });
  const uri = sp.redirectUri();
  return h('div', { class: 'sp-setup' },
    h('p', {}, 'Connect your Spotify account. One-time setup, about two minutes:'),
    h('ol', { class: 'steps' },
      h('li', {}, 'Open ', h('a', { href: 'https://developer.spotify.com/dashboard', target: '_blank', rel: 'noopener' }, 'developer.spotify.com/dashboard'), ' and click Create app. Tick Web API.'),
      h('li', {}, 'Add this Redirect URI:', h('div', { class: 'copy-row' }, h('code', {}, uri),
        h('button', { class: 'chip', onclick: () => navigator.clipboard.writeText(uri).then(() => toast('Copied')) }, 'Copy'))),
      h('li', {}, 'Save, then paste the Client ID here:')),
    h('form', {
      class: 'custom-sound',
      onsubmit: (e) => { e.preventDefault(); settings.spotify.clientId = id.value.trim(); saveSettings(); rerender(); },
    }, id, h('button', { class: 'btn primary', type: 'submit' }, 'Save')));
}

function tile(item) {
  const isFocus = settings.timer.focusSpotify?.uri === item.uri;
  const on = spotifyNow?.item?.uri === item.uri;
  return h('div', { class: `sp-tile ${on ? 'on' : ''}` },
    h('button', { class: 'sp-cover', style: item.image ? { backgroundImage: `url("${item.image}")` } : {}, onclick: () => playSpotifyItem(item), title: `Play ${item.name}` },
      item.kind === 'collection' ? iconEl('heart') : '', h('span', { class: 'sp-play' }, iconEl('play'))),
    h('div', { class: 'sp-name' }, item.name),
    h('div', { class: 'sp-sub' }, item.sub || ''),
    h('button', {
      class: `icon-btn sp-focus ${isFocus ? 'pinned' : ''}`, title: isFocus ? 'Focus playlist' : 'Play this when focus starts',
      onclick: () => {
        settings.timer.focusSpotify = isFocus ? null : { uri: item.uri, id: item.id, kind: item.kind, name: item.name };
        if (!isFocus) settings.timer.focusSound = 'spotify';
        saveSettings();
        toast(isFocus ? 'Focus playlist cleared' : `${item.name} will play when you start focusing`);
        renderAll();
      },
    }, iconEl('focus')));
}

let library = null;
async function loadLibrary() {
  const [lists, rec] = await Promise.all([sp.playlists(), sp.recent().catch(() => [])]);
  library = { lists, rec };
}

function spotifyView(box) {
  const rerender = () => spotifyView(box);
  if (!settings.spotify.clientId) return box.replaceChildren(setupView(rerender));
  if (!sp.isLoggedIn()) {
    return box.replaceChildren(h('div', { class: 'sp-login' },
      h('p', { class: 'muted' }, 'Play your playlists while you focus.'),
      h('button', {
        class: 'btn sp-btn',
        onclick: () => sp.login().then(rerender).catch((e) => toast(e.message)),
      }, 'Log in with Spotify'),
      h('button', { class: 'chip', onclick: () => { settings.spotify.clientId = ''; saveSettings(); rerender(); } }, 'Change Client ID')));
  }
  const prof = sp.me();
  if (!prof) { sp.loadProfile().then(rerender).catch((e) => toast(e.message)); return box.replaceChildren(h('p', { class: 'muted' }, 'Loading Spotify…')); }
  if (!library) { loadLibrary().then(rerender).catch((e) => toast(e.message)); return box.replaceChildren(h('p', { class: 'muted' }, 'Loading your library…')); }

  const q = h('input', { class: 'field', placeholder: 'Search Spotify playlists and albums', value: lastQuery });
  const results = h('div', { class: 'sp-grid' }, ...searchResults.map(tile));
  q.addEventListener('keydown', async (e) => {
    if (e.key !== 'Enter') return;
    lastQuery = q.value.trim();
    searchResults = lastQuery ? await sp.search(lastQuery) : [];
    results.replaceChildren(...searchResults.map(tile));
  });
  const liked = { uri: sp.likedUri(), kind: 'collection', name: 'Liked Songs', sub: 'Your library' };
  box.replaceChildren(
    h('div', { class: 'sp-head' },
      h('span', {}, `Signed in as ${prof.display_name || prof.id}`, h('span', { class: 'badge-soft' }, sp.isPremium() ? 'Premium' : 'Free')),
      h('button', { class: 'chip', onclick: () => { sp.logout(); library = null; rerender(); } }, 'Log out')),
    q, results,
    library.rec.length ? h('div', { class: 'sp-section' }, 'Jump back in') : '',
    library.rec.length ? h('div', { class: 'sp-grid' }, ...library.rec.slice(0, 4).map(tile)) : '',
    h('div', { class: 'sp-section' }, 'Your playlists'),
    h('div', { class: 'sp-grid' }, tile(liked), ...library.lists.map(tile)),
  );
}

// ---------- panel + pill ----------
export function initSoundsUI(container) {
  const label = h('span', { class: 'sp-label' });
  const toggle = h('button', { class: 'icon-btn sp-toggle', title: 'Play or pause' });
  const skip = h('button', { class: 'icon-btn', title: 'Next track', onclick: () => sp.nextTrack().then(() => setTimeout(poll, 600)) }, iconEl('skip'));
  const vol = h('input', { type: 'range', min: '0', max: '1', step: '0.01', value: settings.sound.volume, class: 'sp-vol', 'aria-label': 'Volume' });
  vol.addEventListener('input', () => {
    if (spotifyNow?.mode === 'remote') sp.volume(Number(vol.value) * 100).catch(() => {});
    else setVolume(Number(vol.value));
  });

  const tabs = h('div', { class: 'list-switch sound-tabs' });
  const grid = h('div', { class: 'scene-grid' });
  const url = h('input', { class: 'field', placeholder: 'Paste an audio stream or file URL', value: settings.sound.customUrl || '' });
  const scenesBox = h('div', {}, grid, h('form', {
    class: 'custom-sound',
    onsubmit: (e) => {
      e.preventDefault();
      const u = url.value.trim();
      if (!u) return;
      settings.sound.customUrl = u;
      saveSettings();
      stopSpotify();
      play('custom', u);
    },
  }, url, h('button', { class: 'btn', type: 'submit' }, 'Play')));
  const spotifyBox = h('div', { class: 'sp-box' });
  embedFrame = h('iframe', { class: 'sp-embed', allow: 'autoplay; clipboard-write; encrypted-media; fullscreen; picture-in-picture', loading: 'lazy', title: 'Spotify player' });
  const embedWrap = h('div', { class: 'sp-embed-wrap', hidden: true }, embedFrame);

  panel = h('div', { class: 'pop sounds-pop', hidden: true }, h('h3', {}, iconEl('sound'), 'Sounds'), tabs, embedWrap, scenesBox, spotifyBox);

  const renderGrid = () => grid.replaceChildren(...SCENES.map((s) =>
    h('button', {
      class: `scene ${playing() === s.id ? 'on' : ''}`, style: { background: s.color },
      onclick: () => { stopSpotify(); playing() === s.id ? stop() : play(s.id); },
    }, h('span', { class: 'scene-name' }, s.label), playing() === s.id ? h('span', { class: 'scene-eq' }, h('i'), h('i'), h('i')) : '')));

  const opener = h('button', { class: 'tile', title: 'Sounds', onclick: () => toggleOpen(panel) }, iconEl('sound'), 'Sounds');
  const stopBtn = h('button', { class: 'icon-btn', title: 'Stop', onclick: () => (spotifyNow ? stopSpotify() : stop()) }, iconEl('close'));
  const pill = h('div', { class: 'sound-pill' }, iconEl('sound'), label, toggle, skip, vol, stopBtn);
  pill.addEventListener('click', (e) => { if (e.target === pill || e.target === label) toggleOpen(panel); });
  toggle.addEventListener('click', async () => {
    if (spotifyNow?.mode === 'remote') {
      await (spotifyNow.isPlaying ? sp.pause() : sp.resume()).catch((e) => toast(e.message));
      spotifyNow.isPlaying = !spotifyNow.isPlaying;
      renderAll();
    } else if (spotifyNow) stopSpotify();
    else if (playing()) togglePause();
    else play(settings.sound.last || 'rain');
  });

  renderAll = (full = true) => {
    const id = playing();
    const active = id || spotifyNow;
    opener.hidden = !!active;
    pill.hidden = !active;
    pill.classList.toggle('spotify', !!spotifyNow);
    label.textContent = spotifyNow ? (spotifyNow.track || spotifyNow.item.name) : id ? sceneLabel(id) : '';
    toggle.replaceChildren(iconEl((spotifyNow ? spotifyNow.isPlaying : !!id && !isPaused()) ? 'pause' : 'play'));
    skip.hidden = spotifyNow?.mode !== 'remote';
    tabs.replaceChildren(...[['scenes', 'Soundscapes'], ['spotify', 'Spotify']].map(([k, l]) =>
      h('button', { class: `chip ${tab === k ? 'on' : ''}`, onclick: () => { tab = k; localStorage.setItem('gh.soundTab', k); renderAll(); } }, l)));
    scenesBox.hidden = tab !== 'scenes';
    spotifyBox.hidden = tab !== 'spotify';
    renderGrid();
    if (tab === 'spotify' && (full || !spotifyBox.childElementCount)) spotifyView(spotifyBox);
    const now = spotifyNow && { name: spotifyNow.item.name, track: spotifyNow.track, playing: spotifyNow.isPlaying };
    if (JSON.stringify(now) !== lastNow) { lastNow = JSON.stringify(now); emit('spotify-now', now); }
  };

  const wrap = h('div', { class: 'anchor', 'data-widget': 'sounds' }, opener, pill, panel);
  container.append(wrap);
  dismissible(panel, () => setOpen(panel, false), [opener, pill]);
  on('sound', (e) => { if (e?.error) toast(e.error); renderAll(false); });
  on('spotify', () => { library = null; renderAll(); });
  renderAll();
  restoreSounds().catch(() => {});
  if (sp.isLoggedIn()) sp.loadProfile().catch(() => {});
}

export const spotifyPlaying = () => spotifyNow;
