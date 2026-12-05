// Injected before the app in test mode: deterministic weather and location, no permission prompts,
// and a record of any uncaught error so the suite can fail on it.
(() => {
  window.__ghErrors = [];
  addEventListener('error', (e) => window.__ghErrors.push(String(e.message || e.error)));
  addEventListener('unhandledrejection', (e) => window.__ghErrors.push(`unhandled: ${e.reason?.message || e.reason}`));

  // CATA bus feed: departures are relative to now so countdowns are predictable.
  const dt = (ms) => `/Date(${ms}-0500)/`;
  const dep = (mins, trip, desc, late = 0) => {
    const at = Date.now() + mins * 60_000;
    return { ETA: dt(at + late * 60_000), STA: dt(at), IsCompleted: false, Trip: { TripId: trip, InternetServiceDesc: desc } };
  };
  const fixtures = [
    [/catabus\.com\/InfoPoint\/rest\/StopDepartures\/Get\/511/, () => [{ StopId: 511, RouteDirections: [
      { RouteId: 43, Direction: 'Inbound', Departures: [dep(3, 1, 'Campus & Downtown', 2), dep(33, 2, 'Campus & Downtown'), dep(63, 3, 'Campus & Downtown')] },
      { RouteId: 25, Direction: 'Inbound', Departures: [dep(12, 4, 'Downtown')] },
    ] }]],
    [/catabus\.com\/InfoPoint\/rest\/StopDepartures\/Get\/512/, () => [{ StopId: 512, RouteDirections: [
      { RouteId: 43, Direction: 'Outbound', Departures: [dep(8, 5, 'Vairo Blvd/Colonnade Blvd')] },
    ] }]],
    [/catabus\.com\/InfoPoint\/rest\/StopDepartures\/Get\/\d+/, () => [{ StopId: 0, RouteDirections: [] }]],
    [/catabus\.com\/InfoPoint\/rest\/Vehicles\//, () => [{ Name: '59', RouteId: 43, TripId: 1 }]],
    [/catabus\.com\/InfoPoint\/rest\/Routes\/GetVisibleRoutes/, () => [
      { RouteId: 43, RouteAbbreviation: 'V', LongName: 'Oakwood Ave/Vairo Blvd/Downtown', Color: 'FF6600', TextColor: 'FFFFFF' },
      { RouteId: 25, RouteAbbreviation: 'NV', LongName: 'Havershire/Vairo/Toftrees/Downtown', Color: '635f5f', TextColor: 'ffffff' },
    ]],
    [/catabus\.com\/InfoPoint\/rest\/Stops\/GetAllStops/, () => [
      { StopId: 511, Name: 'Vairo Blvd at The Pointe Inbound' }, { StopId: 512, Name: 'Vairo Blvd at The Pointe Outbound' },
      { StopId: 1, Name: 'Pattee Transit Center' },
    ]],
    [/calendar\.google\.com\/calendar\/ical\/test\//, () => {
      const utc = (mins) => new Date(Date.now() + mins * 60_000).toISOString().replace(/[-:]|\.\d+/g, '');
      const day = (n) => { const d = new Date(Date.now() + n * 86_400_000); return `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`; };
      const ev = (title, ...lines) => ['BEGIN:VEVENT', `UID:${title}`, `SUMMARY:${title}`, ...lines, 'END:VEVENT'];
      return ['BEGIN:VCALENDAR',
        ...ev('Standup', `DTSTART:${utc(-5)}`, `DTEND:${utc(25)}`, 'URL:https://meet.google.com/abc'),
        ...ev('Conference', `DTSTART;VALUE=DATE:${day(-1)}`, `DTEND;VALUE=DATE:${day(2)}`),
        ...['A', 'B', 'C', 'D'].map((t, i) => ev(t, `DTSTART:${utc(1440 * (i + 1) + 60)}`, `DTEND:${utc(1440 * (i + 1) + 90)}`)).flat(),
        'END:VCALENDAR'].join('\r\n');
    }],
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
  // The hosted service. Every request to it is recorded, so a test can prove none happen when the
  // cloud is off: the URL in window.__ghCloudFetches, and {method, path, auth} in __ghCloudCalls.
  // /auth/session answers with window.__ghSessionStatus (200 unless a test changes it). Other routes
  // answer with window.__ghCloudStatus['METHOD /path'], or 404.
  const CLOUD = 'https://golden.ishaannarang.xyz';
  window.__ghCloudFetches = [];
  window.__ghCloudCalls = [];
  window.__ghSessionStatus = 200;
  window.__ghCloudStatus = {};
  const realFetch = window.fetch.bind(window);
  window.fetch = (input, init) => {
    const url = String(input?.url || input);
    if (url.startsWith(CLOUD)) {
      window.__ghCloudFetches.push(url);
      const method = (init?.method || input?.method || 'GET').toUpperCase();
      const path = new URL(url).pathname;
      const auth = new Headers(init?.headers || input?.headers).get('Authorization');
      window.__ghCloudCalls.push({ method, path, auth });
      const status = path === '/auth/session' ? window.__ghSessionStatus : window.__ghCloudStatus[`${method} ${path}`] ?? 404;
      const body = status === 200 ? { email: 'test@example.com', sub: 'test-sub' } : { error: 'unauthorized' };
      return Promise.resolve(new Response(status === 204 ? null : JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }));
    }
    const hit = fixtures.find(([re]) => re.test(url));
    const body = hit?.[1]();
    if (hit) return Promise.resolve(new Response(typeof body === 'string' ? body : JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } }));
    return realFetch(input, init);
  };

  // A fake WebSocket for the hosted service, driven by the test: open(), serverSend(obj) and
  // serverClose(code). Every socket is kept in window.__ghSockets, with the parsed messages the
  // dashboard sent in `sent`. Other URLs get a real WebSocket.
  window.__ghSockets = [];
  const RealSocket = window.WebSocket;
  class FakeSocket extends EventTarget {
    constructor(url, protocols) {
      super();
      this.url = url;
      this.protocols = protocols;
      this.protocol = '';
      this.readyState = 0;
      this.sent = [];
      window.__ghSockets.push(this);
    }
    fire(ev) {
      this.dispatchEvent(ev);
      this[`on${ev.type}`]?.(ev);
    }
    send(text) {
      if (this.readyState !== 1) throw new DOMException('Still in CONNECTING state.', 'InvalidStateError');
      this.sent.push(JSON.parse(text));
    }
    close(code = 1000, reason = '') {
      if (this.readyState >= 2) return;
      this.readyState = 3;
      setTimeout(() => this.fire(new CloseEvent('close', { code, reason, wasClean: true })), 0);
    }
    open() {
      this.readyState = 1;
      this.protocol = 'golden-hour';
      this.fire(new Event('open'));
    }
    serverSend(obj) {
      this.fire(new MessageEvent('message', { data: typeof obj === 'string' ? obj : JSON.stringify(obj) }));
    }
    serverClose(code = 1006) {
      this.readyState = 3;
      this.fire(new CloseEvent('close', { code, wasClean: code !== 1006 }));
    }
  }
  window.WebSocket = function WebSocket(url, protocols) {
    return String(url).startsWith('wss://golden.ishaannarang.xyz') ? new FakeSocket(url, protocols) : new RealSocket(url, protocols);
  };
  Object.assign(window.WebSocket, { CONNECTING: 0, OPEN: 1, CLOSING: 2, CLOSED: 3 });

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
