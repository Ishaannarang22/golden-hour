// Injected before the app in test mode: deterministic weather and location, no permission prompts,
// and a record of any uncaught error so the suite can fail on it.
(() => {
  window.__ghErrors = [];
  addEventListener('error', (e) => window.__ghErrors.push(String(e.message || e.error)));
  addEventListener('unhandledrejection', (e) => window.__ghErrors.push(`unhandled: ${e.reason?.message || e.reason}`));

  const fixtures = [
    [/api\.open-meteo\.com\/v1\/forecast/, () => ({
      current: { temperature_2m: 64.2, apparent_temperature: 63, weather_code: 1, is_day: 1, wind_speed_10m: 6, relative_humidity_2m: 58 },
      daily: {
        time: ['2026-11-29', '2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03'],
        weather_code: [1, 3, 61, 0, 2], temperature_2m_max: [66, 63, 58, 67, 65], temperature_2m_min: [50, 49, 47, 51, 50],
        precipitation_probability_max: [0, 10, 80, 0, 5], sunrise: ['2026-11-29T07:01'], sunset: ['2026-11-29T16:52'],
      },
    })],
    [/geocoding-api\.open-meteo\.com\/v1\/reverse/, () => ({ results: [{ name: 'San Francisco' }] })],
    [/geocoding-api\.open-meteo\.com\/v1\/search/, () => ({ results: [{ name: 'Kyoto', admin1: 'Kyoto', country: 'Japan', timezone: 'Asia/Tokyo', latitude: 35, longitude: 135.7 }] })],
  ];
  const realFetch = window.fetch.bind(window);
  window.fetch = (input, init) => {
    const url = String(input?.url || input);
    const hit = fixtures.find(([re]) => re.test(url));
    if (hit) return Promise.resolve(new Response(JSON.stringify(hit[1]()), { status: 200, headers: { 'Content-Type': 'application/json' } }));
    return realFetch(input, init);
  };

  // Test-only offline switch: photos fail to load and navigator.onLine reports false.
  window.__ghOffline = false;
  Object.defineProperty(navigator, 'onLine', { get: () => !window.__ghOffline });
  const RealImage = window.Image;
  window.Image = class extends RealImage {
    set src(v) {
      if (window.__ghOffline && /wikimedia/.test(v)) { setTimeout(() => this.onerror?.(new Event('error')), 5); return; }
      super.src = v;
    }
    get src() { return super.src; }
  };

  const pos = { coords: { latitude: 37.77, longitude: -122.42 } };
  Object.defineProperty(navigator, 'geolocation', { value: { getCurrentPosition: (ok) => setTimeout(() => ok(pos), 10) } });
  window.Notification = Object.assign(function Notification() {}, { permission: 'denied', requestPermission: async () => 'denied' });
})();
