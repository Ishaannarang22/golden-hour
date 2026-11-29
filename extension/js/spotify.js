// Spotify: sign-in with PKCE (no client secret), Web API calls, token refresh.
// In the extension, sign-in uses chrome.identity; on the bridge page it uses a full-page redirect.
import { settings, emit } from './store.js';

const TOKEN_KEY = 'gh.spotify';
const VERIFIER_KEY = 'gh.spotifyVerifier';
const SCOPES = [
  'user-read-private', 'playlist-read-private', 'playlist-read-collaborative', 'user-library-read',
  'user-read-recently-played', 'user-read-playback-state', 'user-modify-playback-state', 'user-read-currently-playing',
].join(' ');
const inExtension = typeof chrome !== 'undefined' && !!chrome.identity?.launchWebAuthFlow;

let profile = null;

export function redirectUri() {
  if (inExtension) return chrome.identity.getRedirectURL('spotify');
  return `http://127.0.0.1:${location.port || 7788}/spotify`;
}

const tokens = () => JSON.parse(localStorage.getItem(TOKEN_KEY) || 'null');
const saveTokens = (t) => localStorage.setItem(TOKEN_KEY, JSON.stringify(t));
export const isLoggedIn = () => !!tokens()?.refresh;
export const me = () => profile;

function b64url(bytes) {
  return btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
async function pkce() {
  const verifier = b64url(crypto.getRandomValues(new Uint8Array(48)));
  const challenge = b64url(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
  return { verifier, challenge };
}

async function exchange(body) {
  const r = await fetch('https://accounts.spotify.com/api/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: settings.spotify.clientId, ...body }),
  });
  const j = await r.json();
  if (!r.ok) throw new Error(j.error_description || j.error || 'Spotify sign-in failed');
  const prev = tokens() || {};
  saveTokens({ access: j.access_token, refresh: j.refresh_token || prev.refresh, expiresAt: Date.now() + (j.expires_in - 60) * 1000 });
}

export async function login() {
  if (!settings.spotify.clientId) throw new Error('Add your Spotify Client ID first');
  // Spotify only accepts loopback IPs, not "localhost", so the bridge page signs in from 127.0.0.1.
  if (!inExtension && location.hostname === 'localhost') {
    location.href = location.href.replace('//localhost', '//127.0.0.1');
    return;
  }
  const { verifier, challenge } = await pkce();
  const state = b64url(crypto.getRandomValues(new Uint8Array(12)));
  const url = `https://accounts.spotify.com/authorize?${new URLSearchParams({
    client_id: settings.spotify.clientId, response_type: 'code', redirect_uri: redirectUri(),
    code_challenge_method: 'S256', code_challenge: challenge, scope: SCOPES, state,
  })}`;
  if (inExtension) {
    const back = await chrome.identity.launchWebAuthFlow({ url, interactive: true });
    const p = new URL(back).searchParams;
    if (p.get('state') !== state) throw new Error('Sign-in was interrupted');
    if (p.get('error')) throw new Error(p.get('error'));
    await exchange({ grant_type: 'authorization_code', code: p.get('code'), redirect_uri: redirectUri(), code_verifier: verifier });
    await loadProfile();
  } else {
    sessionStorage.setItem(VERIFIER_KEY, JSON.stringify({ verifier, state }));
    location.href = url;
  }
}

// Bridge page: finish the redirect flow when Spotify sends us back to /spotify.
export async function completeRedirect() {
  if (location.pathname !== '/spotify') return false;
  const p = new URLSearchParams(location.search);
  const saved = JSON.parse(sessionStorage.getItem(VERIFIER_KEY) || 'null');
  sessionStorage.removeItem(VERIFIER_KEY);
  history.replaceState(null, '', '/');
  if (!saved || p.get('state') !== saved.state || !p.get('code')) return false;
  await exchange({ grant_type: 'authorization_code', code: p.get('code'), redirect_uri: redirectUri(), code_verifier: saved.verifier });
  await loadProfile();
  return true;
}

export function logout() {
  localStorage.removeItem(TOKEN_KEY);
  profile = null;
  emit('spotify', { loggedIn: false });
}

async function accessToken() {
  const t = tokens();
  if (!t) throw new Error('Not signed in to Spotify');
  if (Date.now() < t.expiresAt) return t.access;
  await exchange({ grant_type: 'refresh_token', refresh_token: t.refresh });
  return tokens().access;
}

export async function api(path, { method = 'GET', body } = {}) {
  const r = await fetch(`https://api.spotify.com/v1${path}`, {
    method,
    headers: { Authorization: `Bearer ${await accessToken()}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (r.status === 204 || r.status === 202) return null;
  if (r.status === 401) { logout(); throw new Error('Spotify session expired. Sign in again.'); }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(j.error?.message || `Spotify error ${r.status}`), { status: r.status, reason: j.error?.reason });
  return j;
}

export async function loadProfile() {
  if (!isLoggedIn()) return null;
  profile = await api('/me');
  emit('spotify', { loggedIn: true, profile });
  return profile;
}
export const isPremium = () => profile?.product === 'premium';

// ---------- library ----------
export async function playlists() {
  const j = await api('/me/playlists?limit=50');
  return j.items.filter(Boolean).map((p) => ({ uri: p.uri, id: p.id, kind: 'playlist', name: p.name, image: p.images?.[0]?.url, sub: `${p.tracks?.total ?? ''} songs` }));
}
export async function recent() {
  const j = await api('/me/player/recently-played?limit=50');
  const seen = new Set();
  const out = [];
  for (const it of j.items) {
    const ctx = it.context;
    if (ctx && (ctx.type === 'playlist' || ctx.type === 'album') && !seen.has(ctx.uri)) {
      seen.add(ctx.uri);
      if (ctx.type === 'album') out.push({ uri: ctx.uri, id: ctx.uri.split(':').pop(), kind: 'album', name: it.track.album.name, image: it.track.album.images?.[0]?.url, sub: it.track.artists.map((a) => a.name).join(', ') });
      else out.push({ uri: ctx.uri, id: ctx.uri.split(':').pop(), kind: 'playlist', name: 'Playlist', image: it.track.album.images?.[0]?.url, sub: 'Recently played', needsName: true });
    }
  }
  // Fill in playlist names for recent contexts.
  await Promise.all(out.filter((o) => o.needsName).map(async (o) => {
    try { const p = await api(`/playlists/${o.id}?fields=name,images`); o.name = p.name; o.image = p.images?.[0]?.url || o.image; } catch { /* private or removed */ }
  }));
  return out.slice(0, 12);
}
export async function search(q) {
  const j = await api(`/search?${new URLSearchParams({ q, type: 'playlist,album', limit: '8' })}`);
  return [
    ...j.playlists.items.filter(Boolean).map((p) => ({ uri: p.uri, id: p.id, kind: 'playlist', name: p.name, image: p.images?.[0]?.url, sub: p.owner?.display_name || '' })),
    ...j.albums.items.filter(Boolean).map((a) => ({ uri: a.uri, id: a.id, kind: 'album', name: a.name, image: a.images?.[0]?.url, sub: a.artists.map((x) => x.name).join(', ') })),
  ];
}

// ---------- playback (Premium) ----------
export const state = () => api('/me/player');
export const devices = async () => (await api('/me/player/devices')).devices;

export async function playContext(uri) {
  const list = await devices();
  const device = list.find((d) => d.is_active) || list.find((d) => d.type === 'Computer') || list[0];
  if (!device) throw Object.assign(new Error('No Spotify device is open'), { reason: 'NO_ACTIVE_DEVICE' });
  await api(`/me/player/play?device_id=${device.id}`, { method: 'PUT', body: { context_uri: uri } });
  return device;
}
export const pause = () => api('/me/player/pause', { method: 'PUT' });
export const resume = () => api('/me/player/play', { method: 'PUT' });
export const nextTrack = () => api('/me/player/next', { method: 'POST' });
export const prevTrack = () => api('/me/player/previous', { method: 'POST' });
export const volume = (pct) => api(`/me/player/volume?volume_percent=${Math.round(pct)}`, { method: 'PUT' });

export const likedUri = () => `spotify:user:${profile.id}:collection`;
export const embedUrl = (item) => `https://open.spotify.com/embed/${item.kind}/${item.id}?utm_source=generator&theme=0`;
