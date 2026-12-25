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
      { StopId: 511, Name: 'Vairo Blvd at The Pointe Inbound', Latitude: 37.771, Longitude: -122.42 }, { StopId: 512, Name: 'Vairo Blvd at The Pointe Outbound', Latitude: 37.772, Longitude: -122.42 },
      { StopId: 1, Name: 'Pattee Transit Center', Latitude: 40.79, Longitude: -77.86 },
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
    // Tomorrow at fixed local times, one meeting on now and one about to start, and text that tries to be a page.
    [/calendar\.google\.com\/calendar\/ical\/full\//, () => {
      const utc = (mins) => new Date(Date.now() + mins * 60_000).toISOString().replace(/[-:]|\.\d+/g, '');
      const at = (n, time = '') => { const d = new Date(); d.setDate(d.getDate() + n); return `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}${time && `T${time}00`}`; };
      const ev = (uid, title, from, to, ...more) => ['BEGIN:VEVENT', `UID:${uid}`, `SUMMARY:${title}`, `DTSTART${from.length > 8 ? '' : ';VALUE=DATE'}:${from}`, `DTEND${to.length > 8 ? '' : ';VALUE=DATE'}:${to}`, ...more, 'END:VEVENT'];
      return ['BEGIN:VCALENDAR',
        ...ev('now', 'Review', utc(-10), utc(30), 'LOCATION:Room 4', 'DESCRIPTION:Notes at https://example.com/notes <img src=x onerror="window.__pwned=1"> \\n\\nhttps://us02web.zoom.us/j/123'),
        ...ev('soon', '<img src=x onerror="window.__pwned=1">Call', utc(8), utc(20), 'URL:javascript:window.__pwned=1'),
        ...ev('trip', 'Trip', at(1), at(4)),
        ...ev('early', 'Breakfast', at(1, '0800'), at(1, '0900')), ...ev('shop', 'Workshop', at(1, '1000'), at(1, '1200')),
        ...ev('talk', 'Interview', at(1, '1100'), at(1, '1130')), ...ev('late', 'Dentist', at(1, '1400'), at(1, '1500')),
        'END:VCALENDAR'].join('\r\n');
    }],
    [/calendar\.google\.com\/calendar\/ical\/empty\//, () => 'BEGIN:VCALENDAR\r\nEND:VCALENDAR'],
    [/calendar\.google\.com\/calendar\/ical\/broken\//, () => '<html>Sign in</html>'],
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
  const HOSTED = 'https://golden-hour-tab.vercel.app';
  window.__ghFetch = [];
  const realFetch = window.fetch.bind(window);
  window.fetch = (input, init) => {
    const url = String(input?.url || input);
    if (url.startsWith(HOSTED)) return cloud.fetch(url, init);   // always: a test never reaches the real server
    // A test can add its own: __ghFetch.push([pattern, (url) => body or Response]).
    const hit = [...window.__ghFetch, ...fixtures].find(([re]) => re.test(url));
    const body = hit?.[1](url);
    if (body instanceof Response) return Promise.resolve(body);
    if (hit) return Promise.resolve(new Response(typeof body === 'string' ? body : JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } }));
    return realFetch(input, init);
  };

  // ---------- The parts of Chrome every page needs ----------
  // The offscreen sound player runs here in the page, with the same hub and engine, and goes when the page does.
  let player = null;   // { hub, ports }
  window.chrome = Object.assign(window.chrome || {}, {
    identity: { getRedirectURL: (path = '') => `https://goldenhourtestextension.chromiumapp.org/${path}` },
    offscreen: {
      async createDocument() {
        const [engine, { createHub }] = await Promise.all([import('/extension/js/soundengine.js'), import('/extension/js/soundhub.js')]);
        const ports = new Set();
        player = { ports, hub: createHub({ engine, close() { player = null; ports.forEach((end) => end()); } }) };
      },
    },
    runtime: {
      getContexts: async () => (player ? [{}] : []),
      connect() {
        const { hub, ports } = player;
        const said = [], ended = [];
        const p = { tab: 1, post: (m) => setTimeout(() => said.forEach((fn) => fn(structuredClone(m))), 0) };
        ports.add(() => ended.forEach((fn) => fn()));
        hub.connect(p);
        return { onMessage: { addListener: (fn) => said.push(fn) }, onDisconnect: { addListener: (fn) => ended.push(fn) }, postMessage: (m) => hub.set(p, structuredClone(m)) };
      },
    },
  });

  // ---------- Pretend Golden Hour server ----------
  // Stands in for the hosted server and the Chrome parts that signing in needs. Off by default: the page is then like the
  // dashboard outside the extension, and any request to the server is an error. A test switches it on and reloads; it
  // lives in sessionStorage until stop(). Changes are applied with the extension's own ops.js, as the real server would.
  //
  // Control surface, window.__ghCloud in the dashboard's window:
  //   start({ signedIn = false, up = true, state, agents = [], email, name, counts, window = 'ok', prompt })  switch on, then reload.
  //                       `state` is merged over an empty dashboard; `window` is how the sign-in window goes: ok, closed or offline
  //   stop()              switch off and forget everything about accounts in this browser, then reload
  //   set({ up, full, reject, window })  answering at all; full: anything that adds is a 413; reject: the words every change is refused with
  //   signOutEverywhere() the session ends on the server
  //   push(patch), command(cmd), checkIn(agent)   as if an agent did something
  //   connect({ name, level, kind = 'oauth' }), used(id)   an agent is allowed in; an agent uses its key
  //   account, agents, state, ops, requests, events, calendar, token, asked   what it holds and what it was sent
  window.__ghCloud = (() => {
    const KEY = 'gh-test-cloud';
    const fresh = () => ({ on: false, up: true, full: false, reject: '', window: 'ok', email: 'sam@example.com', name: '', counts: true, emails: { morning: false, weekly: false },
      session: '', local: {}, sessions: [], agents: [], state: null, rev: 1, commands: [], seq: 0, ops: [], requests: [], events: [], calendar: undefined, layout: undefined, asked: '', ics: '' });
    let c = { ...fresh(), ...JSON.parse(sessionStorage.getItem(KEY) || '{}') };
    const save = () => (c.on ? sessionStorage.setItem(KEY, JSON.stringify(c)) : sessionStorage.removeItem(KEY));
    const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
    const now = () => new Date().toISOString();
    const empty = () => ({ tasks: [], notes: [], goal: { text: '', date: '', done: false }, top: { items: [], at: 0, source: '' }, focusLog: {}, focusSessions: {}, widgets: { clocks: [], countdowns: [], metrics: [] },
      wishes: { text: '', updatedAt: 0 }, cards: [], designs: [], spots: {}, schedules: [], timeZone: '', view: null, routine: { owner: '', items: [], lastCheckIn: 0, staleSince: 0 }, updatedAt: 0 });
    const account = () => ({ user: { email: c.email, name: c.name, timeZone: '', createdAt: now() }, analytics: c.counts, emails: c.emails, agents: c.agents, sessions: c.sessions });
    const commit = () => { c.rev++; c.state.updatedAt = Date.now(); save(); };

    // chrome.storage.local, chrome.identity
    const listeners = [];
    const changed = (changes) => listeners.forEach((fn) => fn(changes, 'local'));
    if (c.on) {
      const local = {
        get: async (keys) => Object.fromEntries([].concat(keys ?? Object.keys(c.local)).filter((k) => k in c.local).map((k) => [k, structuredClone(c.local[k])])),
        async set(values) { const was = c.local; c.local = { ...was, ...structuredClone(values) }; save(); changed(Object.fromEntries(Object.keys(values).map((k) => [k, { oldValue: was[k], newValue: c.local[k] }]))); },
        async remove(key) { const oldValue = c.local[key]; delete c.local[key]; save(); if (oldValue) changed({ [key]: { oldValue } }); },
        async clear() { c.local = {}; save(); },
      };
      Object.assign(window.chrome, {
        storage: { local, onChanged: { addListener: (fn) => listeners.push(fn) } },
        identity: {
          ...window.chrome.identity,
          async launchWebAuthFlow({ url }) {
            c.asked = url;
            save();
            await new Promise((r) => setTimeout(r, 60));
            if (c.window === 'closed') throw new Error('The user did not approve access.');
            if (c.window === 'offline') throw new Error('Authorization page could not be loaded.');
            const q = new URL(url).searchParams;
            return `https://${q.get('ext')}.chromiumapp.org/golden-hour?code=test-code&state=${encodeURIComponent(q.get('state'))}`;
          },
        },
      });
    }
    const begin = () => {
      c.session = `test-session-${Math.random().toString(36).slice(2)}`;
      c.sessions = [{ id: 's1', label: 'Chrome on Mac', createdAt: now(), lastUsed: now(), current: true }, { id: 's2', label: 'Chrome on Windows', createdAt: now(), lastUsed: new Date(Date.now() - 7_200_000).toISOString(), current: false }];
    };
    const byId = (list, more) => [...list, ...(more || []).filter((x) => !list.some((y) => y.id === x.id))];

    async function handle(url, init = {}) {
      const u = new URL(url);
      const method = init.method || 'GET';
      const body = init.body ? JSON.parse(init.body) : undefined;
      if (!c.on) { window.__ghErrors.push(`asked the hosted server for ${u.pathname} in a test without it`); throw new TypeError('Failed to fetch'); }
      c.requests.push({ method, path: u.pathname + u.search, body });
      save();
      await null;
      if (!c.up) throw new TypeError('Failed to fetch');
      const key = `${method} ${u.pathname}`;
      if (key === 'POST /v1/auth/exchange') {
        if (body.code !== 'test-code' || !body.verifier) return json(400, { error: 'Sign in again.' });
        begin();
        save();
        return json(200, { token: c.session, expiresAt: now(), account: account() });
      }
      if (!c.session || init.headers?.Authorization !== `Bearer ${c.session}`) return json(401, { error: 'Sign in again.', code: 'signed_out' });
      const answer = (more) => json(200, { rev: c.rev, seq: c.seq, commands: [], poll: { visible: 300, hidden: 60_000 }, time: Date.now(), ...more });
      const poll = (rev, seq, more) => answer({ changed: Number(rev ?? -1) !== c.rev, ...(Number(rev ?? -1) === c.rev ? {} : { state: c.state, layout: [] }),
        commands: seq == null ? [] : c.commands.filter((x) => x.seq > Number(seq)), ...more });
      if (key === 'POST /v1/auth/signout') { c.session = ''; save(); return json(200, { ok: true }); }
      if (key === 'GET /v1/sync') return poll(u.searchParams.get('rev') ?? undefined, u.searchParams.get('seq') ?? undefined);
      if (key === 'POST /v1/ops') {
        const { SHRINKS, applyOp } = await import('/extension/js/ops.js');
        if (c.full && body.ops.some((x) => !SHRINKS.has(x.op.type))) return json(413, { error: 'Your dashboard is full (2 MB). Remove some notes, finished tasks or cards first.', code: 'dashboard_full' });
        for (const k of ['calendar', 'layout']) if (k in body) c[k] = body[k];
        const results = body.ops.map(({ opId, op, at }) => {
          c.ops.push(op);
          if (c.reject) return { opId, status: 'rejected', error: c.reject };
          c.state = applyOp(c.state, op, at);
          return { opId, status: 'applied' };
        });
        if (results.some((r) => r.status === 'applied')) commit();
        save();
        return poll(body.rev, body.seq, { results });
      }
      if (key === 'POST /v1/import') {
        const d = body.data;
        if (body.mode === 'replace') c.state = { ...empty(), ...d };
        else c.state = { ...c.state, tasks: byId(c.state.tasks, d.tasks), notes: byId(c.state.notes, d.notes), cards: byId(c.state.cards, d.cards), designs: byId(c.state.designs, d.designs), spots: { ...d.spots, ...c.state.spots }, goal: c.state.goal.text ? c.state.goal : d.goal || c.state.goal,
          wishes: c.state.wishes.text ? c.state.wishes : d.wishes || c.state.wishes, routine: c.state.routine.items.length ? c.state.routine : d.routine || c.state.routine, widgets: d.widgets || c.state.widgets };
        commit();
        return poll();
      }
      if (key === 'POST /v1/calendar') return c.ics ? json(200, { ics: c.ics }) : json(400, { error: 'That link did not answer with a calendar.' });
      if (key === 'POST /v1/events') { c.events.push(...body.events); save(); return json(200, { ok: true }); }
      if (key === 'GET /v1/account') return json(200, { ...account(), mcpUrl: `${HOSTED}/mcp`, prompt: 'You are now in charge of my Golden Hour screen. Call check_in.' });
      if (key === 'GET /v1/account/export') return json(200, { ...account(), dashboard: c.state });
      if (key === 'PATCH /v1/account') {
        if ('name' in body) c.name = body.name;
        if ('analytics' in body) c.counts = body.analytics;
        c.emails = { ...c.emails, ...body.emails };
        save();
        return json(200, account());
      }
      if (key === 'DELETE /v1/account') { if (body?.confirm !== 'delete') return json(400, { error: 'Say delete to confirm.' }); Object.assign(c, { session: '', agents: [], sessions: [], state: empty() }); save(); return json(200, { ok: true }); }
      if (key === 'POST /v1/agents') {
        const a = { id: `a${c.agents.length + 1}`, name: body.name, kind: 'key', level: body.level, createdAt: now(), lastUsed: null };
        c.agents = [...c.agents, a];
        save();
        return json(200, { ...a, key: 'gh_test-key-shown-once', prompt: body.level === 'read' ? null : `You are now in charge of my Golden Hour screen. curl -sS -X POST ${HOSTED}/v1/tools/check_in -H 'Authorization: Bearer gh_test-key-shown-once'` });
      }
      const [, kind, id] = u.pathname.match(/^\/v1\/(agents|sessions)\/(\w+)$/) || [];
      if (kind && method === 'DELETE') { c[kind] = c[kind].filter((x) => x.id !== id); save(); return json(200, { ok: true }); }
      if (kind === 'agents' && method === 'PATCH') { const a = c.agents.find((x) => x.id === id); Object.assign(a, body); save(); return json(200, a); }
      return json(404, { error: 'There is nothing here.' });
    }
    return {
      get on() { return c.on; }, get account() { return account(); }, get agents() { return c.agents; }, get state() { return c.state; }, get ops() { return c.ops; }, get requests() { return c.requests; },
      get events() { return c.events; }, get calendar() { return c.calendar; }, get layout() { return c.layout; }, get token() { return c.local.cloud?.token; }, get asked() { return c.asked; },
      fetch: handle,
      start({ signedIn = false, state, ...opts } = {}) {
        c = { ...fresh(), ...opts, on: true, state: { ...empty(), ...state, updatedAt: Date.now() } };
        if (signedIn) {
          begin();
          c.local.cloud = { token: c.session, email: c.email, name: c.name, counts: c.counts };
          localStorage.setItem('gh.cloud', JSON.stringify({ user: c.email, seq: 0, send: '', sent: {} }));
        }
        save();
      },
      stop() {
        c = fresh();
        save();
        for (const k of Object.keys(localStorage)) if (/^gh\.(cloud$|q\.|usage$)/.test(k)) localStorage.removeItem(k);
      },
      set(opts) { Object.assign(c, opts); save(); },
      signOutEverywhere() { c.session = ''; save(); },
      push(patch) { Object.assign(c.state, patch); commit(); },
      command(cmd) { c.commands.push({ ...cmd, seq: ++c.seq }); save(); },
      checkIn(agent = 'ChatGPT') { Object.assign(c.state.routine, { owner: agent, lastCheckIn: Date.now(), staleSince: 0 }); commit(); },
      connect({ name, level = 'show', kind = 'oauth' }) { c.agents = [...c.agents, { id: `a${c.agents.length + 1}`, name, kind, level, createdAt: now(), lastUsed: now() }]; save(); },
      used(id) { c.agents = c.agents.map((a) => (a.id === id ? { ...a, lastUsed: now() } : a)); save(); },
    };
  })();
  const cloud = window.__ghCloud;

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

  // Test-only reduce-motion switch, off by default: __ghReduceMotion(true) makes matchMedia('(prefers-reduced-motion: reduce)')
  // match and tells its listeners, as when the person turns the system setting on.
  const realMatchMedia = window.matchMedia.bind(window);
  const reduceLists = [];
  let reduce = false;
  window.matchMedia = (query) => {
    if (!/prefers-reduced-motion:\s*reduce/.test(query)) return realMatchMedia(query);
    const list = Object.defineProperty(Object.assign(new EventTarget(), { media: query }), 'matches', { get: () => reduce });
    reduceLists.push(list);
    return list;
  };
  window.__ghReduceMotion = (on) => {
    reduce = !!on;
    reduceLists.forEach((list) => list.dispatchEvent(new Event('change')));
  };

  const pos = { coords: { latitude: 37.77, longitude: -122.42 } };
  Object.defineProperty(navigator, 'geolocation', { value: { getCurrentPosition: (ok) => setTimeout(() => ok(pos), 10) } });
  window.Notification = Object.assign(function Notification() {}, { permission: 'denied', requestPermission: async () => 'denied' });
})();
