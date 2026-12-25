// Weather (top right) from Open-Meteo: no API key. Hover/click for a 5-day forecast.
import { settings, saveSettings, on } from './store.js';
import { h, iconEl, setOpen, dismissible, toast, toggleOpen } from './ui.js';

const CACHE = 'gh.weather';
const TTL = 20 * 60_000;
let root;
let pop;

function kind(code, isDay = 1) {
  if (code === 0) return isDay ? 'sun' : 'moon';
  if (code <= 2) return isDay ? 'partly' : 'moon';
  if (code === 3) return 'cloud';
  if (code === 45 || code === 48) return 'fog';
  if ((code >= 51 && code <= 67) || (code >= 80 && code <= 82)) return 'rain';
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) return 'snow';
  if (code >= 95) return 'storm';
  return 'cloud';
}
const LABEL = { sun: 'Clear', moon: 'Clear', partly: 'Partly cloudy', cloud: 'Cloudy', fog: 'Fog', rain: 'Rain', snow: 'Snow', storm: 'Thunderstorm' };

async function locate() {
  if (settings.weather.place) return settings.weather.place;
  const cached = JSON.parse(localStorage.getItem('gh.autoPlace') || 'null');
  if (!settings.weather.auto && !cached) throw new Error('not asked yet');   // people from before auto existed have a place kept
  if (cached && Date.now() - cached.at < 6 * 3600_000) return cached;
  const pos = await new Promise((res, rej) => navigator.geolocation.getCurrentPosition(res, rej, { timeout: 8000, maximumAge: 3600_000 }));
  const { latitude: lat, longitude: lon } = pos.coords;
  const place = { lat: Math.round(lat * 100) / 100, lon: Math.round(lon * 100) / 100, at: Date.now() };   // about a kilometer is enough for weather
  localStorage.setItem('gh.autoPlace', JSON.stringify(place));
  return place;
}

async function fetchWeather(force = false) {
  const cached = JSON.parse(localStorage.getItem(CACHE) || 'null');
  const unitKey = settings.weather.units + JSON.stringify(settings.weather.place);
  if (!force && cached && Date.now() - cached.at < TTL && cached.unitKey === unitKey) return cached;
  if (!navigator.onLine && cached) return cached;   // offline: last forecast beats an error
  const place = await locate();
  const u = settings.weather.units === 'c' ? 'celsius' : 'fahrenheit';
  const url = `https://api.open-meteo.com/v1/forecast?latitude=${place.lat}&longitude=${place.lon}`
    + '&current=temperature_2m,apparent_temperature,weather_code,is_day,wind_speed_10m,relative_humidity_2m'
    + '&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,sunrise,sunset'
    + `&temperature_unit=${u}&wind_speed_unit=${settings.weather.units === 'c' ? 'kmh' : 'mph'}&timezone=auto&forecast_days=5`;
  const res = await fetch(url);
  if (!res.ok) throw new Error('weather');
  const w = await res.json();
  const out = { at: Date.now(), unitKey, place: place.name, current: w.current, daily: w.daily };
  localStorage.setItem(CACHE, JSON.stringify(out));
  return out;
}

function render(w) {
  const c = w.current;
  const k = kind(c.weather_code, c.is_day);
  const btn = h('button', { class: 'tile', onclick: () => toggleOpen(pop) },
    h('span', { class: 'big' }, iconEl(k), `${Math.round(c.temperature_2m)}°`),
    w.place || 'Weather');
  const d = w.daily;
  const fmtDay = (s, i) => (i === 0 ? 'Today' : new Date(`${s}T12:00`).toLocaleDateString(undefined, { weekday: 'short' }));
  const time = (s) => new Date(s).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  pop.replaceChildren(
    h('div', { class: 'wx-now' },
      h('div', {},
        h('div', { class: 'wx-place' }, w.place || 'Your location'),
        h('div', { class: 'wx-desc' }, LABEL[k]),
        h('div', { class: 'wx-meta' }, `Feels like ${Math.round(c.apparent_temperature)}° · Wind ${Math.round(c.wind_speed_10m)} · Humidity ${c.relative_humidity_2m}%`)),
      h('div', { class: 'wx-big' }, iconEl(k), `${Math.round(c.temperature_2m)}°`)),
    h('div', { class: 'wx-days' }, ...d.time.map((t, i) => h('div', { class: 'wx-day' },
      h('span', {}, fmtDay(t, i)), iconEl(kind(d.weather_code[i])),
      h('span', { class: 'hi' }, `${Math.round(d.temperature_2m_max[i])}°`),
      h('span', { class: 'lo' }, `${Math.round(d.temperature_2m_min[i])}°`),
      h('span', { class: 'pp' }, d.precipitation_probability_max[i] ? `${d.precipitation_probability_max[i]}%` : '')))),
    h('div', { class: 'wx-sun' }, `Sunrise ${time(d.sunrise[0])} · Sunset ${time(d.sunset[0])}`),
    h('div', { class: 'wx-foot' },
      h('button', { class: 'chip', onclick: () => { saveSettings({ weather: { ...settings.weather, units: settings.weather.units === 'f' ? 'c' : 'f' } }); load(true); } },
        settings.weather.units === 'f' ? 'Switch to °C' : 'Switch to °F'),
      placeSearch()),
  );
  root.replaceChildren(btn, pop);
}

function placeSearch() {
  const input = h('input', { class: 'field', placeholder: 'Change location…' });
  input.addEventListener('keydown', async (e) => {
    if (e.key !== 'Enter' || !input.value.trim()) return;
    const r = await fetch(`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(input.value.trim())}&count=1`);
    const hit = (await r.json()).results?.[0];
    if (!hit) return toast('Could not find that place');
    saveSettings({ weather: { ...settings.weather, place: { name: hit.name, lat: hit.latitude, lon: hit.longitude } } });
    load(true);
  });
  return input;
}

async function load(force) {
  if (!settings.show.weather) return;
  try {
    render(await fetchWeather(force));
  } catch {
    const cached = JSON.parse(localStorage.getItem(CACHE) || 'null');
    if (cached) { render(cached); return; }
    root.replaceChildren(h('button', { class: 'tile', title: 'Choose a location', onclick: () => toggleOpen(pop) }, iconEl('cloud'), 'Weather'), pop);
    pop.replaceChildren(h('div', { class: 'wx-place' }, 'Where are you?'), h('p', { class: 'muted' }, 'Open-Meteo makes the forecast and gets your location for it, or the city you type.'),
      h('button', { class: 'btn', onclick: () => { saveSettings({ weather: { ...settings.weather, auto: true } }); load(true); } }, 'Use my location'), placeSearch());
  }
}

export function initWeather() {
  root = document.getElementById('weather');
  root.classList.add('anchor');
  pop = h('div', { class: 'pop weather-pop', hidden: true });
  dismissible(pop, () => setOpen(pop, false), [root]);
  load(false);
  let { auto } = settings.weather;
  on('settings', () => { if (!root.childElementCount || auto !== settings.weather.auto) { ({ auto } = settings.weather); load(false); } });
  setInterval(() => load(false), TTL);
  addEventListener('online', () => load(true));
}
