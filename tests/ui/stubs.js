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
    if (bridge.on && url.startsWith(`${location.origin}/api/`)) return bridge.fetch(url, init);
    if (url.startsWith(HOSTED)) return cloud.fetch(url, init);   // always: a test never reaches the real server
    // A test can add its own: __ghFetch.push([pattern, (url) => body or Response]).
    const hit = [...window.__ghFetch, ...fixtures].find(([re]) => re.test(url));
    const body = hit?.[1](url);
    if (body instanceof Response) return Promise.resolve(body);
    if (hit) return Promise.resolve(new Response(typeof body === 'string' ? body : JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } }));
    return realFetch(input, init);
  };

  // ---------- Pretend bridge ----------
  // Off by default: the page then probes <origin>/api/health, gets a 404 and stays unconnected, as always.
  // A test switches it on and reloads; it lives in sessionStorage, so it survives reloads until stop().
  // It answers what the dashboard calls (health, status, stream, ops, presence, state, calendar sources,
  // agent-prompt, public-url), applies ops the way bridge/server.mjs does and sends `state` back.
  //
  // Control surface, window.__ghBridge in the dashboard's window:
  //   start({ up = true, state, publicUrl = '', refuse = '', token = '' })  switch on (then reload the page). `state` is merged
  //                                 over the page's own saved data; `up: false` is a bridge that isn't running yet;
  //                                 `token` is a bridge that answers 401 until the dashboard sends that access token.
  //   stop()                        switch off and forget everything (then reload)
  //   setUp(bool)                   start or stop answering, as if the bridge started or quit. The dashboard
  //                                 finds a bridge that appears on its next quiet probe (15 s).
  //   set({ refuse, publicUrl, failOps, tailscale, setupFail })  change options: `refuse` is the error PUT /api/public-url
  //                                 answers with; `failOps` makes POST /api/ops fail (503) while the stream stays open;
  //                                 `tailscale` ({ found, running, address, funnel }) answers GET /api/public-setup, which
  //                                 is a 404 without it; `setupFail` ({ error, step, url }) is what POST answers instead of success
  //   on, up, connected, publicUrl  whether it's on, answering, and has a dashboard stream open; the saved address
  //   state                         its state (the same shape as GET /api/state)
  //   ops, requests, events         every op received, every request as { method, path, body }, and the events
  //                                 an agent would hear (view-ended, dismiss, clicks)
  //   push(patch)                   merge into state and broadcast, as after any agent call
  //   setRoutine(items, agent)      as if `agent` called set_routine: it keeps the routine; pauses and deletions win
  //   checkIn(agent, at = now)      as if the routine's keeper called check_in
  window.__ghBridge = (() => {
    const KEY = 'gh-test-bridge';
    const fresh = () => ({ on: false, up: true, publicUrl: '', refuse: '', failOps: false, tailscale: null, setupFail: null, public: false, token: '', paused: [], deleted: [], ops: [], requests: [], events: [], state: null });
    let b = { ...fresh(), ...JSON.parse(sessionStorage.getItem(KEY) || '{}') };
    const streams = new Set();
    const save = () => (b.on ? sessionStorage.setItem(KEY, JSON.stringify(b)) : sessionStorage.removeItem(KEY));
    const json = (status, body) => new Response(status === 204 ? null : JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
    const send = (es, type, data) => es.dispatchEvent(new MessageEvent(type, { data: JSON.stringify(data) }));
    const commit = () => {
      b.state.updatedAt = Date.now();
      save();
      setTimeout(() => streams.forEach((es) => send(es, 'state', b.state)), 0);
    };
    const routine = () => b.state.routine;
    function initial(extra = {}) {
      const local = JSON.parse(localStorage.getItem('gh.data') || '{}');
      return { tasks: [], goal: { text: '', date: '', done: false }, top: { items: [], at: 0, source: '' }, focusLog: {}, focusSessions: {},
        widgets: { clocks: [], countdowns: [], metrics: [] }, notes: [], cards: [], schedules: [], timeZone: '', view: null, designs: [], spots: {},
        ...local, wishes: { text: '', updatedAt: 0 }, routine: { owner: '', items: [], lastCheckIn: 0, staleSince: 0 }, ...extra, updatedAt: Date.now() };
    }
    const event = (e) => b.events.push({ ...e, at: new Date().toISOString() });   // what check_in would hand the agent
    let applyPatch = () => ({});
    import('/extension/js/patch.js').then((m) => { applyPatch = m.applyPatch; });
    function applyOp(op) {
      const s = b.state;
      switch (op.type) {
        case 'wishes.set': {
          const text = String(op.text ?? '').trim().slice(0, 2000);
          if (text !== s.wishes.text) { s.wishes = { text, updatedAt: Date.now() }; b.deleted = []; }
          break;
        }
        case 'routine.pause': {
          const it = routine().items.find((x) => x.id === op.id);
          if (it) { it.enabled = !!op.enabled; b.paused = b.paused.filter((x) => x !== op.id).concat(op.enabled ? [] : [op.id]); }
          break;
        }
        case 'routine.delete':
          routine().items = routine().items.filter((x) => x.id !== op.id);
          if (!b.deleted.includes(op.id)) b.deleted.push(op.id);
          break;
        case 'view.end':   // names the view, so an end that races a newer view leaves the newer one
          if (s.view && (!op.viewId || op.viewId === s.view.id) && (!op.startedAt || op.startedAt === s.view.startedAt)) { event({ type: 'view-ended', viewId: s.view.id, by: 'person' }); s.view = null; }
          break;
        case 'card.dismiss': event({ type: 'dismiss', cardId: op.cardId }); s.cards = s.cards.filter((c) => c.id !== op.cardId); break;
        case 'card.event': event({ type: op.eventType, cardId: op.cardId, columnId: op.columnId, itemId: op.itemId, action: op.action, value: op.value }); break;
        case 'card.data': s.cards = s.cards.map((c) => (c.id === op.cardId ? { ...c, data: applyPatch(c.data, op.patch) } : c)); event({ type: 'change', cardId: op.cardId, patch: op.patch }); break;
        case 'card.place': if (op.box) s.spots[op.cardId] = op.box; else delete s.spots[op.cardId]; break;
        case 'card.report': if (op.report.problems.length) event({ type: 'problem', cardId: op.cardId, problems: op.report.problems }); break;
        case 'design.delete': s.designs = s.designs.filter((x) => x.id !== op.id); s.cards = s.cards.filter((c) => c.design !== op.id); break;
        // The everyday ones, so the dashboard's own changes don't bounce back undone.
        case 'task.add': if (!s.tasks.some((t) => t.id === op.task.id)) s.tasks.push(op.task); break;
        case 'task.update': Object.assign(s.tasks.find((t) => t.id === op.id) || {}, op.patch); break;
        case 'task.delete': s.tasks = s.tasks.filter((t) => t.id !== op.id); break;
        case 'goal.set': s.goal = { text: op.text, date: new Date().toLocaleDateString('sv'), done: false }; break;   // sv: YYYY-MM-DD
        case 'goal.done': s.goal.done = !!op.done; break;
        case 'goal.clear': s.goal = { text: '', date: '', done: false }; break;
        case 'note.add': s.notes.push(op.note); break;
        case 'note.update': { const n = s.notes.find((x) => x.id === op.id); if (n) n.text = op.text; break; }
        case 'note.delete': s.notes = s.notes.filter((n) => n.id !== op.id); break;
        case 'widgets.set': s.widgets[op.kind] = op.items; break;
        default: break;
      }
    }
    async function handle(url, init = {}) {
      const u = new URL(url);
      const method = init.method || 'GET';
      const body = init.body ? JSON.parse(init.body) : undefined;
      b.requests.push({ method, path: u.pathname + u.search, body });
      save();
      if (!b.up) throw new TypeError('Failed to fetch');
      if (b.token && init.headers?.Authorization !== `Bearer ${b.token}`) return json(401, { error: 'Unauthorized' });
      const key = `${method} ${u.pathname}`;
      if (key === 'GET /api/health') return json(200, { ok: true, version: 'test', dashboards: streams.size, instance: 'pretend' });
      if (key === 'GET /api/state') return json(200, b.state);
      if (key === 'POST /api/tools/get_design') return json(200, { result: JSON.stringify({ ...b.state.designs.find((x) => x.id === body.id), shape: 'A list', sample: {}, html: '<p>Whole</p>' }) });
      if (key === 'PUT /api/state') {
        if ((body.updatedAt || 0) > b.state.updatedAt) { for (const k of ['tasks', 'goal', 'focusLog', 'focusSessions', 'widgets', 'notes']) if (body[k]) b.state[k] = body[k]; commit(); }
        return json(200, b.state);
      }
      if (key === 'GET /api/status') return json(200, { publicUrl: b.publicUrl, dashboards: streams.size, routine: { owner: routine().owner, lastCheckIn: routine().lastCheckIn, staleSince: routine().staleSince } });
      if (key === 'POST /api/ops' && b.failOps) return json(503, { error: 'Busy' });
      if (key === 'POST /api/ops') {
        for (const op of [].concat(body.ops || body.op || [])) { b.ops.push(op); applyOp(op); }
        commit();
        return json(200, { ok: true, updatedAt: b.state.updatedAt });
      }
      if (key === 'POST /api/presence') {
        if (body.timeZone && body.timeZone !== b.state.timeZone) { b.state.timeZone = body.timeZone; commit(); }
        return json(204);
      }
      if (key === 'PUT /api/calendar/sources') return json(204);
      if (key === 'GET /api/agent-prompt') {
        const form = u.searchParams.get('form');
        if (!['tools', 'commands'].includes(form)) return json(400, { error: 'form must be tools or commands' });
        if (form === 'commands' && !b.publicUrl) return json(409, { error: 'Set the public address first' });
        return json(200, { prompt: form === 'tools' ? 'You are now in charge of my Golden Hour screen. Call check_in.'
          : `You are now in charge of my Golden Hour screen. curl -sS -X POST ${b.publicUrl}/api/tools/check_in -H 'Authorization: Bearer test-agent-key'` });
      }
      if (key === 'GET /api/public-setup' && b.tailscale) return json(200, { public: b.public, publicUrl: b.publicUrl, port: 7788, tailscale: b.tailscale });
      if (key === 'POST /api/public-setup' && b.tailscale) {
        if (b.setupFail) return json(400, b.setupFail);
        Object.assign(b, { public: true, publicUrl: b.tailscale.address, tailscale: { ...b.tailscale, funnel: true } });
        save();
        return json(200, { url: b.publicUrl, token: 'token-from-the-bridge' });
      }
      if (key === 'PUT /api/public-url') {
        const base = String(body.url || '').trim().replace(/\/+$/, '');
        if (!/^(https:\/\/[\w.-]+|http:\/\/(localhost|127\.0\.0\.1))(:\d+)?$/.test(base)) return json(400, { error: 'Use the https address that reaches this bridge, like https://your-mac.your-tailnet.ts.net' });
        if (b.refuse) return json(400, { error: b.refuse });
        b.publicUrl = base;
        save();
        return json(204);
      }
      return json(404, { error: 'Not in the pretend bridge' });
    }
    // EventSource for /api/stream: opens, sends the state, and errors when the bridge quits.
    const RealEventSource = window.EventSource;
    window.EventSource = function EventSource(url, opts) {
      if (!b.on || !String(url).startsWith(`${location.origin}/api/stream`)) return new RealEventSource(url, opts);
      const es = new EventTarget();
      es.close = () => streams.delete(es);
      setTimeout(() => {
        if (!b.up || (b.token && new URL(url).searchParams.get('token') !== b.token)) return es.dispatchEvent(new Event('error'));
        streams.add(es);
        es.dispatchEvent(new Event('open'));
        send(es, 'state', b.state);
      }, 0);
      return es;
    };
    const drop = () => { const all = [...streams]; streams.clear(); all.forEach((es) => es.dispatchEvent(new Event('error'))); };
    return {
      get on() { return b.on; },
      get up() { return b.up; },
      get connected() { return streams.size > 0; },
      get publicUrl() { return b.publicUrl; },
      get state() { return b.state; },
      get ops() { return b.ops; },
      get requests() { return b.requests; },
      get events() { return b.events; },
      fetch: handle,
      start({ state, ...opts } = {}) { b = { ...fresh(), ...opts, on: true, state: initial(state) }; save(); },
      stop() { b = fresh(); save(); drop(); },
      setUp(up) { b.up = !!up; save(); if (!up) drop(); },
      set(opts) { Object.assign(b, opts); save(); },
      push(patch) { Object.assign(b.state, patch); commit(); },
      setRoutine(items, agent = 'ChatGPT') {
        const r = routine();
        const now = Date.now();
        r.items = items.filter((x) => !b.deleted.includes(x.id)).map((x) => {
          const was = r.items.find((y) => y.id === x.id);
          return { id: x.id, when: x.when, what: x.what, enabled: x.enabled !== false && !b.paused.includes(x.id), createdAt: was?.createdAt ?? now, handedAt: was?.handedAt ?? 0 };
        });
        r.owner = agent;
        commit();
      },
      checkIn(agent = routine().owner, at = Date.now()) {
        if (agent === routine().owner) Object.assign(routine(), { lastCheckIn: at, staleSince: 0 });
        commit();
      },
    };
  })();
  const bridge = window.__ghBridge;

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
      window.chrome = Object.assign(window.chrome || {}, {
        storage: { local, onChanged: { addListener: (fn) => listeners.push(fn) } },
        identity: {
          getRedirectURL: (path = '') => `https://goldenhourtestextension.chromiumapp.org/${path}`,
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

  // Test-only autoplay hold: with gh-test-hold-audio in sessionStorage, the page loads as if the browser holds audio
  // back until the person interacts (the runner itself allows autoplay), and the first pointerdown or key lets it go.
  if (sessionStorage.getItem('gh-test-hold-audio')) {
    let allowed = false;
    ['pointerdown', 'keydown'].forEach((t) => addEventListener(t, () => { allowed = true; }, true));
    const RealAudioContext = window.AudioContext;
    window.AudioContext = class extends RealAudioContext {
      get state() { return allowed ? super.state : 'suspended'; }
      resume() { return allowed ? super.resume() : new Promise(() => {}); }
    };
  }

  const pos = { coords: { latitude: 37.77, longitude: -122.42 } };
  Object.defineProperty(navigator, 'geolocation', { value: { getCurrentPosition: (ok) => setTimeout(() => ok(pos), 10) } });
  window.Notification = Object.assign(function Notification() {}, { permission: 'denied', requestPermission: async () => 'denied' });
})();
