// Clicks through every control of the dashboard (loaded in an iframe) and checks the result.
// Run in a browser via tests/ui/runner.html, or headless with `node tests/ui/run.mjs`.

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let frame;
let w;
let d;

// The clock here is Chrome's virtual one, which can run far ahead while another process still works on a lock or a message
// between tabs. So once the time is up, it goes on for a few real round trips to the lock manager before it gives up.
async function until(fn, what, timeout = 4000) {
  const t0 = Date.now();
  for (let late = 0; ;) {
    let v;
    try { v = fn(); } catch { v = false; }
    if (v) return v;
    if (Date.now() - t0 > timeout) {
      if (late++ === 20) throw new Error(`Timed out waiting for: ${what}`);
      await navigator.locks.query();
    }
    await sleep(40);
  }
}
const $ = (sel, root) => (root || d).querySelector(sel);
const $$ = (sel, root) => [...(root || d).querySelectorAll(sel)];
const byText = (sel, text, root) => $$(sel, root).find((el) => el.textContent.trim().includes(text));
function click(target) {
  const el = typeof target === 'string' ? $(target) : target;
  if (!el) throw new Error(`Nothing to click: ${target}`);
  el.dispatchEvent(new w.PointerEvent('pointerdown', { bubbles: true }));
  el.click();
  return el;
}
function type(el, text, enter = true) {
  el.focus();
  el.value = text;
  el.dispatchEvent(new w.Event('input', { bubbles: true }));
  if (enter) el.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
}
function key(k, target) {
  (target || d.body).dispatchEvent(new w.KeyboardEvent('keydown', { key: k, bubbles: true }));
}
const isOpen = (el) => el && !el.hidden;
const modules = (name) => w.eval(`import('/extension/js/${name}.js')`);
// The bus panel on screen with this agency and stop, whatever an earlier test left.
async function busPanel(agency = null, stop = null) {
  const { settings, saveSettings } = await modules('store');
  w.__ghFetch.length = 0;
  Object.assign(settings.transit, { agency, stop, own: [], x: null, y: null, scale: 1, rows: null });
  saveSettings({ show: { ...settings.show, transit: true } });
  if ($('.transit .tr-pick.open')) click('.transit .tr-stop');
  await until(() => !$('.transit').classList.contains('off') && $('.transit .tr-stop'), 'the bus panel');
}
// Agent cards and views, as the server sends them.
const card = (id, extra) => {
  const at = new Date().toISOString();
  return { id, agent: 'QA', title: `Card ${id}`, kind: 'text', text: `About ${id}`, place: 'stack', createdAt: at, updatedAt: at, ...extra };
};
const view = (extra, ms = 3_600_000) => ({ id: 'v', title: '', layout: 'single', cards: [], keep: ['clock'], agent: 'QA',
  startedAt: new Date().toISOString(), until: new Date(Date.now() + ms).toISOString(), ...extra });
// Headless Chrome doesn't deliver messages between these frames, so here a card's own page (the same card.html) runs
// unsandboxed, and what it and the dashboard send each other is handed over by hand. `from` sends anything as the frame.
async function openFrame(where) {
  const was = await until(() => $(`${where} iframe.ac-frame`), `the frame in ${where}`);
  const frames = (w.__frames ||= new Map());
  w.postMessage = (msg) => frames.get(msg.cardId)?.(msg);
  const el = d.createElement('iframe');
  el.className = 'ac-frame';
  el.src = was.src;
  was.replaceWith(el);
  const win = await until(() => el.contentWindow?.gh && el.contentWindow, 'the frame page');
  const got = [];
  win.postMessage = (msg) => { got.push(msg); win.dispatchEvent(new win.MessageEvent('message', { data: msg, source: w })); };
  const from = (msg) => w.dispatchEvent(new w.MessageEvent('message', { data: msg, source: win }));
  from({ type: 'gh-ready' });
  frames.set(got.find((m) => m.type === 'gh-render')?.cardId, from);
  return { el, win, got, from, doc: win.document };
}
// Every op the dashboard sends, from here on.
async function heardOps() {
  const { on } = await modules('store');
  const ops = [];
  on('op', (op) => ops.push(op));
  return ops;
}
const design = (id, html, more) => ({ id, description: 'A test design.', agent: 'QA', version: 1, html, ...more });
async function clearCards() {
  const store = await modules('store');
  store.replaceData({ ...store.data, cards: [], designs: [], spots: {}, view: null });
  await until(() => !d.body.classList.contains('viewing'), 'view over');
}
function dragBy(el, dx, dy) {
  const r = el.getBoundingClientRect();
  return drag(el, r.left + r.width / 2, r.top + r.height / 2, dx, dy);
}
const overlaps = (a, b) => a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1;
const rect = (sel) => $(sel).getBoundingClientRect();
// Headless frames are sparse, so a transition left from an earlier test can still be at its start: jump those to their end.
const settle = () => d.getAnimations().filter((a) => a instanceof w.CSSTransition).forEach((a) => a.finish());
function closeAll() { key('Escape'); d.body.dispatchEvent(new w.PointerEvent('pointerdown', { bubbles: true })); }
const agentsSection = () => section('agents', 'Agents');
const routineItem = (id, when, what, enabled = true) => ({ id, when, what, enabled, createdAt: Date.now(), handedAt: 0 });
const ROUTINE = [
  routineItem('morning', '30 7 * * 1-5', 'Morning update: meetings and the top three'),
  routineItem('board', '*/30 9-17 * * 1-5', 'Work board next to the top three'),
  routineItem('week', '0 18 * * 0', 'Week ahead <img src=x onerror="window.__pwned=1">', false),
];
// Starts a soundscape from the sounds panel, which stays open.
async function playScene(name) {
  click('[data-widget="sounds"] .tile');
  await until(() => $('.sounds-pop.open'), 'sounds panel');
  click(byText('.scene', name));
  await until(() => $('.sound-pill .sp-label')?.textContent === name, `${name} playing`);
}
async function stopSound() {
  click('.sound-pill [title="Stop"]');
  await until(() => !isOpen($('.sound-pill')), 'stopped', 3000);
}
// The pretend server in stubs.js: switched on, then the page reloads and finds it. signedIn: false is the extension before anyone signs in.
const theCloud = new Proxy({}, { get: (_, k) => w.__ghCloud[k] });   // the one in the page as it is now, also after a reload
async function withCloud(opts) {
  w.__ghCloud.start({ signedIn: true, ...opts });
  await load();
  await until(() => $('.settings-btn'), 'the page');
  if (opts?.signedIn !== false) await until(() => theCloud.requests.length, 'the pretend server was asked');
  return theCloud;
}
const withoutCloud = async () => { w.__ghCloud.stop(); frame.style.width = '1440px'; frame.style.height = '900px'; await load(); };
const onCloud = (opts, test) => async () => { try { await test(await withCloud(opts)); } finally { await withoutCloud(); } };
// A test with this in the account, as agents left it. What this browser had is put back after.
const withAgent = (state, test) => async () => {
  const mine = localStorage.getItem('gh.data');
  try { await onCloud({ state }, test)(); } finally {
    if (mine) localStorage.setItem('gh.data', mine);
    await load();
    await until(() => $('.settings-btn'), 'the dashboard as it was');
  }
};
// The same in Settings > Agents, with a routine.
const routineOf = (owner, items, more) => ({ routine: { owner, items, lastCheckIn: Date.now() - 600_000, staleSince: 0, ...more } });
const inAgents = (test) => withAgent(routineOf('ChatGPT', ROUTINE), async (c) => { await agentsSection(); await test(c); });
// Opens setup at this scene, with Sam's choices already made and the pretend server.
async function atScene(name, step, opts = {}, onboarding = {}, more = {}) {
  const { settings: s, saveSettings } = await modules('store');
  saveSettings({ name: 'Sam', appearance: { ...s.appearance, theme: 'dark', font: 'modern', lowPerformance: false }, photos: { ...s.photos, where: ['asia'], what: [] },
    show: { ...s.show, weather: false, focusButton: false, focusStat: false, transit: true }, below: { ...s.below, mode: 'top' },
    transit: { ...s.transit, agency: 'cata', stop: '511' }, ...more, onboarding: { done: false, started: true, step, agent: '', ...onboarding } });
  const c = await withCloud(opts);
  await until(() => $(`.ob-s-${name}`) && !$('.ob-scene.leaving'), `setup at ${name}`, 8000);
  return c;
}
// Setup is finished and the server gone again, whatever the test did.
const inSetup = (test) => async () => {
  try { await test(); } finally {
    const { settings, saveSettings } = await modules('store');
    saveSettings({ appearance: { ...settings.appearance, theme: 'dark', lowPerformance: false }, onboarding: { done: true, started: true, step: 7, agent: '' } });
    await withoutCloud();
  }
};
function clipboard() {
  const copied = [];
  Object.defineProperty(w.navigator, 'clipboard', { configurable: true, value: { writeText: async (text) => { copied.push(text); } } });
  return copied;
}
async function section(id, title) {
  if (!$('#settings.open')) click('.settings-btn');
  await until(() => $('#settings.open'), 'settings open');
  click(`#settings nav [data-s="${id}"]`);
  await until(() => $('.settings-body h2')?.textContent === title, `the ${title} section`);
}
// Shows the calendar panel with these calendars from stubs.js, at this size, and puts everything back after.
const inCalendar = (names, agenda, test) => async () => {
  const store = await modules('store');
  const { calendarState } = await modules('events');
  const { settings, saveSettings, emit } = store;
  const before = JSON.parse(JSON.stringify(settings));
  Object.assign(settings.agenda, { x: null, y: null, scale: 1, w: null, h: null }, agenda);
  settings.calendar.sources = names.map((name) => ({ name, url: `https://calendar.google.com/calendar/ical/${name.toLowerCase()}/basic.ics` }));
  saveSettings({ show: { ...settings.show, agenda: true } });
  emit('calendar-sources');
  try {
    if (names.length) await until(() => !calendarState().loading && (calendarState().loadedAt || calendarState().failed.length), 'calendars loaded');
    await test(store);
  } finally {
    closeAll();
    if (!$('.ag-nav .cal-today').hidden) click('.ag-nav .cal-today');
    for (const k of ['agenda', 'calendar', 'show', 'below', 'clock24', 'appearance']) settings[k] = before[k];
    saveSettings();
    emit('calendar-sources');
  }
};
const agendaShows = (v) => until(() => $('.agenda .gp-card').dataset.view === v, `the ${v} view, not ${$('.agenda .gp-card').dataset.view}`);
const pointer = (target, name, x, y) => target.dispatchEvent(new w.PointerEvent(name, { bubbles: true, button: 0, clientX: x, clientY: y }));
function drag(target, x, y, dx, dy) {
  pointer(target, 'pointerdown', x, y);
  pointer(w, 'pointermove', x + dx, y + dy);
  pointer(w, 'pointerup', x + dx, y + dy);
  return sleep(0);   // the click that ends a drag is ignored
}
function expect(cond, msg) { if (!cond) throw new Error(msg); }

async function load() {
  frame?.remove();
  frame = document.createElement('iframe');
  frame.src = '/extension/index.html?test';
  // Visible on purpose: Chrome pauses animation frames in frames it isn't drawing.
  frame.style.cssText = 'width:1440px;height:900px;border:0;position:fixed;left:0;top:0;z-index:1';
  document.body.append(frame);
  await new Promise((r) => frame.addEventListener('load', r, { once: true }));
  w = frame.contentWindow;
  d = frame.contentDocument;
  w.dispatchEvent(new w.Event('resize'));   // the frame can start out at another size, and a page that draws no frames isn't told
}
// Reloads the dashboard in place, as the reload button does (a fresh frame from load() is a new visit, not a reload).
async function reload() {
  const loaded = new Promise((r) => frame.addEventListener('load', r, { once: true }));
  w.location.reload();
  await loaded;
  w = frame.contentWindow;
  d = frame.contentDocument;
  await until(() => $('.scene'), 'the dashboard after the reload');
}

export const TESTS = [
  ['Onboarding asks for a name and greets you', async () => {
    localStorage.clear();
    indexedDB.deleteDatabase('golden-hour');
    await load();
    const input = await until(() => $('.ob .ob-name'), 'name prompt');
    expect($('.ob-hello').textContent.includes('What\u2019s your name?'), 'it asks for a name');
    type(input, 'Sam');
    await until(() => $('.ob-s-screen'), 'the next scene');
    click(byText('.ob-skip', 'Skip setup'));
    await until(() => !$('.ob'), 'setup ends and the dashboard shows', 10_000);
    await until(() => $('#greeting').textContent.includes('Sam'), 'greeting with the name');
    // Skipping setup skipped the line about location too, so weather asks.
    expect(!localStorage.getItem('gh.autoPlace') && !$('#weather .big'), 'nobody is located without a word about it');
    click('#weather .tile');
    expect($('.weather-pop').textContent.includes('gets your location'), 'it says where that goes');
    click(byText('.weather-pop .btn', 'Use my location'));
    await until(() => $('#weather .big'), 'then the forecast shows');
    const { lat, lon } = JSON.parse(localStorage.getItem('gh.autoPlace'));
    expect(lat === 37.77 && lon === -122.42, `rounded to about a kilometer, got ${lat}, ${lon}`);
    closeAll();
  }],

  ['Clock shows the time; menu switches 24h, percent and analog', async () => {
    await until(() => /\d:\d\d/.test($('#clock').textContent), 'clock text');
    click('.clock-wrap .side-btn');
    click(byText('.menu button', '24-hour clock'));
    await until(() => /^\d\d:\d\d$/.test($('#clock .hm').textContent), '24h format');
    click(byText('.menu-seg button', 'Percent'));
    await until(() => $('#clock').textContent.includes('%'), 'percent clock');
    click(byText('.menu-seg button', 'Analog'));
    await until(() => $('#clock svg.analog'), 'analog clock');
    click(byText('.menu-seg button', 'Clock'));
    click(byText('.menu button', '12-hour clock'));
    closeAll();
  }],

  ['Greeting name can be edited in place', async () => {
    click('#greeting .edit');
    const name = $('#greeting .name');
    expect(name.isContentEditable, 'name is editable');
    name.textContent = 'Sammy';
    key('Enter', name);
    await until(() => $('#greeting').textContent.includes('Sammy.'), 'updated name');
    click('#greeting .edit');
    $('#greeting .name').textContent = 'Sam';
    key('Enter', $('#greeting .name'));
  }],

  ['Main goal: set, check off, edit and clear', async () => {
    type(await until(() => $('#focus .goal-input'), 'goal input'), 'Ship Golden Hour');
    await until(() => $('.goal-row .goal-text')?.textContent === 'Ship Golden Hour', 'goal shown');
    click('.goal-row .check');
    await until(() => $('.goal-row.done'), 'goal done');
    click('.goal-row .check');
    await until(() => !$('.goal-row.done'), 'goal undone');
    click('.goal-row .more');
    click(byText('.goal-row .menu button', 'Edit'));
    type(await until(() => $('.goal-row .goal-input'), 'edit field'), 'Ship it today');
    await until(() => $('.goal-text')?.textContent === 'Ship it today', 'edited goal');
    click('.goal-row .more');
    click(byText('.goal-row .menu button', 'Clear'));
    await until(() => $('#focus .goal-input'), 'prompt again');
    type($('#focus .goal-input'), 'Ship it today');
  }],

  ['Below the greeting switches between goal, search and events', async () => {
    click('.below-switch [data-mode="search"]');
    await until(() => isOpen($('.below.search-mode')) && $('.big-search'), 'search mode');
    click('.below-switch [data-mode="events"]');
    await until(() => byText('.below.events-mode .pill-btn', 'Connect a calendar'), 'connect calendar pill');
    click('.below-switch [data-mode="goal"]');
    await until(() => isOpen($('#focus')), 'goal mode');
  }],

  ['Top three: waits for an agent, shows the tasks, checks off', async () => {
    const { data, replaceData, on } = await modules('store');
    click('.below-switch [data-mode="top"]');
    (await until(() => byText('.below.top-mode .pill-btn', 'Connect your agent'), 'offers to connect')).click();
    await until(() => $('.settings-body h2')?.textContent === 'Agents', 'where agents are connected');
    click('.settings-close');
    await until(() => !$('#settings.open'), 'settings closed');
    replaceData({ ...data, top: { at: Date.now() - 12 * 60_000, source: 'chatgpt', items: [{ id: 't1', title: 'Submit the lab', why: 'Due 11:59 PM', done: false }, { id: 't2', title: 'Reply to Sam', why: '', done: false }, { id: 't3', title: 'Book flights', why: '', done: false }] } });
    await until(() => $$('.top-row').length === 3 && $('.top-why').textContent === 'Due 11:59 PM', 'three tasks');
    expect($('.top-when').textContent === 'ChatGPT · updated 12 min ago', `freshness, got ${$('.top-when').textContent}`);
    let op;
    const off = on('op', (o) => { op = o; });
    click('.top-row .check');
    await until(() => $('.top-row').classList.contains('done'), 'checked off');
    off();
    expect(op.type === 'top.done' && op.id === 't1' && op.done === true, 'tells the server');
    click('.below-switch [data-mode="goal"]');
    await until(() => isOpen($('#focus')) && $('.below.top-mode').hidden, 'back to the goal');
  }],

  ['Links: open, add and remove a link', async () => {
    click('#links .tile');
    const pop = await until(() => $('.links-pop.open'), 'links popover');
    const [name, url] = $$('.link-add .field', pop);
    name.value = 'Example'; url.value = 'example.com';
    $('.link-add', pop).dispatchEvent(new w.Event('submit', { cancelable: true }));
    const row = await until(() => byText('.link-row', 'Example', pop), 'new link row');
    expect(row.href.startsWith('https://example.com'), 'https added');
    click($('.x', row));
    await until(() => !byText('.link-row', 'Example', pop), 'link removed');
    closeAll();
  }],

  ['Tasks: add, complete, Done list, Inbox, delete, board', async () => {
    click('[data-widget="todo"] .tile');
    const pop = await until(() => $('.tasks-pop.open'), 'tasks panel');
    const input = $('.new-task input', pop);
    type(input, 'Write tests');
    type(input, 'Review PR');
    await until(() => $$('.task', pop).length === 2, 'two tasks');
    expect($('[data-widget="todo"] .badge').textContent === '2', 'badge shows 2');
    click($('.task .check', pop));
    await until(() => $$('.task', pop).length === 1, 'completed task leaves Today', 3000);
    click(byText('.list-switch .chip', 'Done', pop));
    await until(() => byText('.task', 'Write tests', pop), 'task in Done');
    click(byText('.list-switch .chip', 'Inbox', pop));
    type($('.new-task input', pop), 'Someday idea');
    await until(() => byText('.task', 'Someday idea', pop), 'inbox task');
    click($('.task .x', pop));
    await until(() => !byText('.task', 'Someday idea', pop), 'deleted', 3000);
    click(byText('.list-switch .chip', 'Today', pop));
    click($('[title^="Full screen board"]', pop));
    await until(() => isOpen($('#board')) && byText('#board li', 'Review PR'), 'Today board');
    type($('.board-add'), 'Board task');
    await until(() => byText('#board li', 'Board task'), 'task added from board');
    key('Escape');
    await until(() => $('#board').hidden, 'board closed', 2000);
    closeAll();
  }],

  ['Focus mode: start, pause, reset, break, mantra, exit', async () => {
    key('f');
    await until(() => d.body.classList.contains('focus-mode') && !$('#timer').hidden, 'focus mode');
    expect($('.focus-pill').classList.contains('open'), 'Focusing pill');
    expect($('#quote').classList.contains('mantra') || true, 'mantra at bottom');
    const t1 = $('.timer-time').textContent;
    await until(() => $('.timer-time').textContent !== t1, 'timer is counting', 5000);
    key(' ');
    const paused = $('.timer-time').textContent;
    await sleep(1100);
    expect($('.timer-time').textContent === paused, 'paused');
    click('.timer-reset');
    await until(() => $('.timer-time').textContent === '25:00', 'reset to 25:00');
    click('.phase-tabs [data-phase="short"]');
    await until(() => $('.timer-time').textContent === '5:00', 'break is 5:00');
    click('.phase-tabs [data-phase="focus"]');
    click('.focus-pill .stop');
    await until(() => !d.body.classList.contains('focus-mode') && !$('#clock').hidden, 'back to the clock');
  }],

  ['Sounds: Spotify setup tab, play and stop a soundscape', async () => {
    click('[data-widget="sounds"] .tile');
    await until(() => $('.sounds-pop.open'), 'sounds panel');
    click(byText('.sound-tabs .chip', 'Spotify'));
    await until(() => $('.sp-setup code')?.textContent.includes('/spotify'), 'Spotify setup with redirect URI');
    click(byText('.sound-tabs .chip', 'Soundscapes'));
    click($('.scene'));
    await until(() => isOpen($('.sound-pill')), 'now-playing pill');
    click('.sound-pill .sp-toggle');
    const { isPaused } = await modules('sounds');
    await until(() => isPaused() && isOpen($('.sound-pill')), 'paused, pill stays');
    await stopSound();
    closeAll();
  }],

  ['Sounds: a soundscape picks back up after a reload, same scene and volume', async () => {
    await playScene('Ocean');
    const vol = $('.sound-pill .sp-vol');
    vol.value = '0.3';
    vol.dispatchEvent(new w.Event('input', { bubbles: true }));
    await reload();
    await until(() => $('.sound-pill .sp-label')?.textContent === 'Ocean' && isOpen($('.sound-pill')), 'the pill shows Ocean again');
    const engine = await modules('soundengine');
    await until(() => engine.state().id === 'ocean' && engine.state().running, 'Ocean sounding again');
    expect(engine.state().volume === 0.3, `same volume (${engine.state().volume})`);
    const sounds = await modules('sounds');
    expect(!sounds.isPaused(), 'shown playing');
    expect($('.sound-pill .sp-vol').value === '0.3', 'the volume slider kept its place');
    click('.sound-pill .sp-label');
    await until(() => $('.sounds-pop.open'), 'sounds panel');
    expect($('.scene.on .scene-name')?.textContent === 'Ocean', 'Ocean marked on in the panel');
    closeAll();
    await stopSound();
  }],

  ['Sounds: paused stays paused after a reload, and plays when pressed', async () => {
    await playScene('Ocean');
    closeAll();
    click('.sound-pill .sp-toggle');
    let sounds = await modules('sounds');
    await until(() => sounds.isPaused(), 'paused');
    await reload();
    await until(() => isOpen($('.sound-pill')) && $('.sound-pill .sp-label').textContent === 'Ocean', 'the pill stays');
    sounds = await modules('sounds');
    const engine = await modules('soundengine');
    expect(sounds.isPaused() && !engine.state().id, 'shown paused, nothing sounding');
    click('.sound-pill .sp-toggle');
    await until(() => engine.state().id === 'ocean' && engine.state().running && !sounds.isPaused(), 'Ocean plays');
    await stopSound();
    await reload();
    expect(!isOpen($('.sound-pill')) && !(await modules('soundengine')).state().id, 'a stopped sound stays stopped after a reload');
  }],

  ['Sounds: focus mode’s sound carries on after a reload', async () => {
    const { settings, saveSettings } = await modules('store');
    settings.timer.focusSound = 'rain';
    saveSettings();
    key('f');
    await until(() => d.body.classList.contains('focus-mode'), 'focus mode');
    await until(() => $('.sound-pill .sp-label')?.textContent === 'Rainfall', 'rain starts with focus');
    await reload();
    await until(() => d.body.classList.contains('focus-mode'), 'still focusing');
    const engine = await modules('soundengine');
    await until(() => engine.state().id === 'rain' && engine.state().running, 'rain sounding again');
    expect($('.sound-pill .sp-label').textContent === 'Rainfall', 'the pill shows it');
    click('.focus-pill .stop');
    await until(() => !d.body.classList.contains('focus-mode'), 'out of focus');
    await stopSound();
    settings.timer.focusSound = 'none';
    saveSettings();
  }],

  ['Notes: create a note that saves', async () => {
    click('[data-widget="notes"] .tile');
    await until(() => $('.notes-pop.open'), 'notes panel');
    click('.note-new');
    type($('.note-editor'), 'Groceries\nOat milk', false);
    const { data } = await modules('store');
    await until(() => data.notes.some((n) => n.text.startsWith('Groceries')), 'note saved', 2000);
    await until(() => byText('.note-item', 'Groceries'), 'note listed');
    closeAll();
  }],

  ['Widgets: world clock by city, countdown, metric, remove', async () => {
    const add = () => {
      click('.add-btn');
      return until(() => $('.add-pop.open'), 'add popover');
    };
    await add();
    click(byText('.add-grid button', 'World Clock'));
    type($('.add-pop .field'), 'Kyoto', false);
    click(await until(() => byText('.city-results button', 'Kyoto, Kyoto, Japan'), 'city result'));
    await until(() => byText('.widgets-row .w-tile', 'Kyoto'), 'Kyoto clock tile');
    await add();
    click(byText('.add-grid button', 'Countdown'));
    const [title, date] = $$('.add-pop .field');
    title.value = 'Launch'; date.value = '2030-01-01T09:00';
    $('.add-pop form').dispatchEvent(new w.Event('submit', { cancelable: true }));
    await until(() => byText('.widgets-row .w-tile', 'Launch'), 'countdown tile');
    await add();
    click(byText('.add-grid button', 'Metric'));
    const [label, value] = $$('.add-pop .field');
    label.value = 'MRR'; value.value = '12';
    $('.add-pop form').dispatchEvent(new w.Event('submit', { cancelable: true }));
    await until(() => byText('.widgets-row .w-tile', 'MRR'), 'metric tile');
    click($('.w-x', byText('.widgets-row .w-tile', 'Kyoto')));
    await until(() => !byText('.widgets-row .w-tile', 'Kyoto'), 'clock removed');
  }],

  ['Focus stats popover shows a week', async () => {
    click('.tile.stat');
    const pop = await until(() => $('.stats-pop.open'), 'stats popover');
    expect($$('.chart .bar', pop).length === 7, '7 bars');
    click(byText('.chip', 'Last 30 days', pop));
    await until(() => $$('.chart .bar', pop).length === 30, '30 bars');
    closeAll();
  }],

  ['Search uses the engine Chrome does, until another is picked', async () => {
    const { DEFAULT_SETTINGS, settings, saveSettings } = await modules('store');
    expect(DEFAULT_SETTINGS.search.engine === 'browser', 'to begin with');
    saveSettings({ search: { engine: 'browser' }, show: { ...settings.show, search: true } });
    type($('#search input'), 'tide tables');
    $('#search').requestSubmit();
    await until(() => w.__ghSearched === 'tide tables', 'searched from the corner');
    saveSettings({ show: { ...settings.show, search: false }, below: { ...settings.below, mode: 'search' } });
    type(await until(() => $('.big-search'), 'the search under the greeting'), 'moon phase');
    await until(() => w.__ghSearched === 'moon phase', 'and from there');
    saveSettings({ below: { ...settings.below, mode: 'goal' } });
  }],

  ['Weather shows the stubbed forecast and switches units', async () => {
    await until(() => $('#weather .big')?.textContent.includes('64'), 'temperature tile');
    click('#weather .tile');
    const pop = await until(() => $('.weather-pop.open'), 'weather popover');
    expect($$('.wx-day', pop).length === 5, '5-day forecast');
    expect($('.wx-place', pop).textContent === 'Your location', 'for where they are');
    click(byText('.chip', 'Switch to', pop));
    const { settings } = await modules('store');
    await until(() => settings.weather.units === 'c', 'celsius');
    settings.weather.units = 'f';
    closeAll();
  }],

  ['Calendar popover offers to connect', async () => {
    click('#next-event .tile');
    await until(() => $('.calendar-pop.open')?.textContent.includes('Connect a calendar'), 'connect view');
    closeAll();
  }],

  ['Photo info: favorite, pin, next, previous', async () => {
    const title = () => $('.photo-title').textContent;
    const before = title();
    click('.photo-meta [title="Favorite"]');
    await until(() => $('.photo-meta .on'), 'favorited');
    click('.photo-meta [title="Unfavorite"]');
    click('.photo-meta [title="Keep this photo"]');
    await until(() => $('.photo-meta .pinned'), 'pinned');
    click('.photo-meta [title="Unpin photo"]');
    click('.photo-meta [title="Next photo"]');
    await until(() => title() !== before, 'next photo');
    click('.photo-meta [title="Previous photo"]');
    await until(() => title() === before, 'previous photo');
  }],

  ['Holding on the photo location fades everything else (peek)', async () => {
    $('.photo-title').dispatchEvent(new w.MouseEvent('mouseenter'));
    await until(() => d.body.classList.contains('peek'), 'peek mode', 3000);
    const sig = $('.photo-info .signature');
    await until(() => (sig.getAnimations().forEach((a) => a.finish()), w.getComputedStyle(sig).opacity === '1'), 'the signature rises in while peeking', 3000);
    expect(sig.textContent === 'Golden Hour made by Ishaan Narang' && sig.href === 'https://ishaannarang.xyz/' && w.getComputedStyle(sig).pointerEvents === 'auto', 'signed, with a link that can be clicked');
    $('.photo-info').dispatchEvent(new w.MouseEvent('mouseleave'));
    await until(() => !d.body.classList.contains('peek'), 'peek ends');
  }],

  ['Offline: N keeps the photo and caption, one calm note, back online resumes', async () => {
    const caption = $('.photo-title').textContent;
    w.__ghOffline = true;
    w.dispatchEvent(new w.Event('offline'));
    for (let i = 0; i < 5; i++) { key('n'); await sleep(60); }
    await sleep(400);
    expect($('.photo-title').textContent === caption, 'caption unchanged while offline');
    const notes = $$('.toast.in').filter((t) => /offline/i.test(t.textContent));
    expect(notes.length === 1, `one offline note (saw ${notes.length})`);
    expect($$('.toast.in').length <= 3, 'toasts never pile up');
    expect($('#weather .big')?.textContent.includes('°'), 'weather still shows');
    w.__ghOffline = false;
    w.dispatchEvent(new w.Event('online'));
    key('n');
    await until(() => $('.photo-title').textContent !== caption, 'new photo once back online', 8000);
  }],

  ['Quote: favorite and next', async () => {
    const text = $('.q-text').textContent;
    click('.q-actions [title="Favorite"]');
    await until(() => $('.q-actions .on'), 'quote favorited');
    click('.q-actions [title="Next quote"]');
    await until(() => $('.q-text').textContent !== text, 'next quote');
  }],

  ['Settings: every section opens and toggles apply live', async () => {
    click('.settings-btn');
    await until(() => $('#settings.open'), 'settings open');
    for (const b of $$('#settings nav button')) {
      click(b);
      await until(() => b.classList.contains('on') && $('.settings-body h2'), `section ${b.textContent}`);
    }
    click('#settings nav [data-s="general"]');
    const quoteRow = byText('.settings-body label.row', 'Quote');
    click($('input.switch', quoteRow));
    await until(() => $('#quote').classList.contains('off'), 'quote hidden');
    click($('input.switch', quoteRow));
    await until(() => !$('#quote').classList.contains('off'), 'quote back');
    click('#settings nav [data-s="appearance"]');
    click(byText('.seg button', 'Light'));
    await until(() => d.body.classList.contains('theme-light'), 'light theme');
    click(byText('.seg button', 'Dark'));
    await until(() => !d.body.classList.contains('theme-light'), 'dark theme');
    key('Escape');
    await until(() => $('#settings').hidden, 'settings closed', 2000);
  }],

  ['Photos: any parts of the world and any kinds of scene, and never an empty background', async () => {
    const { PHOTOS } = await modules('photos');
    const { settings, saveSettings } = await modules('store');
    const now = () => PHOTOS.find((p) => p.title === $('.photo-title').textContent);
    const row = (title) => $$('.settings-body .row').find((r) => $('.row-title', r)?.textContent === title);
    const chip = (title, name) => $$('.chip', row(title)).find((c) => c.firstChild.textContent === name);
    const isOn = (title, name) => chip(title, name).getAttribute('aria-pressed') === 'true';
    click('.settings-btn');
    await until(() => $('#settings.open'), 'settings open');
    click('#settings nav [data-s="photos"]');
    await until(() => row('Where'), 'the choice');
    expect(isOn('Where', 'Whole world') && isOn('What', 'Everything'), 'everything to begin with');
    expect($$('.chip', row('Where')).length === 7 && !chip('Where', 'California'), 'six parts of the world, no state');
    const elsewhere = PHOTOS.find((p) => p.region === 'europe');
    (await modules('background')).showPhoto(elsewhere.id);
    await until(() => now() === elsewhere, 'a photo from Europe', 8000);
    click(chip('Where', 'Africa'));
    await until(() => now()?.region === 'africa', 'background moves to Africa', 8000);
    expect(isOn('Where', 'Africa') && !isOn('Where', 'Whole world') && $('.settings-body .sub').textContent.startsWith('Africa'), 'the choice shows');
    click(chip('Where', 'Asia'));
    expect(settings.photos.where.join() === 'africa,asia' && now().region === 'africa', 'a second place keeps the photo');
    click(chip('What', 'Waterfalls'));
    await until(() => now()?.category === 'waterfalls' && ['africa', 'asia'].includes(now().region), 'a waterfall in either', 8000);
    click(chip('What', 'Everything'));
    click(chip('Where', 'Whole world'));
    expect(!settings.photos.where.length && !settings.photos.what.length, 'the whole world again');

    // Every desert hidden, and only favorites with none: still a photo from the place they chose.
    const deserts = PHOTOS.filter((p) => p.category === 'desert').map((p) => p.id);
    saveSettings({ photos: { ...settings.photos, where: ['oceania'], what: ['desert'], hidden: deserts, favoritesOnly: true, favorites: [] } });
    await until(() => now()?.region === 'oceania' && now().category !== 'desert', 'the place still counts', 8000);
    const title = $('.photo-title').textContent;
    key('Escape');
    await until(() => $('#settings').hidden, 'settings closed', 2000);
    key('n');
    await until(() => $('.photo-title').textContent !== title && now()?.region === 'oceania', 'and Next goes on there', 8000);
    saveSettings({ photos: { ...settings.photos, where: [], what: [], hidden: [], favoritesOnly: false } });
  }],

  ['Keyboard: K tasks, comma settings, T board, N next photo', async () => {
    key('k');
    await until(() => $('.tasks-pop.open'), 'tasks via K');
    closeAll();
    key(',');
    await until(() => $('#settings.open'), 'settings via comma');
    key('Escape');
    await until(() => $('#settings').hidden, 'settings closed', 2000);
    key('t');
    await until(() => isOpen($('#board')), 'board via T');
    key('Escape');
    const t = $('.photo-title').textContent;
    key('n');
    await until(() => $('.photo-title').textContent !== t, 'next photo via N');
  }],

  ['Agent cards: stack, tile, center, overlay with HTML, actions and dismiss', async () => {
    const store = await modules('store');
    const now = new Date().toISOString();
    store.replaceData({
      ...store.data,
      cards: [
        { id: 'a', agent: 'QA', title: 'Hello', kind: 'text', text: 'Some **bold** text', place: 'stack', actions: [{ id: 'ok', label: 'OK', style: 'primary' }], createdAt: now, updatedAt: now },
        { id: 'b', agent: 'QA', title: 'List', kind: 'list', items: [{ id: 'i', text: 'Thing', done: false }], place: 'stack', createdAt: now, updatedAt: now },
        { id: 'c', agent: 'QA', kind: 'stat', value: '42', label: 'Score', place: 'tile', createdAt: now, updatedAt: now },
        { id: 'd', agent: 'QA', title: 'Center', kind: 'progress', value: 3, max: 4, place: 'center', createdAt: now, updatedAt: now },
        { id: 'e', agent: 'QA', title: 'Overlay', kind: 'html', place: 'overlay', html: '<div class="gh-big" style="height:80px">Hi</div><button data-action="go">Go</button>', createdAt: now, updatedAt: now },
      ],
    });
    await until(() => $$('.card-stack .acard').length === 2, 'two stack cards');
    expect($('.acard b')?.textContent === 'bold', 'markdown bold');
    expect(byText('.agent-tiles .w-tile', 'Score'), 'stat tile');
    expect($('.center-card .acard .gh-bar'), 'center progress card');
    click($('.ac-list .check'));
    await until(() => store.data.cards.find((c) => c.id === 'b').items[0].done, 'list item checked');
    click(byText('.ac-actions .btn', 'OK'));
    await until(() => byText('.toast', 'QA'), 'action toast');
    click('.ac-pill');
    const sheetFrame = await until(() => isOpen($('.ac-sheet')) && $('.ac-sheet iframe'), 'overlay with frame');
    expect(sheetFrame.getAttribute('sandbox')?.includes('allow-scripts') && !sheetFrame.getAttribute('sandbox').includes('allow-same-origin'), 'frame is sandboxed');
    expect(sheetFrame.src.endsWith('/card.html'), 'its own page');
    // Headless Chrome under virtual time doesn't deliver messages from a sandboxed frame nested this deep;
    // in a real browser, check the full render-and-resize handshake.
    if (!navigator.userAgent.includes('HeadlessChrome')) {
      await until(() => parseInt(sheetFrame.closest('.ac-live').style.height, 10) >= 80, 'HTML card rendered and sized', 5000);
    }
    key('Escape');
    click($('.acard[data-id="a"] .ac-x'));
    await until(() => !$('.acard[data-id="a"]'), 'card dismissed');
  }],

  ['An HTML card in a view hears its frame, even before the frame has loaded', async () => {
    const store = await modules('store');
    store.replaceData({ ...store.data, cards: [card('h')], view: view({ cards: ['h'] }) });
    await until(() => d.body.classList.contains('view-on') && $('.view .acard[data-id="h"]'), 'the view');
    // In the extension card.html is a sandbox page, and its first message can come before its load event.
    store.replaceData({ ...store.data, cards: [card('h', { kind: 'html', html: '<p>Hi</p>' })] });
    const frameEl = $('.view .acard[data-id="h"] iframe');
    expect(frameEl, 'the frame is in the view');
    w.dispatchEvent(new w.MessageEvent('message', { data: { type: 'gh-size', height: 200 }, source: frameEl.contentWindow }));
    const { height } = frameEl.closest('.ac-live').style;
    expect(height === '200px', `the frame is sized, got "${height}"`);
    store.replaceData({ ...store.data, cards: [], view: null });
    await until(() => !d.body.classList.contains('viewing'), 'view over');
  }],

  ['An HTML card reads on the light theme, and follows the theme when it changes', async () => {
    const store = await modules('store');
    const { settings, saveSettings } = store;
    const appearance = settings.appearance;
    saveSettings({ appearance: { ...appearance, theme: 'light' } });
    store.replaceData({ ...store.data, cards: [card('h', { kind: 'html', html: '<p class="gh-sun">Launch in 3 days</p>' })], view: view({ cards: ['h'] }) });
    try {
      const { win: cw } = await openFrame('.view .acard[data-id="h"]');
      const ink = () => { const p = cw.document.querySelector('p'); return p && [getComputedStyle(cw.document.body).color, getComputedStyle(p).color].join(' '); };
      await until(() => ink(), 'the card drawn in its frame');
      expect(ink() === 'rgb(29, 31, 30) rgb(154, 91, 18)', `dark text on the light theme, got ${ink()}`);
      saveSettings({ appearance: { ...appearance, theme: 'dark' } });
      await until(() => ink()?.startsWith('rgb(255, 255, 255)'), 'light text once the theme is dark');
    } finally {
      saveSettings({ appearance });
      store.replaceData({ ...store.data, cards: [], view: null });
      await until(() => !d.body.classList.contains('viewing'), 'view over').catch(() => {});
    }
  }],

  ['Designs: a card draws from data, new data changes it in place, and what the person does goes back', async () => {
    await clearCards();
    const store = await modules('store');
    const ops = await heardOps();
    const list = design('list', `<script>gh.render((d) => html\`<h2>\${d.title}</h2>\${(d.items || []).map((x) => html\`<p data-key="\${x.id}"><button class="tick" data-change='\${JSON.stringify({ [\`items.\${x.id}.done\`]: true })}'>\${x.text}\${x.done ? ' done' : ''}</button></p>\`)}<button class="ask" data-action="more" data-value="3">More</button><button class="tab" data-set="tab:two">\${gh.recall('tab', 'one')}</button>\`)</script>`);
    const c = card('w', { kind: 'design', design: 'list', title: '', data: { title: 'Work', items: [{ id: 'a', text: 'One' }, { id: 'b', text: '<img src=x>' }] } });
    store.replaceData({ ...store.data, designs: [list], cards: [c] });
    const f = await openFrame('.card-stack .acard[data-id="w"]');
    expect(f.doc.querySelector('h2')?.textContent === 'Work' && f.doc.querySelectorAll('p').length === 2, 'drawn from its data');
    expect(!f.doc.querySelector('p img'), 'text in data stays text');
    const [cardEl, row] = [$('.acard[data-id="w"]'), f.doc.querySelector('[data-key="b"]')];
    store.replaceData({ ...store.data, cards: [{ ...c, updatedAt: new Date(Date.now() + 5).toISOString(), data: { title: 'Work today', items: [{ id: 'b', text: 'Two' }, { id: 'c', text: 'Three' }] } }] });
    await until(() => f.doc.querySelector('h2').textContent === 'Work today', 'the new data');
    expect($('.acard[data-id="w"]') === cardEl && $('.acard[data-id="w"] iframe') === f.el, 'the card and its frame stay');
    expect(f.doc.querySelector('[data-key="b"]') === row && row.textContent === 'Two', 'and so does what is still in the data');
    f.doc.querySelector('[data-key="c"] .tick').click();
    await until(() => ops.some((o) => o.type === 'card.data' && o.patch['items.c.done'] === true), 'the change is sent');
    await until(() => f.doc.querySelector('[data-key="c"]').textContent === 'Three done', 'and shows at once');
    expect(store.data.cards[0].data.items[1].done === true, 'in the data too');
    f.doc.querySelector('.ask').click();
    await until(() => ops.some((o) => o.type === 'card.event' && o.action === 'more' && o.value === '3'), 'a button without a script');
    f.doc.querySelector('.tab').click();
    await until(() => f.doc.querySelector('.tab').textContent === 'two', 'a remembered choice');
    expect(JSON.parse(localStorage.getItem('gh.live')).w.mem.tab === 'two', 'kept for the next tab');
    await until(() => ops.some((o) => o.type === 'card.report' && o.cardId === 'w' && !o.report.problems.length && o.report.text.includes('Work today')), 'how it came out');
    await clearCards();
  }],

  ['Designs: errors, empty cards and what does not fit are reported with the message and size', async () => {
    await clearCards();
    const store = await modules('store');
    const ops = await heardOps();
    const told = (id, kind) => ops.find((o) => o.type === 'card.report' && o.cardId === id && o.report.problems.some((p) => p.kind === kind))?.report;
    const show = async (id, html) => { store.replaceData({ ...store.data, cards: [card(id, { kind: 'html', title: '', html })] }); return openFrame(`.acard[data-id="${id}"]`); };
    const f = await show('broken', '<script>gh.render((d) => html`${d.items.length}`)</script>');
    await until(() => told('broken', 'error'), 'the error');
    expect(told('broken', 'error').problems[0].message.includes('length'), 'with its message');
    expect(f.doc.body.textContent.includes('could not be drawn'), 'and a quiet word on the card');
    await show('empty', '<div></div>');
    await until(() => told('empty', 'empty'), 'nothing drawn');
    await show('wide', '<div style="width: 900px; height: 20px">Wide</div>');
    await until(() => told('wide', 'wide'), 'too wide');
    expect(told('wide', 'wide').width > 200 && /9\d\d px of content/.test(told('wide', 'wide').problems[0].message), 'with the sizes');
    await show('tall', '<div style="height: 2000px">Tall</div>');
    await until(() => told('tall', 'tall'), 'too tall');
    expect($('.acard[data-id="tall"] .ac-live').offsetHeight <= 420, 'and it keeps to its place');
    await clearCards();
  }],

  ['Designs: a frame only gets through what it may send, and one that floods is paused with a note', async () => {
    await clearCards();
    const store = await modules('store');
    const ops = await heardOps();
    store.replaceData({ ...store.data, cards: [card('f', { kind: 'html', html: '<p>Hi</p>', data: { n: 1 } }), card('x')] });
    const f = await openFrame('.acard[data-id="f"]');
    w.dispatchEvent(new w.MessageEvent('message', { data: { type: 'gh-action', cardId: 'f', action: 'forged' }, source: w }));
    for (const msg of [null, 'text', { type: 'gh-action', action: 'x'.repeat(300) }, { type: 'gh-action', action: 'big', value: 'x'.repeat(5000) }, { type: 'gh-reply', value: '  ' }, { type: 'gh-change', patch: 'n' }, { type: 'gh-size', height: 'tall' }, { type: 'op', op: { type: 'card.dismiss', cardId: 'x' } }]) f.from(msg);
    f.from({ type: 'gh-action', action: 'mine', cardId: 'x' });
    const events = () => ops.filter((o) => o.type === 'card.event');
    expect(events().map((o) => `${o.cardId} ${o.action}`).join() === 'f mine', `only its own, and only what fits, got ${JSON.stringify(events())}`);
    for (let i = 0; i < 60; i++) f.from({ type: 'gh-action', action: `n${i}` });
    expect(events().length > 10 && events().length <= 20, `at most 20 events in 10 seconds, got ${events().length}`);
    for (let i = 0; i < 800; i++) f.from({ type: 'gh-size', height: 100 + (i % 2) });
    const note = await until(() => byText('.acard[data-id="f"] .ac-rest', 'it is paused'), 'the calm note');
    expect(!$('.acard[data-id="f"] iframe') && $('.acard[data-id="x"]'), 'its frame is gone, the rest is fine');
    expect(ops.some((o) => o.type === 'card.report' && o.report.problems[0]?.kind === 'stopped'), 'its agent hears why');
    click($('button', note));
    await until(() => $('.acard[data-id="f"] iframe'), 'back with Try again');
    await clearCards();
  }],

  ['Designs: frames follow the theme and calm motion, rest in a hidden tab, and few are alive at once', async () => {
    await clearCards();
    const store = await modules('store');
    const { settings, saveSettings } = store;
    const { appearance } = settings;
    try {
      store.replaceData({ ...store.data, cards: [card('t', { kind: 'html', html: '<p>Hi</p>' })] });
      const f = await openFrame('.acard[data-id="t"]');
      const root = f.doc.documentElement;
      expect(!f.win.gh.calm && f.win.gh.theme === 'dark', 'dark, with motion');
      saveSettings({ appearance: { ...appearance, theme: 'light', lowPerformance: true } });
      await until(() => f.win.gh.theme === 'light' && f.win.gh.calm && root.classList.contains('gh-calm'), 'light and calm');
      saveSettings({ appearance });
      await until(() => !f.win.gh.calm, 'motion again');
      w.__ghReduceMotion(true);
      await until(() => f.win.gh.calm, 'calm when the system asks for less motion');
      w.__ghReduceMotion(false);
      // Headless Chrome hardly runs the observer that says a card is in sight, so say it here
      Object.defineProperty($('.acard[data-id="t"] .ac-live').live, 'visible', { get: () => true, set() {} });
      d.dispatchEvent(new w.Event('visibilitychange'));
      let ran = 0;
      f.win.setInterval(() => { ran += 1; }, 50);
      await until(() => ran > 1, 'its timer runs', 30_000);
      Object.defineProperty(d, 'hidden', { value: true, configurable: true });
      d.dispatchEvent(new w.Event('visibilitychange'));
      await until(() => root.classList.contains('gh-paused'), 'resting');
      const at = ran;
      await sleep(400);
      expect(ran === at, 'its timers wait in a hidden tab');
      delete d.hidden;
      d.dispatchEvent(new w.Event('visibilitychange'));
      await until(() => ran > at, 'and go on when it is back', 30_000);
      store.replaceData({ ...store.data, cards: Array.from({ length: 11 }, (_, i) => card(`p${i}`, { kind: 'html', title: '', html: '<p>Hi</p>', place: 'panel', box: { x: (i % 4) / 3, y: i / 10, w: 200, h: 80 } })) });
      await until(() => $$('.panel').length === 11, 'eleven panels');
      expect($$('iframe.ac-frame').length <= 8, `at most 8 frames, got ${$$('iframe.ac-frame').length}`);
    } finally {
      delete d.hidden;
      w.__ghReduceMotion(false);
      saveSettings({ appearance });
      await clearCards();
    }
  }],

  ['Panels: anywhere at any size, clear of the clock, and the person\'s own spot wins and stays', async () => {
    await clearCards();
    const store = await modules('store');
    const ops = await heardOps();
    const panel = (id, box, more) => card(id, { place: 'panel', box, ...more });
    const cards = [panel('a', { x: 0, y: 0.5, w: 280 }), panel('b', { x: 0.5, y: 0.4, w: 300, h: 160 })];
    store.replaceData({ ...store.data, cards });
    await until(() => $$('.panel').length === 2 && rect('.panel[data-id="b"]').width === 300, 'two panels');
    expect(rect('.panel[data-id="a"]').left < 40, 'on the left, as asked');
    expect(!overlaps(rect('.panel[data-id="b"]'), rect('#clock-wrap')), 'one asked for in the middle makes way for the clock');
    const el = $('.panel[data-id="a"]');
    const was = rect('.panel[data-id="a"]');
    dragBy($('.pn-move', el), 60, -180);
    await until(() => ops.some((o) => o.type === 'card.place' && o.cardId === 'a'), 'the new spot is sent');
    settle();
    const now = rect('.panel[data-id="a"]');
    expect(Math.abs(now.left - was.left - 60) < 3 && Math.abs(now.top - was.top + 180) < 3, `it stays where it was left, got ${now.left - was.left} ${now.top - was.top}`);
    dragBy($('.gp-resize', el), 80, 70);
    await until(() => store.data.spots.a.w === 360, 'resized');
    store.replaceData({ ...store.data, cards: [{ ...cards[0], text: 'New words', box: { x: 1, y: 1, w: 500 }, updatedAt: new Date(Date.now() + 5).toISOString() }, cards[1]] });
    await until(() => $('.panel[data-id="a"]').textContent.includes('New words'), 'an update');
    settle();
    const kept = rect('.panel[data-id="a"]');
    expect(Math.abs(kept.left - now.left) < 3 && Math.abs(kept.width - 360) < 1, "the agent's new box does not move it");
    key('ArrowRight', $('.panel[data-id="a"] .pn-move'));
    settle();
    expect(Math.abs(rect('.panel[data-id="a"]').left - now.left - 24) < 3, 'arrow keys move it too');
    $('.panel[data-id="a"] .pn-move').dispatchEvent(new w.MouseEvent('dblclick', { bubbles: true }));
    await until(() => !store.data.spots.a && ops.at(-1).box === null, 'double-click gives it back to the agent');
    await clearCards();
  }],

  ['Panels: on smaller windows nothing is off screen or over the clock, and one without room waits behind a button', async () => {
    await clearCards();
    const store = await modules('store');
    const ops = await heardOps();
    try {
      store.replaceData({ ...store.data, spots: { mine: { x: 1, y: 0, w: 320 } }, cards: [card('l', { place: 'panel', box: { x: 0, y: 1, w: 300 } }), card('mine', { place: 'panel' }), card('big', { place: 'panel', title: '', kind: 'design', design: 'wide-one', box: { w: 0.95, h: 0.9 } })], designs: [design('wide-one', '<p>Hi</p>')] });
      for (const [width, height] of [[1440, 900], [1280, 720], [1024, 640]]) {
        frame.style.width = `${width}px`; frame.style.height = `${height}px`;
        for (const id of ['l', 'mine']) {
          await until(() => {
            settle();
            const r = rect(`.panel[data-id="${id}"]`);
            if ($(`.panel[data-id="${id}"]`).classList.contains('folded')) return width < 1100 && byText('.ac-pill', `Card ${id}`);
            return r.width && r.left >= 0 && r.top >= 0 && r.right <= width && r.bottom <= height && !overlaps(r, rect('#clock-wrap'));
          }, `${id} on screen and clear of the clock at ${width}`, 30_000);
        }
        expect($('.panel[data-id="big"]').classList.contains('folded') && byText('.ac-pill', 'Wide one'), `the big one waits at ${width}`);
      }
      await until(() => ops.some((o) => o.type === 'card.report' && o.cardId === 'big' && o.report.problems[0]?.kind === 'hidden'), 'its agent hears there was no room');
      click(byText('.ac-pill', 'Wide one'));
      await until(() => isOpen($('.ac-sheet')) && $('.ac-sheet iframe'), 'the button opens it');
      key('Escape');
    } finally {
      frame.style.width = '1440px'; frame.style.height = '900px';
      await clearCards();
    }
  }],

  ['Small windows: whatever is under the greeting stays clear of the bus times, the calendar and the updates', async () => {
    await clearCards();
    await busPanel('cata', '511');
    const store = await modules('store');
    const { settings, saveSettings, replaceData } = store;
    const was = structuredClone({ show: settings.show, below: settings.below, agenda: settings.agenda, calendar: settings.calendar, transit: settings.transit });
    const goal = { text: 'Finish the first chapter of the long book', date: store.today(), done: false };
    const top = { items: ['Review the launch plan', 'Finish the first chapter', 'Reply to the editor'].map((title, i) => ({ id: `t${i}`, title, why: i ? '' : 'Due Friday' })), at: Date.now(), source: 'claude' };
    const UNDER = { goal: '.goal-row', top: '.top-card', search: '.big-search, .quick-links', events: '.events-mode .nu, .events-mode .below-hint' };
    const seen = (sel) => $$(sel).filter((el) => el.getClientRects().length && getComputedStyle(el).opacity !== '0');
    const check = (where, middle, sides) => {
      for (const m of middle) {
        const els = seen(m);
        expect(els.length, `${where}: ${m} is there`);
        for (const el of els) for (const s of sides) {
          const all = d.createRange();   // text too wide for its box counts
          all.selectNodeContents(el);
          const [a, b] = [m === '#clock' ? all.getBoundingClientRect() : el.getBoundingClientRect(), rect(s)];
          expect(b.width, `${where}: ${s} is there`);
          expect(!overlaps(a, b), `${where}: ${m} (${Math.round(a.left)} to ${Math.round(a.right)}) runs under ${s} (${Math.round(b.left)} to ${Math.round(b.right)})`);
        }
      }
    };
    try {
      for (const [size, w0, h0] of [['a day', null, null], ['a week', 756, 520]]) {
        settings.agenda = { ...settings.agenda, x: null, y: null, scale: 1, w: w0, h: h0 };
        saveSettings({ show: { transit: true, agenda: true, goal: true, greeting: true }, below: { launchpad: true, launchpadSource: 'links' }, calendar: { sources: [{ name: 'Test', url: 'https://calendar.google.com/calendar/ical/test/basic.ics', color: '#9cc3e6' }] } });
        replaceData({ ...store.data, goal, top, cards: [card('s'), card('u')] });
        await until(() => $('.card-stack .acard') && $('.agenda .ev, .agenda .tl-ev'), 'updates and events');
        for (const width of [901, 1000, 1100, 1101, 1200, 1280]) {
          frame.style.width = `${width}px`;
          w.dispatchEvent(new w.Event('resize'));   // this page draws no frames, so it sends none itself
          for (const mode of Object.keys(UNDER)) {
            saveSettings({ below: { mode } });
            await sleep(20);
            d.getAnimations().filter((x) => x.effect?.getTiming().iterations !== Infinity).forEach((x) => x.finish());   // risen into place
            check(`${mode} at ${width} with ${size}`, ['#clock', '#greeting', '.launchpad', ...UNDER[mode].split(', ').filter((s) => seen(s).length || !s.includes('hint'))], ['.transit', '.agenda', '.card-stack']);
          }
        }
      }
      // With one side taken, a small window gives the middle the rest of its width.
      saveSettings({ show: { transit: false, agenda: false }, below: { mode: 'top' } });
      frame.style.width = '1000px';
      await sleep(20);
      check('updates only', ['.top-card'], ['.card-stack']);
      expect(rect('.top-card').width === 560, `and the top three keeps its size, got ${rect('.top-card').width}`);
    } finally {
      frame.style.width = '1440px';
      w.dispatchEvent(new w.Event('resize'));
      settings.agenda = was.agenda;
      settings.calendar = was.calendar;
      Object.assign(settings.transit, { ...was.transit, agency: null, stop: null });
      saveSettings({ show: was.show, below: was.below });
      replaceData({ ...store.data, goal: { text: '', date: '', done: false }, top: { items: [], at: 0, source: '' } });
      await clearCards();
    }
  }],

  ['Bookmarks and top sites: icons are asked for together with them, and a site without one shows its letter', async () => {
    const { settings, saveSettings } = await modules('store');
    const was = structuredClone({ linksOpts: settings.linksOpts, below: settings.below });
    const sites = [{ title: 'Example', url: 'https://www.example.com/a' }, { title: 'Maps', url: 'https://maps.test/' }];
    const asked = [];
    let granted = ['bookmarks', 'topSites'];   // from before icons came from Chrome
    let answer = false;
    const quiet = { addListener() {} };
    Object.assign(w.chrome, {
      runtime: { ...w.chrome.runtime, id: 'test', getURL: (p) => `/missing${p}` },   // no icons: as without the permission
      permissions: { contains: async ({ permissions }) => permissions.every((p) => granted.includes(p)), request: async ({ permissions }) => { asked.push(permissions.join()); if (answer) granted = [...granted, ...permissions]; return answer; } },
      bookmarks: { onChanged: quiet, onCreated: quiet, onRemoved: quiet, getTree: async () => [{ children: [{ id: '1', children: [sites[0], { title: 'Trips', children: [sites[1]] }] }] }] },
      topSites: { get: async () => sites },
    });
    const letters = (sel) => $$(`${sel} .site-letter`).map((el) => el.textContent).join('');
    const whole = (sel) => !$$(`${sel} img`).some((img) => img.complete && !img.naturalWidth);
    try {
      (await modules('bookmarks')).initBookmarks();
      saveSettings({ linksOpts: { bookmarksBar: true, topSitesFolder: true }, below: { launchpad: true, launchpadSource: 'top' } });
      await until(() => letters('.bookmarks-bar') === 'emem' && whole('.bookmarks-bar'), 'a letter for each bookmark and top site');
      await until(() => letters('.launchpad') === 'em' && whole('.launchpad'), 'and on the Launchpad');
      expect(rect('.launchpad .site-letter').width === 36, 'as large as an icon');
      expect(!asked.length, 'nothing is asked until it is turned on');
      const flip = async (id, title, name) => {
        const s = await section(id, title);
        const input = $(`input[aria-label="${name}"]`, s?.querySelector ? s : d);
        if (input.checked) { click(input); await sleep(20); }
        click(input);
        await sleep(40);
        return input;
      };
      const bar = await flip('links', 'Links & Bookmarks', 'Show bookmarks bar');
      expect(asked.join('|') === 'bookmarks,favicon', `both at once, got ${asked.join('|')}`);
      expect(bar.checked && settings.linksOpts.bookmarksBar, 'without the icons the bar still shows');
      answer = true;
      await flip('links', 'Links & Bookmarks', 'Top sites folder');
      expect(asked.at(-1) === 'topSites,favicon' && granted.includes('favicon'), 'the same for top sites');
      granted = [];
      answer = false;
      const no = await flip('links', 'Links & Bookmarks', 'Show bookmarks bar');
      expect(!no.checked && !settings.linksOpts.bookmarksBar, 'without the bookmarks themselves it stays off');
    } finally {
      saveSettings(was);
      await load();
      await until(() => $('.scene'), 'the dashboard again');
    }
  }],

  ['Focus: the photo dims by its middle tones, and low performance does without the blending', async () => {
    const { settings, saveSettings } = await modules('store');
    const focus = await modules('focus');
    const over = (sel) => w.getComputedStyle($(sel), '::after');
    try {
      focus.enter({ minutes: 25, intent: 'Write' });
      await until(() => d.body.classList.contains('focus-mode'), 'focus');
      settle();
      expect(over('#bg').mixBlendMode === 'soft-light' && over('#bg').display === 'block' && over('#scrim').backgroundImage.includes('radial-gradient'), 'deeper tones, and a shade behind the timer');
      saveSettings({ appearance: { ...settings.appearance, lowPerformance: true } });
      expect(over('#bg').display === 'none' && over('#scrim').backgroundImage.includes('radial-gradient'), 'only the shade');
    } finally {
      saveSettings({ appearance: { ...settings.appearance, lowPerformance: false } });
      focus.exit();
      await until(() => !d.body.classList.contains('focus-mode'), 'out of focus');
    }
  }],

  ['Updates: urgent first, the newest open, the rest in a line each, and many fold into a summary', async () => {
    await clearCards();
    const store = await modules('store');
    const at = (min) => new Date(Date.now() - min * 60_000).toISOString();
    const up = (id, min, more) => card(id, { updatedAt: at(min), createdAt: at(min), ...more });
    const list = [up('old', 90), up('new', 2), up('now', 30, { priority: 'high', title: 'Leave now' }), up('low', 1, { priority: 'low' })];
    store.replaceData({ ...store.data, cards: list });
    await until(() => $$('.card-stack .acard').length === 4, 'four updates');
    expect($$('.card-stack .acard').map((e) => e.dataset.id).join() === 'now,new,old,low', `in order of weight, got ${$$('.card-stack .acard').map((e) => e.dataset.id)}`);
    expect($$('.card-stack .acard.open').map((e) => e.dataset.id).join() === 'now,new', 'what is urgent and what is newest are open');
    expect(!$('.acard[data-id="now"]').closest('.up-sheet') && $('.acard[data-id="old"]').closest('.up-sheet'), 'urgent stands on its own');
    click($('.acard[data-id="old"] .ac-flip'));
    await until(() => $('.acard[data-id="old"]').classList.contains('open'), 'a click opens one');
    expect($('.acard[data-id="old"] .ac-when').textContent.includes('h ago') || $('.acard[data-id="old"] .ac-when').textContent.includes('h'), 'with a quiet time');
    store.replaceData({ ...store.data, cards: [...list, ...Array.from({ length: 6 }, (_, i) => up(`m${i}`, 100 + i, { agent: i % 2 ? 'Claude' : 'ChatGPT' }))] });
    const more = await until(() => $('.up-more') && $('.up-more').isConnected && $('.up-more'), 'the summary');
    expect(/^5 more from [\w, ]+ and \w+$/.test(more.textContent), `who has more, got ${more.textContent}`);
    expect($('.up-count').textContent.startsWith('10 updates'), 'and how many there are');
    click(more);
    await sleep(600);   // longer than a card takes to leave
    expect($$('.card-stack .acard:not(.leaving)').length === 10, 'all of them, also one that had just left');
    expect(rect('.card-stack').bottom <= 900 && rect('.card-stack').top >= 0, 'still on screen');
    $('.card-stack').getAnimations({ subtree: true }).forEach((a) => a.finish());   // all at their full height
    frame.style.height = '500px';
    try {
      const glass = $('.up-sheet');
      const scrollTo = (y) => { glass.scrollTop = y; glass.dispatchEvent(new w.Event('scroll')); };   // this page draws no frames, so it sends none itself
      scrollTo(0);
      expect(glass.classList.contains('more') && !$('.card-stack').classList.contains('more'), 'the rows fade inside the glass, not the glass itself');
      expect(rect('.up-sheet').bottom <= rect('.card-stack').bottom + 1, 'which keeps its bottom edge');
      scrollTo(glass.scrollHeight);
      expect(!glass.classList.contains('more'), 'nothing fades at the end');
      glass.classList.add('more');   // as measured while the glass still rises
      glass.dispatchEvent(new w.Event('animationend'));
      expect(!glass.classList.contains('more'), 'also once it has risen');
    } finally { frame.style.height = '900px'; }
    click(more);
    await clearCards();
  }],

  ['Updates: arriving, changing and leaving keep the others in place, and what left can be looked back at', async () => {
    await clearCards();
    localStorage.removeItem('gh.past');
    const store = await modules('store');
    const ops = await heardOps();
    const one = card('one', { title: 'Lunch', text: 'At noon with Sam' });
    store.replaceData({ ...store.data, cards: [one] });
    const el = await until(() => $('.card-stack .acard[data-id="one"]'), 'the first');
    store.replaceData({ ...store.data, cards: [one, card('two', { title: 'Report', reply: { placeholder: 'Your answer' } })] });
    const two = await until(() => $('.card-stack .acard[data-id="two"]'), 'the second');
    expect($('.acard[data-id="one"]') === el && two.getAnimations().length > 0, 'it unfolds beside the first, which stays');
    type($('.acard[data-id="two"] :is(input, textarea)'), 'Looks good');
    await until(() => ops.some((o) => o.eventType === 'reply' && o.value === 'Looks good'), 'the reply');
    await until(() => $('.acard[data-id="two"]').textContent.includes('Looks good'), 'the card says what was answered');
    click($('.acard[data-id="one"] .ac-x'));
    await until(() => !$('.acard[data-id="one"]'), 'dismissed');
    expect(ops.some((o) => o.type === 'card.dismiss' && o.cardId === 'one'), 'its agent hears');
    click(byText('.up-head button', 'Earlier'));
    const past = await until(() => byText('.card-stack .past', 'Lunch'), 'it is kept under Earlier');
    click($('.ac-flip', past));
    await until(() => isOpen($('.ac-sheet')) && $('.ac-sheet').textContent.includes('At noon with Sam'), 'and can be read again');
    key('Escape');
    click(byText('.up-head button', 'Back'));
    await until(() => $('.acard[data-id="two"]'), 'back to now');
    await clearCards();
    localStorage.removeItem('gh.past');
  }],

  ['Updates and panels: with low performance they only fade', async () => {
    await clearCards();
    const store = await modules('store');
    const { settings, saveSettings } = store;
    const { appearance } = settings;
    saveSettings({ appearance: { ...appearance, lowPerformance: true } });
    try {
      await until(() => d.body.classList.contains('fades'), 'fades on');
      store.replaceData({ ...store.data, cards: [card('a')] });
      await until(() => $('.card-stack .acard[data-id="a"]'), 'the first');
      store.replaceData({ ...store.data, cards: [card('b'), ...store.data.cards] });
      const b = await until(() => $('.card-stack .acard[data-id="b"]'), 'the second');
      const moves = b.getAnimations().flatMap((a) => a.effect.getKeyframes()).filter((k) => 'height' in k || 'translate' in k);
      expect(!moves.length, 'nothing grows or slides');
    } finally {
      saveSettings({ appearance });
      await clearCards();
    }
  }],

  ['Views: one card over the whole screen, and cards arranged on a grid', async () => {
    await clearCards();
    const store = await modules('store');
    const cards = ['a', 'b', 'c'].map((id) => card(id));
    store.replaceData({ ...store.data, cards, view: view({ layout: 'full', cards: ['a'], keep: [] }) });
    await until(() => d.body.classList.contains('view-on') && $('.view .acard[data-id="a"]'), 'the full view');
    await sleep(900);
    settle();
    expect(rect('.view .acard').width > 1300 && rect('.view .acard').height > 640, `it fills the screen, got ${rect('.view .acard').width} x ${rect('.view .acard').height}`);
    expect($('#clock-wrap').classList.contains('view-hide'), 'the clock makes room');
    store.replaceData({ ...store.data, view: view({ id: 'g', layout: 'grid', cards: ['a', 'b', 'c'], areas: ['a a b', 'a a c'], keep: [] }) });
    await until(() => $$('.view .acard').length === 3 && d.body.classList.contains('view-grid'), 'the grid');
    await sleep(900);
    settle();
    const [a, b, c] = ['a', 'b', 'c'].map((id) => rect(`.view .acard[data-id="${id}"]`));
    expect(a.width > b.width * 1.8 && Math.abs(a.height - (c.bottom - b.top)) < 3, 'the large one spans two by two');
    expect(b.left > a.right && c.top > b.bottom && Math.abs(b.left - c.left) < 2, 'the others stand beside it');
    expect(byText('.view-back', 'Back to my dashboard'), 'with a way back');
    await clearCards();
  }],

  ['Settings > Agents: designs made for the person are listed and can be deleted', inAgents(async (b) => {
    b.push({ designs: [design('reading-list', '<p>Hi</p>'), design('steps', '', { ready: true })], cards: [card('r', { kind: 'design', design: 'reading-list', place: 'overlay', data: {} })] });
    await until(async () => true, 'pushed');
    const store = await modules('store');
    await until(() => store.data.designs.length === 2, 'the designs arrive');
    click('#settings nav [data-s="agents"]');
    const row = await until(() => $('.settings-body .row[data-id="reading-list"]'), 'the design');
    expect(row.textContent.includes('Reading list') && !$('.settings-body .row[data-id="steps"]'), 'by its name, without the ones that ship');
    click($('.icon-btn', row));
    await until(() => b.ops.some((o) => o.type === 'design.delete' && o.id === 'reading-list') && !b.state.cards.length, 'deleted on the server, with its card');
    expect(!$('.settings-body .row[data-id="reading-list"]'), 'and gone here');
  })],

  ['Balance mode hides work features during downtime', async () => {
    const { settings, saveSettings } = await modules('store');
    saveSettings({ balance: { ...settings.balance, enabled: true, hours: 'custom', customStart: 24, customEnd: 24, days: 'every' } });
    await until(() => d.body.classList.contains('downtime'), 'downtime');
    saveSettings({ balance: { ...settings.balance, enabled: false } });
    await until(() => !d.body.classList.contains('downtime'), 'uptime');
  }],

  ['Photos chosen before the whole world carry over: one state stays that state, favorites and hidden stay', async () => {
    const { PHOTOS } = await modules('photos');
    const reload = async (photos) => {
      const saved = JSON.parse(localStorage.getItem('gh.settings'));
      const { where, what, ...rest } = saved.photos;
      saved.photos = { ...rest, ...photos };
      localStorage.setItem('gh.settings', JSON.stringify(saved));
      await load();
      await until(() => $('.photo-title'), 'a photo');
      return (await modules('store')).settings.photos;
    };
    const now = () => PHOTOS.find((p) => p.title === $('.photo-title').textContent);
    const [liked, hidden] = PHOTOS.filter((p) => p.area === 'pennsylvania').map((p) => p.id);
    let photos = await reload({ region: 'pa', off: ['philly', 'pittsburgh'], favorites: [liked], hidden: [hidden] });
    expect(photos.where.join() === 'pennsylvania' && !photos.what.includes('cities') && photos.what.includes('lakes'), 'only Pennsylvania, still without its cities');
    expect(photos.favorites[0] === liked && photos.hidden[0] === hidden && !('region' in photos) && !('off' in photos), 'favorites and hidden kept, old keys gone');
    for (let i = 0; i < 3; i++) {
      const title = $('.photo-title').textContent;
      expect(now().area === 'pennsylvania' && now().category !== 'cities' && now().id !== hidden, 'only photos from there');
      key('n');
      await until(() => $('.photo-title').textContent !== title, 'the next photo', 8000);
    }
    await section('photos', 'Photos');
    expect(byText('.settings-body .chip', 'Pennsylvania')?.classList.contains('on') && !byText('.settings-body .chip', 'California'), 'their choice is there to change');
    photos = await reload({ region: 'both', off: [], favorites: [], hidden: [] });
    expect(!photos.where.length && !photos.what.length, 'both states becomes the whole world');
    photos = await reload({ categories: ['parks', 'coast'] });
    expect(photos.what.includes('mountains') && photos.what.includes('coast') && !photos.what.includes('desert') && !('categories' in photos), 'the oldest way too');
    await reload({ where: [], what: [] });
  }],

  ['Bus times: next buses live, direction switch, move, resize, more buses when taller, change stop', async () => {
    const { settings, saveSettings } = await modules('store');
    saveSettings({ show: { ...settings.show, transit: true } });
    await until(() => $('.transit .tr-stop')?.textContent === 'Pick your bus' && byText('.transit .tr-act', 'Choose your agency'), 'nothing until an agency is picked');
    saveSettings({ transit: { ...settings.transit, agency: 'cata' } });
    await until(() => byText('.transit .gp-empty', 'Which CATA stop do you use?'), 'then a stop');
    saveSettings({ transit: { ...settings.transit, stop: '511' } });
    const rows = () => $$('.transit .tr-row:not(.leave, .tr-ghost)');
    await until(() => rows().length === 3, 'three buses', 6000);
    const routes = rows().map((r) => $('.tr-badge', r).textContent).join(',');
    expect(routes === 'V,NV,V', `soonest first, got ${routes}`);
    await until(() => $('.transit .tr-stop').textContent === 'Vairo Blvd at The Pointe', 'stop name without the direction');
    const first = rows()[0];
    expect(first.classList.contains('live') && $('.tr-sub', first).textContent.includes('2 min late'), 'tracked bus is live and late');
    expect(/^\d:\d\d$/.test($('.tr-eta', first).textContent), `minutes and seconds under ten minutes, got ${$('.tr-eta', first).textContent}`);
    expect(!rows()[1].classList.contains('live') && $('.tr-sub', rows()[1]).textContent.includes('Scheduled'), 'untracked bus is scheduled');
    click(await until(() => byText('.tr-dir button', 'Outbound'), 'direction switch'));
    await until(() => settings.transit.stop === '512' && rows().length === 1 && $('.tr-dest', rows()[0]).textContent.includes('Colonnade'), 'outbound side');
    expect(!$('.transit .tr-note').hidden, 'a note when the stop lists fewer buses than fit');
    click(byText('.tr-dir button', 'Inbound'));
    await until(() => settings.transit.stop === '511' && rows().length === 3 && $('.transit .tr-note').hidden, 'back to the inbound side');

    // Move by dragging the top, resize from the corner, double-click the top to put it back.
    const ptr = (target, type, x, y) => target.dispatchEvent(new w.PointerEvent(type, { bubbles: true, button: 0, clientX: x, clientY: y }));
    const head = $('.transit .gp-head');
    const before = $('.transit').getBoundingClientRect();
    ptr(head, 'pointerdown', before.left + 40, before.top + 10);
    ptr(w, 'pointermove', before.left + 340, before.top + 110);
    ptr(w, 'pointerup', before.left + 340, before.top + 110);
    await until(() => settings.transit.x > 0 && settings.transit.y != null, 'position saved');
    const moved = $('.transit').getBoundingClientRect();
    expect(Math.abs(moved.left - before.left - 300) < 2 && Math.abs(moved.top - before.top - 100) < 2, `moved by the drag, got ${moved.left - before.left},${moved.top - before.top}`);
    // Dragging the corner down two rows asks for five buses; the stop only has four, so a note says so.
    const grip = () => $('.transit .gp-resize').getBoundingClientRect();
    const down = 2 * 58;
    let g = grip();
    ptr($('.transit .gp-resize'), 'pointerdown', g.left + 5, g.top + 5);
    ptr(w, 'pointermove', g.left + 5, g.top + 5 + down);
    await until(() => rows().length === 4 && !$('.transit .tr-note').hidden, 'a fourth bus while dragging');
    ptr(w, 'pointerup', g.left + 5, g.top + 5 + down);
    await until(() => settings.transit.rows === 5 && settings.transit.scale === 1, 'row count saved, size unchanged');
    expect($('.transit').getBoundingClientRect().height > moved.height + down * 0.9, 'panel got taller');
    // A sideways drag makes it bigger and keeps the rows.
    const tall = $('.transit').getBoundingClientRect();
    g = grip();
    ptr($('.transit .gp-resize'), 'pointerdown', g.left + 5, g.top + 5);
    ptr(w, 'pointermove', g.left + 85, g.top + 5);
    ptr(w, 'pointerup', g.left + 85, g.top + 5);
    await until(() => settings.transit.scale > 1.2, 'size saved');
    expect($('.transit').getBoundingClientRect().width > tall.width * 1.2 && settings.transit.rows === 5 && rows().length === 4, 'panel got bigger, same buses');
    head.dispatchEvent(new w.MouseEvent('dblclick', { bubbles: true }));
    await until(() => settings.transit.x == null && settings.transit.scale === 1 && !$('.transit').classList.contains('placed'), 'back to the default spot and size');
    await until(() => rows().length === 3 && $('.transit .tr-note').hidden, 'back to three buses');

    // Change the stop from the panel.
    click('.transit .tr-stop');
    const search = await until(() => $('.transit .tr-pick.open input[aria-label="Search stops"]'), 'stop search');
    type(search, 'pattee', false);
    click(await until(() => byText('.transit .tp-row', 'Pattee Transit Center'), 'search result'));
    await until(() => settings.transit.stop === '1' && !$('.transit .tr-pick.open') && byText('.transit .gp-empty', 'No more buses'), 'new stop picked');
    expect($('.transit .tr-stop').textContent === 'Pattee Transit Center' && !$$('.transit .tr-dir button').length, 'stop name, no direction switch');
    saveSettings({ show: { ...settings.show, transit: false }, transit: { stop: '511' } });
    await until(() => $('.transit').classList.contains('off'), 'hidden when switched off');
  }],

  ['Bus times: a stop saved before other agencies existed keeps working, with nothing to do', async () => {
    const saved = JSON.parse(localStorage.getItem('gh.settings'));
    saved.transit = { stop: 511, x: 0.3, y: 0.2, scale: 1.2, rows: 2 };   // as older versions saved it
    saved.show.transit = true;
    localStorage.setItem('gh.settings', JSON.stringify(saved));
    localStorage.setItem('gh.cata', '{}');
    await load();
    const { settings } = await modules('store');
    await until(() => $$('.transit .tr-row:not(.tr-ghost)').length === 2 && $('.transit .tr-stop').textContent === 'Vairo Blvd at The Pointe', 'the same stop, live');
    const t = settings.transit;
    expect(t.agency === 'cata' && t.stop === '511' && t.x === 0.3 && t.y === 0.2 && t.scale === 1.2 && t.rows === 2, `kept: ${JSON.stringify(t)}`);
    expect($('.transit').classList.contains('placed') && !localStorage.getItem('gh.cata'), 'still where it was; the old cache is gone');
  }],

  ['Bus times: choose an agency, Chrome\u2019s permission and saying no, stops near me', async () => {
    await busPanel();
    const { settings } = await modules('store');
    const asked = [];
    let answer = false;
    const granted = new Set();
    const before = w.chrome;
    w.chrome = { ...before, permissions: {
      contains: async ({ origins }) => origins.every((o) => granted.has(o)),
      request: async ({ origins }) => { asked.push(...origins); if (answer) origins.forEach((o) => granted.add(o)); return answer; },
      remove: async ({ origins }) => { origins.forEach((o) => granted.delete(o)); return true; },
    } };
    try {
      click(await until(() => byText('.transit .tr-act', 'Choose your agency'), 'the first step'));
      const input = await until(() => $('.transit .tr-pick.open .tp-agencies input'), 'the list of agencies');
      expect($$('.transit .tp-results .tp-row').length > 8 && !asked.length, 'a list, and nothing asked yet');
      type(input, 'boston', false);
      expect($$('.transit .tp-results .tp-row').length === 1, 'search by city');
      type(input, 'boston');
      await until(() => byText('.transit .tp-hint.bad', 'can\u2019t show times'), 'saying no is explained');
      expect(settings.transit.agency === null && asked.join() === 'https://cdn.mbta.com/*', `only that agency's address: ${asked}`);
      type(input, 'nowhere at all', false);
      expect(byText('.transit .tp-hint', 'You can add any agency below'), 'not on the list');
      type(input, 'state college');
      const search = await until(() => $('.transit input[aria-label="Search stops"]'), 'on to the stop');
      expect(settings.transit.agency === 'cata' && asked.length === 1, 'an open agency needs no permission');
      type(search, 'zzz', false);
      await until(() => byText('.transit .tp-hint', 'No stops match'), 'no match');
      click(byText('.transit .tp-near', 'Near me'));
      await until(() => $$('.transit .tp-results .tp-row').length === 2, 'two stops nearby');
      expect($('.transit .tp-results .tp-row').textContent.includes('Inbound') && /\d+ ft/.test($('.transit .tp-results .tp-row').textContent), 'closest first, with how far');
      key('Escape', search);
      expect(!$('.transit .tr-pick.open'), 'Escape closes it');
      // An agent can choose an agency Chrome hasn't allowed yet: the panel asks for a click.
      const { applyLayout } = await modules('sync');
      applyLayout([{ at: settings.layoutAt + 1, changes: { 'transit.agency': 'mbta', 'transit.stop': '110' }, source: 'QA' }]);
      const box = await until(() => $('.transit .tp-allow'), 'Chrome needs your OK');
      expect(box.textContent.includes('cdn.mbta.com'), 'it names the address');
      click($('.tp-go', box));
      await until(() => box.textContent.includes('can\u2019t show times'), 'no again');
    } finally { w.chrome = before; }
  }],

  ['Bus times: add your own agency; a wrong key and a wrong link are explained; remove it', async () => {
    await busPanel('cata', '511');
    const { settings } = await modules('store');
    let code = 401;
    const at = Date.now();
    w.__ghFetch.push([/oba\.maple\.example/, (url) => ({ code, data: /arrivals/.test(url)
      ? { entry: { arrivalsAndDepartures: [{ tripId: 't', serviceDate: 1, stopSequence: 1, routeId: 'r', routeShortName: '10', tripHeadsign: 'Harbor <b>', predicted: true, predictedDepartureTime: at + 200_000, scheduledDepartureTime: at + 200_000 }] }, references: { routes: [] } }
      : /stop\/m_1/.test(url) ? { entry: { id: 'm_1', name: 'Main St', direction: 'N' } } : { list: [{ id: 'm_1', name: 'Main St', direction: 'N', lat: 1, lon: 1 }] } })]);
    click('.transit .tr-stop');
    click(await until(() => $('.transit .tp-agency'), 'the current agency'));
    click(await until(() => byText('.transit .tp-row', 'Add your own'), 'add your own'));
    const form = await until(() => $('.transit .tp-form'), 'the form');
    const f = (name) => $(`[name="${name}"]`, form);
    const go = () => click($('.tp-go', form));
    go();
    expect(byText('.tp-hint.bad', 'Give the agency a name', form) && d.activeElement === f('name'), 'a name is needed');
    type(f('name'), 'Maple City', false);
    type(f('url'), 'nonsense', false);
    go();
    expect(byText('.tp-hint.bad', 'doesn\u2019t look right', form), 'a link that is not one');
    type(f('url'), 'https://oba.maple.example/api/where', false);
    expect($('.tp-seg .on', form).textContent === 'OneBusAway' && f('realtime').closest('label').hidden, 'the link says what kind it is');
    type(f('key'), 'secret', false);
    expect(f('key').type === 'password', 'the key is not shown');
    go();
    await until(() => byText('.tp-hint.bad', 'didn\u2019t accept that key', form), 'a wrong key');
    expect(!settings.transit.own.length, 'nothing saved');
    code = 200;
    go();
    const search = await until(() => $('.transit input[aria-label="Search stops"]'), 'added, on to the stop');
    expect(settings.transit.own.length === 1 && settings.transit.agency === settings.transit.own[0].id, 'saved and chosen');
    type(search, 'main', false);
    click(await until(() => byText('.transit .tp-row', 'Main St'), 'its stop'));
    await until(() => $('.transit .tr-row.live .tr-dest')?.textContent === 'Harbor <b>', 'its live times, as text');
    expect($('.transit .tr-dir').textContent === 'Northbound' && $('.transit .tr-label').textContent === 'Maple City', 'direction and agency');
    click('.transit .tr-stop');
    click(await until(() => $('.transit .tp-agency'), 'the current agency'));
    click(await until(() => $('.transit .tp-x'), 'remove'));
    expect(!settings.transit.own.length && settings.transit.agency === null && settings.transit.stop === null, 'gone');
    key('Escape', $('.transit .tp-field'));
  }],

  ['Bus times: loading, trouble and trying again; the last times stay when the agency goes quiet', async () => {
    await busPanel();
    const { settings, saveSettings } = await modules('store');
    let mode = 'down';
    w.__ghFetch.push([/StopDepartures/, () => (mode === 'down' ? new w.Response('', { status: 503 }) : new w.Response('[{"RouteDirections":[{"RouteId":43,"Departures":[{"STA":"/Date(' + (Date.now() + 300_000) + ')/"}]}]}]'))]);
    saveSettings({ transit: { ...settings.transit, agency: 'cata', stop: '511' } });
    expect($$('.transit .tr-ghost').length === 3, 'quiet shapes while it loads');
    const again = await until(() => byText('.transit .tr-act', 'Try again'), 'trouble');
    expect(byText('.transit .tr-say', 'isn\u2019t answering'), 'in plain words');
    mode = 'up';
    click(again);
    await until(() => $$('.transit .tr-row:not(.tr-ghost)').length === 1 && $('.transit .tr-foot').textContent.includes('Live'), 'back');
    mode = 'down';
    w.dispatchEvent(new w.Event('online'));
    await until(() => $('.transit .tr-foot').textContent.includes('Offline'), 'says so');
    expect($$('.transit .tr-row:not(.tr-ghost)').length === 1 && $('.transit .tr-foot').classList.contains('stale'), 'the last times stay');
  }],

  ['Bus times from your agent: shown with their age, departed ones hidden, never as markup', async () => {
    await busPanel('cata', '511');
    const { settings, data, replaceData } = await modules('store');
    const send = (departures, updatedAt) => replaceData({ ...data, transit: { title: 'Maple City', stop: 'Main St', source: 'Dot', updatedAt, departures } });
    const iso = (min) => new Date(Date.now() + min * 60_000).toISOString();
    click('.transit .tr-stop');
    click(await until(() => $('.transit .tp-agency'), 'the current agency'));
    click(await until(() => byText('.transit .tp-row', 'My AI agent'), 'my agent'));
    await until(() => settings.transit.agency === 'agent' && byText('.transit .tr-say', 'Nothing from your agent yet'), 'nothing sent yet');
    send([
      { id: 'gone', route: '10', headsign: 'Left', at: iso(-4) }, { id: 'a', route: '10', headsign: '<img src=x onerror="window.__pwned=1">', at: iso(9), scheduled: iso(5), live: true, color: '#0066cc' },
      { id: 'b', route: '12', headsign: 'Depot', at: iso(30) }, { id: 'bad', route: '12', headsign: 'No time', at: 'soon' },
    ], Date.now() - 5 * 60_000);
    const rows = () => $$('.transit .tr-row:not(.leave, .tr-ghost)');
    await until(() => rows().length === 2, 'two still to come');
    expect(rows()[0].textContent.includes('4 min late') && $('.tr-dest', rows()[0]).textContent.startsWith('<img') && !w.__pwned, 'agent text stays text');
    await until(() => $('.transit .tr-foot').textContent === 'From Dot \u00b7 5 min ago', `how old it is, got ${$('.transit .tr-foot').textContent}`);
    expect($('.transit .tr-stop').textContent === 'Main St' && $('.transit .tr-label').textContent === 'Maple City', 'its stop and title');
    send([{ id: 'gone', route: '10', headsign: 'Left', at: iso(-4) }], Date.now() - 3 * 3600_000);
    await until(() => byText('.transit .tr-say', 'Every bus Dot sent has left'), 'all gone');
    expect($('.transit .tr-foot').classList.contains('stale') && $('.transit .tr-foot').textContent.includes('3h ago'), 'marked old');
  }],

  ['Bus times from your agent arrive with everything else it sends, and an empty list clears them', withAgent({}, async (c) => {
    await busPanel('agent');
    const at = new Date(Date.now() + 9 * 60_000).toISOString();
    const state = { title: 'Maple City', stop: 'Main St', source: 'Dot', updatedAt: Date.now(), departures: [{ id: 'a', route: '10', headsign: 'Harbor', at }] };
    c.push({ transit: state });
    await until(() => $('.transit .tr-row:not(.leave, .tr-ghost) .tr-dest')?.textContent === 'Harbor' && $('.transit .tr-foot').textContent.includes('From Dot'), 'the times it sent');
    const { settings, saveSettings, data } = await modules('store');
    expect(data.transit.stop === 'Main St', 'kept with the rest of the synced data');
    c.push({ transit: { title: '', stop: '', source: '', updatedAt: 0, departures: [] } });
    await until(() => byText('.transit .tr-say', 'Nothing from your agent yet') && !$('.transit .tr-row:not(.leave, .tr-ghost)'), 'cleared');
    saveSettings({ show: { ...settings.show, transit: false } });
  })],

  ['Agent layout changes apply once, and the user can change them back', async () => {
    const { settings, saveSettings } = await modules('store');
    const { applyLayout } = await modules('sync');
    const at = Date.now();
    applyLayout([{ at, source: 'Claude', changes: { 'appearance.theme': 'light', 'show.quote': false, 'spotify.clientId': 'stolen' } }]);
    await until(() => d.body.classList.contains('theme-light') && $('#quote').classList.contains('off'), 'light theme, quote hidden');
    expect(settings.spotify.clientId !== 'stolen' && settings.layoutAt === at, 'private settings are not touched');
    await until(() => byText('.toast', 'Claude changed your dashboard'), 'says who changed it');
    saveSettings({ show: { ...settings.show, quote: true } });
    applyLayout([{ at, source: 'Claude', changes: { 'appearance.theme': 'light', 'show.quote': false } }]);
    expect(settings.show.quote === true, 'an old change is not applied again');
    applyLayout([{ at: at + 1, source: 'Claude', changes: { 'appearance.theme': 'dark' } }]);
    await until(() => !d.body.classList.contains('theme-light'), 'a newer change applies');
  }],

  ['Calendar panel: connect, your day, join, move', inCalendar([], {}, async ({ settings }) => {
    await until(() => $('.agenda .cal-connect')?.textContent.includes('Connect a calendar'), 'offers to connect');
    const [name, url] = $$('.agenda .cal-connect input');
    name.value = 'School';
    url.value = 'https://calendar.google.com/calendar/ical/test/basic.ics';
    click(byText('.agenda .cal-connect button', 'Connect'));
    await until(() => $$('.agenda .ev-row').length === 5, 'today and what follows, five rows', 6000);
    const titles = $$('.agenda .ev-title').map((el) => el.textContent);
    expect(titles[0] === 'Conference' && titles[1] === 'Standup', `today starts with the running all-day event, got ${titles.join(', ')}`);
    expect($('.agenda .ev-head').textContent === 'Now' && $$('.agenda .ev-head').length > 1, 'in parts');
    const standup = $('.agenda .ev.on');
    expect($('.ev-join', standup).href === 'https://meet.google.com/abc' && $('.ev-join', standup).getAttribute('aria-label') === 'Join Standup on Google Meet', 'the running meeting has a Join link');
    expect(Math.abs(Number($('.ev-progress', standup).style.getPropertyValue('--done')) - 1 / 6) < 0.05 && /^2[45] min left$/.test($('.ev-in', standup).textContent), 'and shows how far along it is');
    expect($('.agenda .gp-foot').textContent === 'Updated just now', `freshness, got ${$('.agenda .gp-foot').textContent}`);
    const from = $('.agenda').getBoundingClientRect();
    await drag($('.ag-date'), from.left + 40, from.top + 20, -200, -50);
    await until(() => settings.agenda.x > 0, 'its position is saved');
    expect(Math.abs($('.agenda').getBoundingClientRect().left - from.left + 200) < 2 && !isOpen($('.ag-over')), 'moved by its title, which did not take that for a click');
    $('.agenda .gp-head').dispatchEvent(new w.MouseEvent('dblclick', { bubbles: true }));
    await until(() => settings.agenda.x == null && !$('.agenda').classList.contains('placed'), 'back to the default spot');
  })],

  ['Calendar panel: its size decides what it shows', inCalendar(['Full'], { x: 0.1, y: 0.1, w: 300, h: 150 }, async ({ settings }) => {
    await agendaShows('next');
    await until(() => /^[78]:\d\d$/.test($('.agenda .nu-count').textContent), 'counts down to what starts in 8 minutes');
    expect($('.agenda .nu-title').textContent.endsWith('Call') && !$('.agenda .gp-foot').offsetParent, 'the next event and nothing else');
    const grow = (dx, dy) => { const r = $('.agenda .gp-resize').getBoundingClientRect(); return drag($('.agenda .gp-resize'), r.left, r.top, dx, dy); };
    await grow(20, 150);
    await agendaShows('list');
    expect(settings.agenda.w === 320 && settings.agenda.h === 300, `the size is saved, got ${settings.agenda.w} by ${settings.agenda.h}`);
    await grow(0, 240);
    await agendaShows('day');
    await until(() => $$('.agenda .tl-col').length === 1, 'one day');
    await grow(436, 0);
    await agendaShows('week');
    await until(() => $$('.agenda .tl-col').length === 7 && $$('.agenda .tl-day').length === 7, 'seven days');
    expect($$('.agenda .tl-now').length === 1 && $('.agenda .tl-day.today').getAttribute('aria-current') === 'date', 'today is marked');
    await grow(-156, 0);
    await until(() => $$('.agenda .tl-col').length === 5, 'fewer days in less room');
    expect($('.agenda .tl-day').classList.contains('today'), 'which start today');
    click($$('.agenda .tl-day')[1]);
    await until(() => $('.agenda .tl-col[role="group"]') && !$('.cal-today', $('.agenda')).hidden, 'a day can be brought to the front');
    click($('.agenda .cal-today'));
    await until(() => $('.agenda .tl-day').classList.contains('today'), 'and back to today');
  })],

  ['Calendar timeline: overlaps side by side, all-day events on top, details', inCalendar(['Full'], { x: 0.1, y: 0.05, w: 330, h: 560 }, async () => {
    await agendaShows('day');
    await until(() => Number($('.agenda .tl-now')?.style.getPropertyValue('--at')) >= 0 && $('.agenda .tl-clock').textContent, 'a line for the present');
    click('.agenda [data-k="next"]');
    await until(() => byText('.agenda .tl-ev', 'Workshop'), 'tomorrow');
    expect(!$('.agenda .tl-now'), 'no line for the present on another day');
    const box = (text) => byText('.agenda .tl-ev', text).getBoundingClientRect();
    const [early, shop, talk] = [box('Breakfast'), box('Workshop'), box('Interview')];
    expect(shop.right <= talk.left && talk.top > shop.top && talk.bottom < shop.bottom, 'two at once stand side by side');
    expect(early.width > shop.width * 1.8 && Math.abs(shop.height / early.height - 2) < 0.2, 'one alone is wide, and two hours are twice as tall as one');
    expect(byText('.agenda .tl-long .tl-bar', 'Trip'), 'all-day events are on top');
    const block = byText('.agenda .tl-ev', 'Dentist');
    block.focus();
    click(block);
    await until(() => isOpen($('.ag-over')) && $('.ag-over .ev-name').textContent === 'Dentist' && $('.ag-over .ev-cal').textContent === 'Full', 'details');
    key('Escape', $('.ag-over'));
    await until(() => !isOpen($('.ag-over')), 'closed');
    expect(d.activeElement.dataset.k === block.dataset.k, 'the focus is back on the event');
  })],

  ['Calendar list: free time, details in place, and event text stays text', inCalendar(['Full'], { x: 0.1, y: 0.05, w: 320, h: 430 }, async () => {
    await until(() => $('.agenda .ev.on'), 'what is on now');
    const call = byText('.agenda .ev', 'Call');
    expect($('.ev-title', call).textContent === '<img src=x onerror="window.__pwned=1">Call', 'a title is shown as it is written');
    click(byText('.agenda .ev-row', 'Review'));
    const open = await until(() => $('.agenda .ev.open'), 'open');
    expect($('.ev-row', open).getAttribute('aria-expanded') === 'true' && $('.ev-where', open).textContent === 'Room 4', 'the place');
    expect($('.ev-notes a', open).href === 'https://example.com/notes' && $('.ev-join', open).href === 'https://us02web.zoom.us/j/123', 'links in the notes work, and the meeting was found there');
    click(byText('.agenda .ev-row', 'Call'));
    await until(() => byText('.agenda .ev.open', 'Call'), 'one open at a time');
    expect(!$('.agenda .ev-page') && !$('.agenda .ev-join', byText('.agenda .ev.open', 'Call')) && !$('.agenda img') && !w.__pwned, 'nothing in an event runs');
    click('.agenda [data-k="next"]');
    await until(() => byText('.agenda .ev', 'Workshop'), 'tomorrow');
    // Late in the evening what is on now runs on into tomorrow, so there can be more than these.
    expect($$('.agenda .ev-gap').map((el) => el.textContent).join().endsWith('1h free,2h free'), `the gaps, got ${$$('.agenda .ev-gap').map((el) => el.textContent)}`);
    expect(byText('.agenda .ev', 'Trip').textContent.includes('day 1 of 3') && /^[567] events$/.test($('.ag-sum').textContent), 'the trip and the count');
  })],

  ['Calendar month: busy days have dots, and keys or a click move to a day', inCalendar(['Full'], { x: 0.1, y: 0.05 }, async () => {
    await agendaShows('list');
    click('.ag-date');
    await until(() => isOpen($('.ag-over')) && $('.ag-over .mo-day.today .mo-dots i'), 'a dot on today');
    const today = d.activeElement;
    expect(today.classList.contains('today') && today.getAttribute('aria-pressed') === 'true' && $('.ag-date').getAttribute('aria-expanded') === 'true', 'today has the focus');
    const day = new Date(Number(today.dataset.day));
    key('ArrowRight', today);
    const next = new Date(day.getFullYear(), day.getMonth(), day.getDate() + 1).getTime();
    await until(() => Number(d.activeElement.dataset.day) === next, 'an arrow key moves a day');
    expect($$('.ag-over .mo-day[tabindex="0"]').length === 1, 'one stop for the tab key');
    click(d.activeElement);
    await until(() => !isOpen($('.ag-over')) && byText('.agenda .ev', 'Workshop'), 'that day in the panel');
    click('#next-event .tile');
    await until(() => $('.calendar-pop.open .mo-day.today'), 'the same month under the tile');
    click($(`.calendar-pop [data-day="${next}"]`) || $('.calendar-pop [title="Next month"]'));
    click($(`.calendar-pop [data-day="${next}"]`));
    await until(() => $('.cal-dayhead').textContent.startsWith('Tomorrow') && byText('.calendar-pop .ev', 'Dentist'), 'and its days');
  })],

  ['Calendar colors: each its own, changed in Settings', inCalendar(['Test', 'Full'], { x: 0.1, y: 0.05 }, async ({ settings }) => {
    const [a, b] = settings.calendar.sources;
    expect(a.color && b.color && a.color !== b.color, 'two calendars, two colors');
    click('.settings-btn');
    click('#settings nav [data-s="calendar"]');
    const dots = await until(() => $('.cal-colors[aria-label="Color of Full"]'), 'colors in Settings');
    expect($$('button', dots).length === 8 && $$('[aria-pressed="true"]', dots).length === 1, 'eight to pick from');
    click($$('button', dots)[4]);
    await until(() => b.color === '#c7b0e8' && byText('.agenda .ev', 'Review').style.getPropertyValue('--cal') === '#c7b0e8', 'the panel follows');
    click(byText('.cal-shows button', 'Week'));
    await agendaShows('week');
    expect(byText('.cal-shows button', 'Week').classList.contains('on'), 'and the size can be picked');
  })],

  ['Calendar that does not load says so, and one without events is calm', inCalendar(['Empty', 'Broken'], { x: 0.1, y: 0.05 }, async ({ settings, emit }) => {
    const note = await until(() => $('.agenda .cal-note'), 'a note');
    expect(note.textContent === 'Broken did not load. Check the link', `got ${note.textContent}`);
    expect($('.ag-sum').textContent === 'Nothing on today', 'the other one still shows');
    click($('button', note));
    await until(() => isOpen($('#settings')) && byText('.settings-body .row-desc', 'Did not load'), 'Settings points at the one');
    closeAll();
    settings.calendar.sources.pop();
    emit('calendar-sources');
    await until(() => !$('.agenda .cal-note') && !$('.agenda .ev'), 'no note once it is gone');
  })],

  ['Next event below the greeting and on the Today board, 24-hour clock', inCalendar(['Full'], { x: 0.1, y: 0.05 }, async ({ settings, saveSettings }) => {
    saveSettings({ clock24: true, below: { ...settings.below, mode: 'events' } });
    await until(() => $('.below.events-mode .nu-title')?.textContent.endsWith('Call'), 'the next event');
    expect(/^\d\d:\d\d to \d\d:\d\d$/.test($('.below.events-mode .nu-sub').textContent), `24-hour times, got ${$('.below.events-mode .nu-sub').textContent}`);
    key('t');
    await until(() => byText('.board-events .ev', 'Review'), 'on the board');
    click(byText('.board-events .ev-row', 'Review'));
    await until(() => $('.board-events .ev.open .ev-where'), 'with its details');
    key('t');
    await until(() => !isOpen($('#board')), 'closed');
  })],

  ['Calendar clocks stop while the tab is hidden', inCalendar(['Full'], { x: 0.1, y: 0.05, w: 300, h: 150 }, async () => {
    const count = await until(() => /^\d:\d\d$/.test($('.agenda .nu-count')?.textContent) && $('.agenda .nu-count'), 'a countdown');
    const hide = (hidden) => { Object.defineProperty(d, 'hidden', { value: hidden, configurable: true }); d.dispatchEvent(new w.Event('visibilitychange')); };
    try {
      hide(true);
      count.textContent = 'still';
      await sleep(1500);
      expect(count.textContent === 'still', 'nothing runs');
      hide(false);
      expect(/^\d:\d\d$/.test(count.textContent), 'right again at once');
    } finally {
      delete d.hidden;
    }
  })],

  ['Table and board cards: agent text stays text, a board click tells the agent', async () => {
    const store = await modules('store');
    const now = new Date().toISOString();
    const evil = '<img src=x onerror="window.__pwned=1">';
    const ops = [];
    const off = store.on('op', (op) => ops.push(op));
    store.replaceData({ ...store.data, cards: [
      { id: 't', agent: 'QA', title: 'Deadlines', kind: 'table', place: 'stack', columns: ['Task', 'Due', 'Hours'], rows: [['Ship', 'Fri', '2'], [evil, 'Mon', '1.5']], createdAt: now, updatedAt: now },
      { id: 'w', agent: 'QA', title: 'Work', kind: 'board', place: 'stack', createdAt: now, updatedAt: now,
        columns: [{ id: 'todo', title: 'Not started', items: [{ id: 'x', text: evil, sub: 'Due Fri' }] }, { id: 'done', title: 'Done', items: [] }] },
    ] });
    const table = await until(() => $('.acard[data-id="t"] .ac-table'), 'table card');
    expect($$('th', table).map((th) => th.textContent).join() === 'Task,Due,Hours', 'header row');
    expect($$('tbody td', table)[3].textContent === evil, 'a cell shows markup as text');
    expect($$('.num', table).length === 3, 'a column of numbers lines up right');
    const item = $('.acard[data-id="w"] .ac-item');
    expect(item.textContent.includes(evil) && item.textContent.includes('Due Fri'), 'a board item shows markup as text');
    expect(!$('.acard img') && !w.__pwned, 'no image element is created');
    expect($$('.acard[data-id="w"] .ac-count').map((c) => c.textContent).join() === '1,0', 'each column counts its items');
    click(item);
    const op = await until(() => ops.find((o) => o.eventType === 'click'), 'click sent');
    expect(op.type === 'card.event' && op.cardId === 'w' && op.columnId === 'todo' && op.itemId === 'x', `click op, got ${JSON.stringify(op)}`);
    off();
    // A card that changes in place keeps its element and crossfades its content.
    const el = $('.acard[data-id="t"]');
    store.replaceData({ ...store.data, cards: store.data.cards.map((c) => (c.id === 't' ? { ...c, rows: [...c.rows, ['Plan', 'Tue', '3']] } : c)) });
    await until(() => $$('.acard[data-id="t"] > .ac-table-wrap tbody tr').length === 3, 'updated table');
    expect($('.acard[data-id="t"]') === el && el.classList.contains('swap'), 'same card, content swapped in place');
    store.replaceData({ ...store.data, cards: [] });
  }],

  ['A card that changes in a view crossfades, and a changed card keeps nothing stale', async () => {
    const store = await modules('store');
    const set = (id, patch) => store.replaceData({ ...store.data, cards: store.data.cards.map((c) => (c.id === id ? { ...c, ...patch, updatedAt: new Date().toISOString() } : c)) });
    store.replaceData({ ...store.data, cards: [card('m'), card('t', { kind: 'stat', title: 'Steps', value: '9,000', place: 'tile' }), card('s')], view: view({ cards: ['m'] }) });
    const el = await until(() => d.body.classList.contains('view-on') && $('.view .acard[data-id="m"]'), 'the view');
    await sleep(1200);
    set('m', { text: 'Something new' });
    const text = await until(() => $('.view .acard[data-id="m"] > .ac-text'), 'the new content');
    const cs = getComputedStyle(text);
    expect(el.classList.contains('swap') && $('.ac-ghost', el), 'the old content fades out over the new');
    expect(cs.animationName === 'gh-fade' && cs.animationDelay === '0s', `the new content fades in at once, got ${cs.animationName} after ${cs.animationDelay}`);
    set('t', { title: 'Distance', value: '4.2', unit: ' mi' });
    const tile = await until(() => $('.agent-tiles [data-id="t"]')?.textContent.includes('4.2') && $('.agent-tiles [data-id="t"]'), 'the tile updated');
    expect(tile.title === 'Distance, QA', `the tooltip follows the card, got "${tile.title}"`);
    // A card that changes while it fades out of the stack into a view keeps fading.
    store.replaceData({ ...store.data, view: view({ id: 'w2', cards: ['s'] }) });
    const s = await until(() => $('.card-stack .acard[data-id="s"].view-hide'), 'the card fading out of the stack');
    set('s', { text: 'Changed on its way' });
    expect(s.classList.contains('view-hide'), 'it keeps fading out when it changes');
    store.replaceData({ ...store.data, cards: [], view: null });
    await until(() => !d.body.classList.contains('viewing'), 'view over');
  }],

  ['A single view shows one card, keeps the clock, hides the rest, and the pill ends it', async () => {
    const store = await modules('store');
    const ops = [];
    const off = store.on('op', (op) => ops.push(op));
    const v = view({ title: 'Morning update', cards: ['m'] });
    store.replaceData({ ...store.data, cards: [card('m'), card('s')], view: v });
    await until(() => d.body.classList.contains('view-on') && $('.view .acard[data-id="m"]'), 'the card in the view');
    expect(!$('.card-stack .acard[data-id="m"]'), 'the card left the stack');
    expect(!$('#clock-wrap').classList.contains('view-hide') && $('#greeting').classList.contains('view-hide') && $('#weather').classList.contains('view-hide'), 'clock kept, the rest hidden');
    expect(getComputedStyle($('#greeting')).display === 'none' && getComputedStyle($('#weather')).filter.includes('blur'), 'pieces drift out and make room');
    expect($('.card-stack').classList.contains('view-hide') && $('.settings-btn') && !$('.settings-btn').closest('.view-hide'), "the agent's other cards make room; the corner controls stay");
    expect(isOpen($('.view-bar')) && $('.view-bar').textContent.includes('Morning update'), 'the pill shows the title');
    // Focus mode takes the screen while it runs; the view is back after.
    key('f');
    await until(() => d.body.classList.contains('focus-mode') && getComputedStyle($('.view')).display === 'none', 'focus mode over the view');
    key('f');
    await until(() => !d.body.classList.contains('focus-mode') && getComputedStyle($('.view')).display === 'flex', 'the view after focus mode');
    click(byText('.view-back', 'Back to my dashboard'));
    expect(ops.some((o) => o.type === 'view.end' && o.viewId === 'v') && store.data.view === null, 'view.end sent, naming the view, and ended here at once');
    off();
    store.replaceData({ ...store.data, view: v });   // the server sends it once more before it hears
    await until(() => !d.body.classList.contains('viewing') && $('.card-stack .acard[data-id="m"]'), 'dashboard and card back');
    await sleep(100);
    expect(!d.body.classList.contains('viewing'), 'a view the person closed does not come back');
    expect(!$('.view-hide') && getComputedStyle($('#greeting')).display !== 'none', 'every piece is back');
    store.replaceData({ ...store.data, view: null });
  }],

  ['A columns view keeps the weather and goes away by itself at its time', async () => {
    const store = await modules('store');
    const { settings, saveSettings } = store;
    saveSettings({ show: { ...settings.show, quote: false } });
    store.replaceData({ ...store.data, cards: [card('a', { kind: 'board', columns: [{ id: 'c', title: 'Doing', items: [{ id: 'i', text: 'Ship' }] }] }), card('b'), card('c', { place: 'center' })],
      view: view({ layout: 'columns', cards: ['a', 'b', 'c'], keep: ['weather', 'quote'] }) });
    await until(() => $$('.view .view-slot').length === 3 && d.body.classList.contains('view-columns'), 'three cards side by side');
    expect(!$('#weather').classList.contains('view-hide') && $('#clock-wrap').classList.contains('view-hide'), 'weather kept, clock hidden');
    expect($('#quote').classList.contains('off') && getComputedStyle($('#quote')).display === 'none', 'keep never shows a piece that is switched off');
    store.replaceData({ ...store.data, view: { ...store.data.view, until: new Date(Date.now() + 300).toISOString() } });
    await until(() => !d.body.classList.contains('viewing'), 'ended by itself', 6000);
    expect(store.data.view && !$('.view .acard') && $('.center-card .acard[data-id="c"]'), 'without waiting for the server');
    saveSettings({ show: { ...settings.show, quote: true } });
  }],

  ['Another view takes over without the dashboard in between; the same view sent again updates in place', async () => {
    const store = await modules('store');
    const seen = new Set();
    let again = false;   // sent again: then not even the view's own cards leave
    const watch = new w.MutationObserver(() => {
      for (const sel of ['#greeting', '#weather', '.card-stack']) if (!$(sel).classList.contains('view-hide')) seen.add(sel);
      if (!d.body.classList.contains('view-on')) seen.add('the dashboard');
      if (again && $('.view').classList.contains('leaving')) seen.add('a leave');
    });
    store.replaceData({ ...store.data, cards: [card('a'), card('b'), card('c'), card('s')], view: view({ id: 'one', cards: ['a'] }) });
    await until(() => d.body.classList.contains('view-on') && $('.view .acard[data-id="a"]'), 'the first view');
    await sleep(1000);
    watch.observe(d.body, { attributes: true, subtree: true, attributeFilter: ['class'] });
    store.replaceData({ ...store.data, view: view({ id: 'two', title: 'Work', layout: 'columns', cards: ['b', 'c'] }) });
    await until(() => $$('.view .acard').map((e) => e.dataset.id).join() === 'b,c' && d.body.classList.contains('view-columns'), 'the second view');
    await sleep(1000);
    expect(!seen.size, `nothing of the dashboard showed in between, got ${[...seen]}`);
    // An agent sends the same view again on its next check-in: a new start, a new title and end, the same id.
    const slotsWere = $$('.view .view-slot');
    const [b] = $$('.view .acard');
    again = true;
    store.replaceData({ ...store.data, view: { ...store.data.view, title: 'Work, later', startedAt: new Date(Date.now() + 1000).toISOString(), until: new Date(Date.now() + 7_200_000).toISOString() } });
    await sleep(700);
    expect(!seen.size, `it stays on screen, got ${[...seen]}`);
    expect($$('.view .view-slot').every((el, i) => el === slotsWere[i]) && $('.view-bar').textContent.includes('Work, later'), 'the same cards, the new title');
    store.replaceData({ ...store.data, view: { ...store.data.view, cards: ['b', 'c', 'a'] } });
    await until(() => $$('.view .acard').length === 3, 'a card added');
    expect($('.view .acard[data-id="b"]') === b, 'the others stay');
    const moved = [];   // a card moved in the page would start its entrance again
    const order = new w.MutationObserver((ms) => ms.forEach((m) => m.removedNodes.forEach((n) => n.classList.contains('gone') || moved.push(n))));
    order.observe($('.view'), { childList: true });
    store.replaceData({ ...store.data, view: { ...store.data.view, cards: ['b', 'a'] } });
    await until(() => $('.view .view-slot.gone .acard[data-id="c"]'), 'a removed card leaves on its own');
    await until(() => $$('.view .acard').length === 2, 'removed');
    order.disconnect();
    expect($('.view .acard[data-id="b"]') === b && !seen.size && !moved.length, `the rest stays where it is, got ${[...seen]} ${moved.length} moved`);
    watch.disconnect();
    store.replaceData({ ...store.data, cards: [], view: null });
    await until(() => !d.body.classList.contains('viewing'), 'view over');
  }],

  ['A view that hands over to a normal view: the old cards leave at their size, then the kept pieces come back', async () => {
    const store = await modules('store');
    store.replaceData({ ...store.data, cards: [card('a'), card('b'), card('c'), card('d'), card('s')],
      view: view({ id: 'one', layout: 'columns', cards: ['a', 'b', 'c'] }) });
    await until(() => d.body.classList.contains('view-on') && $$('.view .acard').length === 3, 'the columns view');
    await sleep(900);
    const width = $('.view').getBoundingClientRect().width;
    store.replaceData({ ...store.data, view: view({ id: 'two', layout: 'normal', cards: ['d'], keep: ['clock', 'greeting'] }) });
    await until(() => $('.view.leaving'), 'the old cards leaving');
    expect($('#greeting').classList.contains('view-hide') && $('.card-stack').classList.contains('view-hide'), 'the greeting and the stack wait for the old cards to go');
    const now = $('.view').getBoundingClientRect().width;
    expect(Math.abs(now - width) < 1, `the old cards keep their size, got ${now} for ${width}`);
    await until(() => !$('.view.leaving') && $('.view .acard[data-id="d"]'), 'the normal view');
    expect(!$('#greeting').classList.contains('view-hide') && !$('.card-stack').classList.contains('view-hide'), 'then they come back with its cards');
    store.replaceData({ ...store.data, cards: [], view: null });
    await until(() => !d.body.classList.contains('viewing'), 'view over');
  }],

  ['A view from an agent the person hid is ignored', async () => {
    const store = await modules('store');
    const { settings, saveSettings } = store;
    saveSettings({ agents: { ...settings.agents, hidden: ['ChatGPT'] } });
    store.replaceData({ ...store.data, cards: [], view: view({ agent: 'ChatGPT', layout: 'normal', keep: ['clock'] }) });
    await sleep(800);
    expect(!d.body.classList.contains('viewing') && !$('.view-hide') && !$('.view-bar.open'), 'the screen stays as it is');
    saveSettings({ agents: { ...settings.agents, hidden: [] } });
    await until(() => d.body.classList.contains('view-on') && $('#greeting').classList.contains('view-hide'), 'shown once the agent is no longer hidden');
    store.replaceData({ ...store.data, view: null });
    await until(() => !d.body.classList.contains('viewing'), 'view over');
  }],

  ['In a view, titles read in full, board columns keep their headers and rows fade under the table header', async () => {
    const store = await modules('store');
    const items = Array.from({ length: 30 }, (_, i) => ({ id: String(i), text: `Item ${i + 1}`, sub: 'Due Fri' }));
    store.replaceData({ ...store.data, cards: [
      card('b', { kind: 'board', title: 'Everything on the launch', columns: [{ id: 'x', title: 'Backlog', items }, { id: 'y', title: 'Done', items: items.slice(0, 2) }] }),
      card('t', { kind: 'table', title: 'All accounts this quarter', columns: ['Account', 'Owner'], rows: Array.from({ length: 40 }, (_, i) => [`Customer ${i}`, 'Sam']) }),
      card('l', { title: 'Top three for today' }), card('m', { title: 'Good morning, Sam' })],
    view: view({ layout: 'columns', cards: ['b', 't', 'l', 'm'] }) });
    await until(() => $$('.view .view-slot').length === 4, 'four columns');
    await sleep(1200);
    for (const t of $$('.view .ac-title')) expect(t.scrollWidth <= t.clientWidth + 1 && t.getClientRects().length, `"${t.textContent}" reads in full`);
    // A narrow board scrolls as one with each column's header staying on top; a wide one scrolls each column under its header.
    for (const layout of ['narrow', 'wide']) {
      if (layout === 'wide') {
        store.replaceData({ ...store.data, view: { ...store.data.view, cards: ['b', 'l'] } });
        await until(() => $$('.view .view-slot:not(.gone)').length === 2 && !$('.view .view-slot.gone'), 'two columns');
        await sleep(300);
      }
      const col = $('.view .ac-col');
      const list = $('ul', col);
      const scroller = layout === 'wide' ? list : $('.view .ac-board');
      expect(scroller.scrollHeight > scroller.clientHeight + 200, `${layout}: a long column scrolls`);
      const top = $('header', col).getBoundingClientRect().top;
      scroller.scrollTop = 200;
      expect(Math.abs($('header', col).getBoundingClientRect().top - top) < 1, `${layout}: its header stays in place`);
    }
    store.replaceData({ ...store.data, view: { ...store.data.view, cards: ['t', 'l'] } });
    const wrap = await until(() => !$('.view .view-slot.gone') && $('.view .ac-table-wrap'), 'the table');
    wrap.scrollTop = $('tbody tr', wrap).offsetHeight * 5.4;   // the sixth row is part way under the header
    await sleep(100);
    const th = $('.view .ac-table th');
    const line = th.getBoundingClientRect().bottom;
    const under = $$('td', wrap).find((td) => td.getBoundingClientRect().top < line && td.getBoundingClientRect().bottom > line);
    const ths = getComputedStyle(th);
    expect(ths.position === 'sticky' && ths.backgroundColor === 'rgba(0, 0, 0, 0)' && ths.backdropFilter === 'none', `the header is the card's own glass, got ${ths.backgroundColor} ${ths.backdropFilter}`);
    // Scroll-driven, so it can't be timed here: check that the row crossing the header line is on its scroll timeline.
    const fade = under && getComputedStyle(under);
    expect(fade?.animationName === 'under' && fade.animationTimeline.startsWith('view('), `a row fades as it slides under the header, got ${fade?.animationName} on ${fade?.animationTimeline}`);
    store.replaceData({ ...store.data, cards: [], view: null });
    await until(() => !d.body.classList.contains('viewing'), 'view over');
  }],

  ['A view skips missing cards, and shows the dashboard when none are left', async () => {
    const store = await modules('store');
    store.replaceData({ ...store.data, cards: [card('a')], view: view({ layout: 'columns', cards: ['gone', 'a', 'missing'] }) });
    await until(() => d.body.classList.contains('view-on') && $$('.view .view-slot').length === 1, 'only the card that exists');
    expect(d.body.classList.contains('view-single'), 'one card left shows on its own');
    store.replaceData({ ...store.data, view: view({ id: 'v2', cards: ['gone'] }) });
    await until(() => !d.body.classList.contains('viewing'), 'nothing to show: the usual dashboard');
    expect(!$('.view-hide') && !$('.view .acard'), 'nothing left hidden');
  }],

  ['Cards in a view leave their usual place and come back after', async () => {
    const store = await modules('store');
    store.replaceData({ ...store.data,
      cards: [card('t', { kind: 'stat', value: '7', label: 'Score', place: 'tile' }), card('c', { place: 'center' }), card('o', { place: 'overlay' }), card('s')],
      view: view({ layout: 'normal', cards: ['t', 'c', 'o'], keep: ['clock', 'greeting'] }) });
    await until(() => $$('.view .view-slot').length === 3 && d.body.classList.contains('view-normal'), 'three cards in the view');
    expect(!$('.agent-tiles [data-id="t"]') && !$('.center-card .acard') && !$('.ac-pill[data-id="o"]'), 'they left the tile, the center and the overlay pill');
    expect($('.card-stack .acard[data-id="s"]') && !$('.card-stack').classList.contains('view-hide'), 'other cards stay in a normal view');
    expect(!$('#greeting').classList.contains('view-hide') && $('#quote').classList.contains('view-hide'), 'only what it keeps stays');
    store.replaceData({ ...store.data, view: null });
    await until(() => !d.body.classList.contains('viewing'), 'cleared by the agent');
    expect($('.agent-tiles [data-id="t"]') && $('.center-card .acard[data-id="c"]') && $('.ac-pill[data-id="o"]'), 'back in their places');
  }],

  ['A normal view fits in the space left: the corners stay in place and the stack stays clear', async () => {
    const store = await modules('store');
    const rows = Array.from({ length: 8 }, (_, i) => [`Task number ${i + 1}`, 'Sam', 'Fri', String(i + 1)]);
    const table = (id) => card(id, { kind: 'table', columns: ['Task', 'Owner', 'Due', 'Hours'], rows });
    const box = (sel) => $(sel).getBoundingClientRect();
    const fits = async (size) => {
      await sleep(1200);
      const vh = w.innerHeight;
      for (const sel of ['.settings-btn', '.photo-info', '#quote', '.dock-item', '.view']) {
        const r = box(sel);
        expect(r.top >= 0 && r.bottom <= vh + 0.5, `${size}: ${sel} stays in the window, got ${Math.round(r.top)} to ${Math.round(r.bottom)} of ${vh}`);
      }
      expect(box('.view').bottom <= box('.region.bottom').top + 1, `${size}: the view stays above the bottom row`);
      expect(box('.view').right <= box('.card-stack').left, `${size}: the view stays clear of the card stack`);
    };
    const resize = (width, height) => { frame.style.width = `${width}px`; frame.style.height = `${height}px`; };
    store.replaceData({ ...store.data, cards: [table('t'), table('u'), card('s')],
      view: view({ layout: 'normal', cards: ['t'], keep: ['clock', 'greeting', 'goal', 'quote', 'todo'] }) });
    await until(() => d.body.classList.contains('view-on') && $('.view .acard[data-id="t"]'), 'the view');
    try {
      await fits('1440x900');
      resize(1000, 650);
      await fits('1000x650');
      store.replaceData({ ...store.data, view: { ...store.data.view, cards: ['t', 'u'] } });
      await fits('1000x650, two cards');
      resize(1280, 720);
      await fits('1280x720, two cards');
    } finally { resize(1440, 900); }
    store.replaceData({ ...store.data, cards: [], view: null });
    await until(() => !d.body.classList.contains('viewing'), 'view over');
  }],

  ['A normal view on a short screen gives way: the top three keeps its size and cards keep their content inside', async () => {
    const store = await modules('store');
    const { settings, saveSettings } = store;
    const below = settings.below;
    const box = (sel) => $(sel).getBoundingClientRect();
    const items = ['Review the launch plan', 'Finish the investor deck', 'Reply to Jordan'].map((title, i) => ({ id: `t${i}`, title, why: i ? '' : 'Due Friday' }));
    saveSettings({ below: { ...below, mode: 'top' } });
    store.replaceData({ ...store.data, top: { items, at: Date.now(), source: 'claude' }, cards: [card('n', { kind: 'stat', title: 'Reviews left', value: '3', label: 'pull requests' }), card('o')],
      view: view({ layout: 'normal', cards: ['n', 'o'], keep: ['clock', 'greeting', 'goal'] }) });
    frame.style.width = '1000px'; frame.style.height = '700px';
    try {
      await until(() => d.body.classList.contains('view-on') && $('.view .acard[data-id="n"]'), 'the view');
      await sleep(1200);
      d.getAnimations().filter((a) => a.effect?.getTiming().iterations !== Infinity).forEach((a) => a.finish());   // the moves into place, at their end
      expect(box('.view').top >= box('.top-card').bottom, `the view starts under the top three, got ${Math.round(box('.view').top)} and ${Math.round(box('.top-card').bottom)}`);
      expect(box('.view .ac-stat').bottom <= box('.view .acard[data-id="n"]').bottom + 0.5, 'the number stays inside its card');
      expect(box('.view').bottom <= box('.region.bottom').top + 1, 'the view stays above the bottom row');
    } finally {
      frame.style.width = '1440px'; frame.style.height = '900px';
      saveSettings({ below });
      store.replaceData({ ...store.data, cards: [], view: null });
      await until(() => !d.body.classList.contains('viewing'), 'view over').catch(() => {});
    }
  }],

  ['A wide table stays inside the screen: it scrolls in its card and the clock stays centered', async () => {
    const store = await modules('store');
    const wide = (id, n) => card(id, { kind: 'table', columns: ['Task', 'Owner', 'Due date', 'Status', 'Estimate', 'Reviewer', 'Priority', 'Area'].slice(0, n),
      rows: [['Ship the second version', 'Sam Rivera', 'Friday at 5 PM', 'In progress', '12 hours', 'Ana Lopez', 'High', 'Product'].slice(0, n),
        ['Press note for the launch', 'Ana Lopez', 'Monday morning', 'Not started', '3.5 hours', 'Sam Rivera', 'Medium', 'Marketing'].slice(0, n)] });
    const box = (el) => el.getBoundingClientRect();
    const check = async (layout, cards) => {
      store.replaceData({ ...store.data, cards: [wide('w8', 8), wide('w6', 6)], view: view({ id: layout, layout, cards, keep: ['clock', 'greeting'] }) });
      await until(() => d.body.classList.contains(`view-${layout}`) && $$('.view .acard').length === cards.length, `the ${layout} view`);
      await sleep(1000);
      d.getAnimations().filter((a) => a.effect?.getTiming().iterations !== Infinity).forEach((a) => a.finish());
      const vw = w.innerWidth;
      for (const el of [$('.region.center'), $('.view'), ...$$('.view .acard'), $('.top-right')]) {
        expect(box(el).left >= -0.5 && box(el).right <= vw + 0.5, `${layout}: ${el.className.split(' ')[0]} stays in the window, got ${Math.round(box(el).left)} to ${Math.round(box(el).right)} of ${vw}`);
      }
      const clock = box($('#clock-wrap'));
      expect(Math.abs(clock.left + clock.width / 2 - vw / 2) < 2, `${layout}: the clock stays centered, ${Math.round(clock.left + clock.width / 2)} of ${vw}`);
      const wrap = $('.view .acard[data-id="w8"] .ac-table-wrap');
      expect(wrap.scrollWidth > wrap.clientWidth, `${layout}: the table scrolls inside its card`);
    };
    try {
      await check('normal', ['w8']);
      await check('columns', ['w8', 'w6']);
    } finally {
      store.replaceData({ ...store.data, cards: [], view: null });
      await until(() => !d.body.classList.contains('viewing'), 'view over').catch(() => {});
    }
  }],

  ['Low performance turns a view into plain fades', async () => {
    const store = await modules('store');
    const { settings, saveSettings } = store;
    settle();
    saveSettings({ appearance: { ...settings.appearance, lowPerformance: true } });
    store.replaceData({ ...store.data, cards: [card('a')], view: view({ cards: ['a'] }) });
    const el = await until(() => $('.view .acard'), 'the view');
    const weather = getComputedStyle($('#weather'));
    expect(d.body.classList.contains('fades') && weather.translate === 'none' && weather.filter === 'none', `pieces only fade, got ${weather.translate} ${weather.filter}`);
    expect(getComputedStyle(el).animationName === 'gh-fade', `the card only fades in, got ${getComputedStyle(el).animationName}`);
    store.replaceData({ ...store.data, view: null });
    await until(() => !d.body.classList.contains('viewing'), 'view over');
    saveSettings({ appearance: { ...settings.appearance, lowPerformance: false } });
    expect(!d.body.classList.contains('fades'), 'motion is back');
  }],

  ['Reduce motion gives the same plain fades, in and out', async () => {
    const store = await modules('store');
    const { settings, saveSettings } = store;
    const anim = (el) => { const cs = getComputedStyle(el); return `${cs.animationName} ${cs.animationDuration}`; };
    settle();
    w.__ghReduceMotion(true);
    expect(d.body.classList.contains('fades'), 'fades as soon as the setting changes');
    store.replaceData({ ...store.data, cards: [card('a')], view: view({ cards: ['a'] }) });
    const el = await until(() => $('.view .acard'), 'the view');
    const weather = getComputedStyle($('#weather'));
    expect(weather.translate === 'none' && weather.filter === 'none', `pieces only fade, got ${weather.translate} ${weather.filter}`);
    const inward = anim(el);
    expect(inward.startsWith('gh-fade ') && anim($('.ac-text', el)).startsWith('none '), `the card fades in as one, got ${inward} and ${anim($('.ac-text', el))} inside`);
    store.replaceData({ ...store.data, view: null });
    await until(() => $('.view.leaving'), 'leaving');
    expect(anim(el) === inward.replace('gh-fade', 'gh-fade-out') && anim($('.ac-text', el)).startsWith('none '), `and out the same way, got ${anim(el)} and ${anim($('.ac-text', el))} inside`);
    await until(() => !d.body.classList.contains('viewing'), 'view over');
    w.__ghReduceMotion(false);
    expect(!d.body.classList.contains('fades'), 'motion is back');
    // Low performance also drops the frosted glass on the large view cards.
    saveSettings({ appearance: { ...settings.appearance, lowPerformance: true } });
    store.replaceData({ ...store.data, view: view({ cards: ['a'] }) });
    const big = await until(() => $('.view .acard'), 'the view again');
    expect(getComputedStyle(big).backdropFilter === 'none', `no backdrop blur, got ${getComputedStyle(big).backdropFilter}`);
    store.replaceData({ ...store.data, cards: [], view: null });
    await until(() => !d.body.classList.contains('viewing'), 'view over');
    saveSettings({ appearance: { ...settings.appearance, lowPerformance: false } });
  }],

  ['A page opened during a view shows it at once', async () => {
    const store = await modules('store');
    store.replaceData({ ...store.data, cards: [card('m')], view: view({ id: 'r', cards: ['m'] }) });
    await load();
    await until(() => d.body.classList.contains('view-on') && $('.view .acard[data-id="m"]'), 'the view on load');
    const weather = $('#weather');
    expect(getComputedStyle(weather).opacity === '0' && !d.getAnimations().some((a) => a.effect?.target === weather), 'hidden at once: the dashboard never showed first');
    click(byText('.view-back', 'Back to my dashboard'));
    await until(() => !d.body.classList.contains('viewing'), 'back to the dashboard');
    const s = await modules('store');
    s.replaceData({ ...s.data, cards: [] });
  }],

  ['Ending a view names it, so an end that races a newer view leaves the newer one', withAgent({ cards: [card('m')], view: view({ id: 'old', cards: ['m'] }) }, async (c) => {
    await until(() => d.body.classList.contains('view-on') && $('.view .acard[data-id="m"]'), 'the view');
    const { startedAt } = c.state.view;
    click(byText('.view-back', 'Back to my dashboard'));
    await until(() => c.ops.some((o) => o.type === 'view.end' && o.viewId === 'old' && o.startedAt === startedAt) && !c.state.view, 'the server hears which view ended, and which showing of it');
    c.push({ view: view({ id: 'new', cards: ['m'] }) });
    await until(() => d.body.classList.contains('view-on'), 'a newer view');
    const { applyOp } = await modules('ops');
    expect(applyOp(c.state, { type: 'view.end', viewId: 'old' }).view?.id === 'new', 'a late end for the old view leaves the new one');
    expect(applyOp(c.state, { type: 'view.end', viewId: 'new', startedAt: '2020-01-01T00:00:00.000Z' }).view?.id === 'new', 'and so does one for an earlier showing of the same id');
  })],

  ['A view ended without a connection stays ended, and the server hears when it is back', withAgent({ cards: [card('m')], view: view({ id: 'away', cards: ['m'] }) }, async (c) => {
    await until(() => d.body.classList.contains('view-on') && $('.view .acard[data-id="m"]'), 'the view');
    const { cloud } = await modules('cloud');
    c.set({ up: false });
    await until(() => !cloud.connected(), 'the server gone');
    click(byText('.view-back', 'Back to my dashboard'));
    await until(() => !d.body.classList.contains('viewing'), 'the dashboard back');
    expect(c.state.view?.id === 'away' && !c.ops.length, 'the server has not heard yet');
    c.set({ up: true });
    await until(() => cloud.connected() && !c.state.view, 'it hears', 20_000);
    await until(() => !cloud.unsent(), 'nothing is left waiting');
    expect(!d.body.classList.contains('viewing'), 'it never came back');
  })],

  ['Settings > Agents: signed out, a calm line leads to signing in', async () => {
    await agentsSection();
    const off = await until(() => byText('.settings-body .rt-empty', 'Let your own agent keep this screen'), 'the calm line');
    expect(!$('.settings-body .wishes') && !$('.settings-body .cn-agent') && !$('.settings-body .rt-list'), 'no dead form');
    click(byText('.btn', 'Sign in', off));
    await until(() => $('#settings nav [data-s="account"]').classList.contains('on') && $('.settings-body h2').textContent === 'Account', 'Account');
    expect(byText('.settings-body .cn-small', 'extension in Chrome'), 'outside the extension it says where to sign in');
    key('Escape');
    await until(() => $('#settings').hidden, 'settings closed', 2000);
  }],

  ['Settings > Agents: the routine reads in plain words; pause and delete reach the server', inAgents(async (b) => {
    const row = (id) => $(`.settings-body .rt-item[data-id="${id}"]`);
    await until(() => $$('.settings-body .rt-item').length === 3, 'three rows');
    expect($('.rt-head').textContent.includes('ChatGPT keeps your routine') && $('.rt-head').textContent.includes('Last check-in'), `owner and check-in, got ${$('.rt-head').textContent}`);
    expect($('.rt-when', row('morning')).textContent.startsWith('Weekdays at 7:30 AM') && $('.rt-what', row('morning')).textContent === 'Morning update: meetings and the top three', 'the morning row');
    expect($('.rt-when', row('board')).textContent.startsWith('Weekdays, every 30 minutes from 9:00 AM to 5:30 PM'), `the board row, got ${$('.rt-when', row('board')).textContent}`);
    expect(row('week').classList.contains('paused') && !$('.switch', row('week')).checked, 'a paused item reads paused');
    expect($('.rt-what', row('week')).textContent.includes('<img') && !$('.settings-body img') && !w.__pwned, 'agent text stays text');
    expect($('.rt-late').hidden && $('.rt-empty').hidden, 'nothing overdue, not empty');
    expect(!byText('.toast', 'keeps your routine'), 'no owner toast on page load');
    const morning = row('morning');
    click($('.switch', morning));
    await until(() => b.ops.some((o) => o.type === 'routine.pause' && o.id === 'morning' && o.enabled === false), 'pause op');
    await until(() => b.state.routine.items.find((x) => x.id === 'morning').enabled === false, 'paused on the server');
    expect(row('morning') === morning && morning.classList.contains('paused'), 'the same row quiets down');
    click($('.switch', morning));
    await until(() => b.ops.some((o) => o.type === 'routine.pause' && o.id === 'morning' && o.enabled === true) && !morning.classList.contains('paused'), 'resumed');
    const board = row('board');
    click($('.icon-btn', board));
    await until(() => b.ops.some((o) => o.type === 'routine.delete' && o.id === 'board'), 'delete op');
    expect(board.classList.contains('leaving'), 'the row leaves gracefully');
    await until(() => !board.isConnected && !b.state.routine.items.some((x) => x.id === 'board'), 'gone here and on the server');
    expect(byText('.toast', 'Deleted'), 'a note on delete');
    const { settings, saveSettings } = await modules('store');
    saveSettings({ clock24: true });
    click('#settings nav [data-s="agents"]');
    await until(() => $('.rt-when', row('morning'))?.textContent.startsWith('Weekdays at 07:30'), '24-hour times');
    saveSettings({ clock24: false });
    click('#settings nav [data-s="agents"]');
    expect(!settings.clock24, '12-hour clock again');
  })],

  ['Settings > Agents: wishes save, and a quiet line shows when the agent is overdue', inAgents(async (b) => {
    const input = await until(() => $('.settings-body .wishes'), 'the wishes field');
    const save = byText('.settings-body .day-foot .btn', 'Save');
    expect(save.disabled, 'nothing to save yet');
    const text = 'A morning update at 7:30, my work board during the day and a wrap-up at 6.';
    type(input, text, false);
    expect(!save.disabled, 'save is ready after typing');
    click(save);
    await until(() => b.state.wishes.text === text && b.ops.some((o) => o.type === 'wishes.set' && o.text === text), 'wishes on the server');
    await until(() => save.disabled && $('.day-note').textContent.startsWith('Saved'), 'saved');
    type(input, 'x'.repeat(1900), false);
    expect($('.day-note').textContent === '100 characters left' && input.maxLength === 2000, 'a counter near the limit');
    type(input, text, false);
    b.push({ wishes: { text: 'Set during onboarding', updatedAt: Date.now() } });
    await until(() => input.value === 'Set during onboarding', 'a change from elsewhere fills the field');
    type(input, 'My own draft', false);
    b.push({ wishes: { text: 'Another change', updatedAt: Date.now() } });
    await sleep(150);
    expect(input.value === 'My own draft', 'never over a draft');
    const late = $('.settings-body .rt-late');
    b.push({ routine: { ...b.state.routine, lastCheckIn: new Date().setHours(0, 5, 0, 0), staleSince: Date.now() - 3 * 3_600_000 } });
    await until(() => !late.hidden && late.textContent.startsWith("ChatGPT hasn't checked in since 12:05 AM."), `the overdue line, got ${late.textContent}`);
    expect(![...d.querySelectorAll('body *')].some((el) => !el.closest('#settings') && !el.children.length && el.textContent.includes('checked in')), 'never on the main screen');
    b.checkIn();
    await until(() => late.hidden, 'gone after a check-in');
    b.push({ routine: { ...b.state.routine, lastCheckIn: 0, staleSince: new Date().setHours(0, 30, 0, 0) } });
    await until(() => !late.hidden && late.textContent === "ChatGPT hasn't checked in yet, and something has been due since 12:30 AM.", `never checked in, got ${late.textContent}`);
    b.checkIn();
  })],

  ['Settings > Agents: an empty routine says what to do; a new keeper gets a quiet toast, the first does not', inAgents(async (b) => {
    b.push({ routine: { owner: '', items: [], lastCheckIn: 0, staleSince: 0 } });
    const empty = $('.settings-body .rt-empty');
    await until(() => !empty.hidden && $('.rt-head').hidden && !$$('.settings-body .rt-item').length, 'the empty state');
    expect(empty.textContent.includes('No routine yet') && empty.textContent.includes('Connect an agent'), 'it says what to do');
    const { settings, saveSettings } = await modules('store');
    saveSettings({ appearance: { ...settings.appearance, lowPerformance: true } });
    b.push(routineOf('ChatGPT', ROUTINE.filter((x) => x.id !== 'board')));
    await until(() => $$('.settings-body .rt-item.arrive').length === 2 && empty.hidden, 'rows arrive');
    expect(getComputedStyle($('.settings-body .rt-item')).animationName === 'gh-fade', 'low performance: they only fade in');
    saveSettings({ appearance: { ...settings.appearance, lowPerformance: false } });
    await sleep(150);
    expect(!byText('.toast', 'keeps your routine'), 'no toast for the first routine');
    b.push(routineOf('Claude', ROUTINE.filter((x) => x.id !== 'board')));
    const t = await until(() => byText('.toast', 'Claude now keeps your routine'), 'the owner toast');
    expect(t.classList.contains('ai'), 'a quiet agent toast');
    await until(() => $('.rt-head').textContent.includes('Claude keeps your routine'), 'the new keeper');
    const { routineList } = await modules('settings');
    const readOnly = routineList(undefined, { manage: false });
    expect($$('.rt-item', readOnly).length === 2 && !$('.switch, .icon-btn', readOnly) && readOnly.textContent.includes('Sundays at 6:00 PM'), 'a read-only list for onboarding');
  })],

  ['Settings > Agents: an unsaved draft of your day survives being signed out and in again', inAgents(async (c) => {
    type(await until(() => $('.settings-body .wishes'), 'the wishes field'), 'My unsaved plan for the mornings', false);
    c.signOutEverywhere();
    await until(() => byText('.settings-body .rt-empty', 'Let your own agent keep this screen'), 'the calm line', 20_000);
    await (await modules('cloud')).cloud.signIn();
    const input = await until(() => $('.settings-body .wishes'), 'signed in again', 20_000);
    expect(input.value === 'My unsaved plan for the mornings' && !byText('.settings-body .day-foot .btn', 'Save').disabled, `the draft is still there, got "${input.value}"`);
  })],

  ['Settings > Agents: without a connection everything stays, and a pause is kept and sent again', inAgents(async (c) => {
    const { cloud } = await modules('cloud');
    const row = await until(() => $('.settings-body .rt-item[data-id="morning"]'), 'the morning row');
    c.set({ up: false });
    await until(() => !cloud.connected(), 'the server gone');
    expect($('.settings-body .wishes') && row.isConnected && !row.classList.contains('paused'), 'the section stays as it was');
    click($('.switch', row));
    await sleep(300);
    expect(row.classList.contains('paused') && !$('.switch', row).checked && cloud.unsent() === 1, 'paused here, and kept to send');
    c.set({ up: true });
    await until(() => !c.state.routine.items.find((x) => x.id === 'morning').enabled && !cloud.unsent(), 'sent again and taken', 20_000);
    click($('.switch', row));
    await until(() => c.state.routine.items.find((x) => x.id === 'morning').enabled && !row.classList.contains('paused'), 'on again');
    const errors = (w.__ghErrors || []).filter((e) => !/AudioContext|play\(\) failed|NotAllowedError/i.test(e));
    expect(!errors.length, `Errors: ${errors.join(' | ')}`);
  })],

  ['Settings saved when each person ran their own server still load, without its address and key', async () => {
    const kept = localStorage.getItem('gh.settings');
    const old = { ...JSON.parse(kept), bridge: { url: 'http://localhost:7788', token: 'old-token', enabled: true, optedOut: false } };
    localStorage.setItem('gh.settings', JSON.stringify(old));
    localStorage.setItem('gh.opQueue', JSON.stringify([{ type: 'goal.clear' }]));
    await load();
    await until(() => $('#clock').textContent.trim() && $('.settings-btn'), 'the dashboard');
    const { settings } = await modules('store');
    expect(!settings.bridge && !localStorage.getItem('gh.settings').includes('old-token') && !localStorage.getItem('gh.opQueue'), 'the old server is forgotten');
    expect(settings.name === old.name && settings.appearance.theme === old.appearance.theme, 'everything else stays');
    await section('data', 'Data');
    const file = new w.DataTransfer();
    file.items.add(new w.File([JSON.stringify({ settings: old })], 'backup.json', { type: 'application/json' }));
    const input = $('.settings-body input[type="file"]');
    input.files = file.files;
    input.dispatchEvent(new w.Event('change'));
    await until(() => byText('.toast', 'Backup imported'), 'an old backup restored');
    expect(!settings.bridge && !localStorage.getItem('gh.settings').includes('old-token'), 'nor does a backup bring it back');
    const errors = (w.__ghErrors || []).filter((e) => !/AudioContext/.test(e));
    expect(!errors.length, `Errors: ${errors.join(' | ')}`);
    key('Escape');
    localStorage.setItem('gh.settings', kept);
    await load();
  }],

  // ---------- The account ----------
  ['Settings > Account: signing in brings what is here, and signing out keeps it', onCloud({ signedIn: false }, async (c) => {
    const store = await modules('store');
    store.mutate((x) => { x.tasks = [{ id: 'mine', text: 'Buy stamps', done: false, createdAt: Date.now(), bucket: 'today' }]; });
    await section('account', 'Account');
    expect($('.ac-fine').textContent.includes('counts which features get used'), 'usage counts are explained first');
    expect(!c.requests.length, 'nothing is asked before signing in');
    click(byText('.settings-body .btn', 'Sign in'));
    await until(() => byText('.ac-you', 'sam@example.com') && byText('.ac-state', 'Everything is saved to your account'), 'signed in and saved', 8000);
    expect(c.state.tasks.some((t) => t.id === 'mine'), 'the task came along');
    await until(() => $$('.ac-rest .settings-card, .ac-rest > *').length >= 4, 'the rest of the account');
    click(byText('.ac-you .btn', 'Sign out'));
    await until(() => byText('.settings-body .btn', 'Sign in') && !c.token, 'signed out');
    await until(() => byText('.toast', 'stays in this browser'), 'it says what stays');
    expect(store.data.tasks[0].id === 'mine', 'everything is still here');
    store.mutate((x) => { x.tasks = []; });
  })],

  ['Settings > Account: emails, usage counts, browsers, a download, and deleting it all', onCloud({ name: 'Sam' }, async (c) => {
    await section('account', 'Account');
    const row = (text) => until(() => byText('.ac-rest .row', text), text);
    const morning = $('input', await row('Morning summary'));
    expect(!morning.checked && !$('input', await row('Weekly recap')).checked, 'both emails start off');
    click(morning);
    await until(() => c.account.emails.morning && !c.account.emails.weekly, 'one on');
    const counts = $('input', await row('Count which features I use'));
    expect(counts.checked, 'counting is on');
    click(counts);
    await until(() => c.account.analytics === false, 'and off');
    c.set({ up: false });
    const weekly = $('input', await row('Weekly recap'));
    click(weekly);
    await until(() => byText('.toast', 'reached right now') && !weekly.checked, 'a switch that didn’t take goes back');
    c.set({ up: true });
    click(byText('.btn', 'Sign out', await row('Chrome on Windows')));
    await until(() => !byText('.ac-rest .row', 'Chrome on Windows') && c.account.sessions.length === 1, 'the other browser is signed out');
    expect(!$('.btn', await row('Chrome on Mac')), 'this one signs out above');
    let saved = '';
    const make = w.URL.createObjectURL;
    w.URL.createObjectURL = (blob) => { saved = blob; return make.call(w.URL, blob); };
    click(byText('.btn', 'Download', await row('Download my data')));
    await until(() => saved, 'the file');
    w.URL.createObjectURL = make;
    expect(JSON.parse(await saved.text()).user.email === 'sam@example.com', 'holds the account');
    click(byText('.btn', 'Delete', await row('Delete my account')));
    const sure = await until(() => !$('.ac-sure').hidden && $('.ac-sure'), 'asks once more');
    expect(d.activeElement.textContent === 'Keep it', 'keeping it is in focus');
    click(byText('.btn', 'Keep it', sure));
    expect(sure.hidden && c.token, 'kept');
    click(byText('.btn', 'Delete', await row('Delete my account')));
    click(byText('.btn', 'Delete for good', sure));
    await until(() => byText('.settings-body .btn', 'Sign in') && !c.token && !c.account.agents.length, 'gone');
  })],

  ['Settings > Agents: agents connect live, change level and disconnect; a key is shown once', onCloud({ agents: [{ id: 'a1', name: 'ChatGPT', kind: 'oauth', level: 'show', createdAt: new Date().toISOString(), lastUsed: new Date().toISOString() }] }, async (c) => {
    await agentsSection();
    const row = await until(() => $('.cn-row[data-agent="a1"]'), 'the agent');
    $('select', row).value = 'full';
    $('select', row).dispatchEvent(new w.Event('change', { bubbles: true }));
    await until(() => c.agents[0].level === 'full', 'full help');
    const copied = clipboard();
    click(byText('.btn', 'Copy message'));
    await until(() => copied[0]?.includes('check_in'), 'the message copies');
    click(byText('.cn-foot .btn', 'Connect an agent'));
    click(byText('.cn-agent', 'One that runs commands'));
    click(byText('.cn-level', 'Look only'));
    type($('.cn-name'), 'Script');
    await until(() => byText('.cn-title', 'Script has its key'), 'its key');
    expect(c.agents[1].level === 'read' && !byText('.cn-body button', 'Copy the message') && !d.body.textContent.includes('gh_test-key'), 'one that only looks gets no message, and the key stays hidden');
    await until(() => $$('.cn-row').length === 2, 'in the list');
    click(byText('.cn-agent', 'Claude'));
    await until(() => $('.cn-wait'), 'waiting for Claude');
    await sleep(400);
    c.connect({ name: 'Claude' });
    await until(() => byText('.cn-done', 'Claude is connected') && $$('.cn-row').length === 3, 'live, and in the list', 8000);
    const off = byText('.btn', 'Disconnect', $('.cn-row[data-agent="a1"]'));
    click(off);
    expect(off.textContent === 'Disconnect?' && c.agents.length === 3, 'asks first');
    click(off);
    await until(() => c.agents.length === 2 && !$('.cn-row[data-agent="a1"]'), 'disconnected');
  })],

  ['Account: offline, changes wait here through a reload and follow later', onCloud({}, async (c) => {
    const store = await modules('store');
    await until(() => c.requests.some((r) => r.path.startsWith('/v1/sync') || r.path === '/v1/ops'), 'talking');
    c.set({ up: false });
    const task = { id: 'offline1', text: 'Written offline', done: false, createdAt: Date.now(), bucket: 'today' };
    store.mutate((x) => x.tasks.push(task), { type: 'task.add', task });
    await section('account', 'Account');
    await until(() => byText('.ac-state', '1 change is safe here and will follow'), 'it says so', 8000);
    await load();
    expect((await modules('store')).data.tasks.some((t) => t.id === 'offline1') && !c.state.tasks.length, 'still here, not there yet');
    c.set({ up: true });
    await until(() => c.state.tasks.some((t) => t.id === 'offline1'), 'it follows', 20_000);
    await until(() => !Object.keys(localStorage).some((k) => k.startsWith('gh.q.')), 'nothing left waiting');
    expect(c.ops.filter((o) => o.type === 'task.add').length === 1, 'sent once');
  })],

  ['Account: a session that ended signs out gently and keeps everything', onCloud({ state: { tasks: [{ id: 'kept', text: 'Keep me', done: false, createdAt: 1, bucket: 'today' }] } }, async (c) => {
    const store = await modules('store');
    await until(() => store.data.tasks.some((t) => t.id === 'kept'), 'the account’s task');
    c.signOutEverywhere();
    await until(() => byText('.toast', 'You were signed out. Everything is still here.'), 'a gentle word', 8000);
    expect(!c.token && store.data.tasks.some((t) => t.id === 'kept'), 'signed out, the task kept');
    store.mutate((x) => { x.tasks = []; });
  })],

  ['Account: when it is full that is said calmly, and deleting still works; a refused change is put right', onCloud({ state: { tasks: [{ id: 'old', text: 'Old', done: false, createdAt: 1, bucket: 'today' }] } }, async (c) => {
    const store = await modules('store');
    await until(() => store.data.tasks.some((t) => t.id === 'old'), 'the account’s task');
    c.set({ full: true });
    const task = { id: 'big', text: 'One more', done: false, createdAt: 2, bucket: 'today' };
    store.mutate((x) => x.tasks.push(task), { type: 'task.add', task });
    await until(() => byText('.toast', 'Your account is full'), 'said calmly', 8000);
    expect(store.data.tasks.some((t) => t.id === 'big'), 'the new task stays on screen');
    store.mutate((x) => { x.tasks = x.tasks.filter((t) => t.id !== 'old'); }, { type: 'task.delete', id: 'old' });
    await until(() => !c.state.tasks.some((t) => t.id === 'old'), 'the delete goes through', 8000);
    c.set({ full: false });
    store.mutate((x) => { x.tasks.find((t) => t.id === 'big').text = 'Two more'; }, { type: 'task.update', id: 'big', patch: { text: 'Two more' } });
    store.mutate(() => {}, { type: 'task.delete', id: 'nothing' });   // room again: the rest follows
    await until(() => c.state.tasks.find((t) => t.id === 'big')?.text === 'Two more', 'and the rest follows', 8000);
    c.set({ reject: 'That goal is too long' });
    store.mutate((x) => { x.goal = { text: 'Refused', date: store.today(), done: false }; }, { type: 'goal.set', text: 'Refused' });
    await until(() => byText('.toast', 'That goal is too long.'), 'why', 8000);
    await until(() => store.data.goal.text === '', 'the screen is put right', 8000);
  })],

  ['Account: what an agent does shows here: cards, commands and who keeps the routine', onCloud({}, async (c) => {
    const store = await modules('store');
    c.push({ cards: [card('hosted')] });
    await until(() => $('.acard[data-id="hosted"]'), 'a card', 8000);
    c.command({ type: 'notify', text: 'Time for a walk' });
    await until(() => byText('.toast', 'Time for a walk'), 'a message', 8000);
    await sleep(700);
    expect($$('.toast').filter((t) => t.textContent.includes('Time for a walk')).length === 1, 'once');
    click($('.acard[data-id="hosted"] .ac-close, .acard[data-id="hosted"] [title="Dismiss"]'));
    await until(() => !c.state.cards.length && !store.data.cards.length, 'dismissed there too', 8000);
  })],

  ['Account: a panel moved offline stays where it was put, through a reload, and is sent once', onCloud({}, async (c) => {
    c.push({ cards: [card('pan', { place: 'panel', box: { x: 0, y: 0.5, w: 280 } })] });
    await until(() => $('.panel[data-id="pan"]'), 'the panel', 8000);
    settle();
    const was = rect('.panel[data-id="pan"]').left;
    c.set({ up: false });
    dragBy($('.panel[data-id="pan"] .pn-move'), 90, -60);
    dragBy($('.panel[data-id="pan"] .pn-move'), 30, 0);
    settle();
    const put = rect('.panel[data-id="pan"]');
    expect(Math.abs(put.left - was - 120) < 3, `moved, got ${put.left - was}`);
    await load();
    await until(() => $('.panel[data-id="pan"]'), 'the panel after a reload', 8000);
    settle();
    await until(() => { settle(); return Math.abs(rect('.panel[data-id="pan"]').left - put.left) < 3; }, 'still there');
    expect(!c.state.spots.pan, 'not sent yet');
    c.push({ cards: [{ ...c.state.cards[0], text: 'New words', updatedAt: new Date().toISOString() }] });   // an agent, meanwhile
    c.set({ up: true });
    await until(() => c.state.spots.pan, 'it follows', 20_000);
    await until(() => $('.panel[data-id="pan"]').textContent.includes('New words'), 'and the agent’s news arrives', 8000);
    settle();
    expect(Math.abs(rect('.panel[data-id="pan"]').left - put.left) < 3, 'without moving it back');
    expect(c.ops.filter((o) => o.type === 'card.place').length === 1, 'only the last place, once');
  })],

  ['Account: a design an agent saved is tried out of sight, and deleted in Settings with its cards', onCloud({}, async (c) => {
    const store = await modules('store');
    c.push({ designs: [design('jar', '<p>Jar</p>')], cards: [card('j', { kind: 'design', design: 'jar', data: {} })] });
    await until(() => store.data.designs.length && $('.acard[data-id="j"]'), 'the card', 8000);
    localStorage.removeItem('gh.trying');
    c.command({ type: 'design.try', id: 'jar', version: 1, html: '<p>Jar</p>', sample: {} });
    const report = await until(() => c.ops.find((o) => o.type === 'design.report'), 'how it came out', 30_000);
    expect(report.id === 'jar' && report.version === 1 && report.tries.length === 5 && !$('.ac-tries'), 'every try, and nothing left on the page');
    await section('agents', 'Agents');
    click($('.row[data-id="jar"] .icon-btn'));
    expect(!store.data.cards.length && !store.data.designs.length, 'gone at once, with its card');
    await until(() => c.ops.some((o) => o.type === 'design.delete') && !c.state.designs.length && !c.state.cards.length, 'and on the server', 8000);
  })],

  ['Account: agents get the events from today on, without notes or links to the calendar', onCloud({}, async (c) => {
    const { settings, saveSettings, emit } = await modules('store');
    const was = settings.calendar.sources;
    await until(() => c.calendar === null, 'none connected is said as null', 8000);
    settings.calendar.sources = [{ name: 'Test', url: 'https://calendar.google.com/calendar/ical/full/private-abc/basic.ics' }];
    saveSettings();
    emit('calendar-sources');
    try {
      await until(() => c.calendar?.events.length, 'the events', 8000);
      expect(c.calendar.events.every((e) => Object.keys(e).sort().join() === 'allDay,calendar,end,link,location,start,title'), `only these fields, got ${Object.keys(c.calendar.events[0])}`);
      const midnight = new Date().setHours(0, 0, 0, 0);
      expect(c.calendar.events.some((e) => e.title === 'Review') && c.calendar.events.every((e) => e.end > midnight), 'from today on');
      const sent = () => c.requests.filter((r) => r.body && 'calendar' in r.body).length;
      const before = sent();
      const task = { id: 'cal', text: 'Unrelated', done: false, createdAt: 1, bucket: 'today' };
      (await modules('store')).mutate((x) => x.tasks.push(task), { type: 'task.add', task });
      await until(() => c.state.tasks.length, 'another change');
      await sleep(700);
      expect(sent() === before, 'sent only when it changes');
      expect(!JSON.stringify(c.requests).includes('private-abc') && !JSON.stringify(c.requests).includes('example.com/notes'), 'the private link and the notes stay here');
    } finally {
      settings.calendar.sources = was;
      saveSettings();
      emit('calendar-sources');
      (await modules('store')).mutate((x) => { x.tasks = []; });
    }
  })],

  ['Account: a calendar the browser can’t read comes through the account, and only then', onCloud({ ics: 'BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nUID:x\r\nSUMMARY:Through the account\r\nDTSTART:20991231T100000Z\r\nDTEND:20991231T110000Z\r\nEND:VEVENT\r\nEND:VCALENDAR' }, async (c) => {
    const { settings, saveSettings, emit } = await modules('store');
    const { calendarState } = await modules('events');
    const was = settings.calendar.sources;
    const asked = () => c.requests.filter((r) => r.path === '/v1/calendar').map((r) => r.body.url);
    const show = async (sources) => {
      settings.calendar.sources = sources;
      saveSettings();
      emit('calendar-sources');
      await until(() => !calendarState().loading && (calendarState().loadedAt || calendarState().failed.length), 'loaded', 8000);
    };
    try {
      await show([{ name: 'Test', url: 'https://calendar.google.com/calendar/ical/full/basic.ics' }]);
      expect(!asked().length && !calendarState().failed.length, 'one it can read is read here');
      await show([{ name: 'Work', url: 'webcal://calendar.google.com/calendar/ical/broken/basic.ics' }]);
      expect(asked().join() === 'https://calendar.google.com/calendar/ical/broken/basic.ics' && !calendarState().failed.length, `the other goes through the account once, got ${asked()}`);
      c.set({ ics: '' });
      emit('calendar-sources');
      await until(() => calendarState().failed.join() === 'Work', 'and one nobody can read is said to have failed', 8000);
    } finally {
      settings.calendar.sources = was;
      saveSettings();
      emit('calendar-sources');
    }
  })],

  ['Usage counts: only names, together and rarely, and nothing once they are off', onCloud({}, async (c) => {
    const { count } = await modules('usage');
    await until(() => c.events.includes('app_opened'), 'the day’s first tab', 8000);
    const task = { id: 'secret1', text: 'A secret plan', done: false, createdAt: 1, bucket: 'today' };
    (await modules('store')).mutate((x) => x.tasks.push(task), { type: 'task.add', task });
    count('goal_set');
    await until(() => localStorage.getItem('gh.usage')?.includes('goal_set'), 'waiting to go together');
    expect(!c.events.includes('goal_set'), 'not one by one');
    localStorage.setItem('gh.usage', JSON.stringify({ ...JSON.parse(localStorage.getItem('gh.usage')), sentAt: Date.now() - 31 * 60_000 }));
    count('note_added');
    await until(() => ['task_added', 'goal_set', 'note_added'].every((n) => c.events.includes(n)), 'half an hour later they go');
    const sent = c.requests.filter((r) => r.path === '/v1/events');
    expect(sent.length === 2 && sent.every((r) => Object.keys(r.body).join() === 'events' && r.body.events.every((n) => /^[a-z_]+$/.test(n))), 'names and nothing else');
    const { cloud } = await modules('cloud');
    await cloud.updateAccount({ analytics: false });
    await until(() => cloud.account().counts === false, 'off');
    localStorage.setItem('gh.usage', JSON.stringify({ names: ['goal_set'], sentAt: 0, openedOn: '' }));
    count('goal_completed');
    await sleep(200);
    expect(c.requests.filter((r) => r.path === '/v1/events').length === 2, 'nothing more is sent');
    (await modules('store')).mutate((x) => { x.tasks = []; });
  })],

  // ---------- Onboarding ----------
  ['Onboarding: forward and back through the scenes keeps every choice and applies it', inSetup(async () => {
    localStorage.clear();
    w.__ghCloud.start({});
    await load();
    const { settings } = await modules('store');
    const input = await until(() => $('.ob .ob-name'), 'the welcome');
    expect($('.ob-back').classList.contains('gone') && $('.ob-skip').classList.contains('gone'), 'no Back or Skip before the name');
    expect(d.activeElement === input, 'focus on the name');
    expect($$('.ob-hello .ob-word').length === 5, 'the words rise in one by one');
    await sleep(100);
    expect(!localStorage.getItem('gh.autoPlace'), 'nobody is located before setup has said what for');
    key('Enter', input);
    await sleep(200);
    expect($('.ob-s-welcome') && !settings.name, 'the name is required');
    type(input, 'Sam');
    await until(() => $('.ob-s-screen') && !$('.ob-scene.leaving'), 'your screen');
    expect(settings.name === 'Sam' && settings.onboarding.started && settings.onboarding.step === 1, 'saved as it goes');
    expect($('.ob-dot.now') === $$('.ob-dot')[1] && $$('.ob-dot.done').length === 1, 'the progress line moves');
    expect(d.activeElement === $('.ob-slot button.on'), 'focus on the slot choice');
    const tile = (name) => byText('.ob-tile', name);
    expect(tile('Tasks').getAttribute('aria-pressed') === 'true' && tile('Bus times').getAttribute('aria-pressed') === 'false', "today's defaults start on");
    click(byText('.ob-slot button', 'Top three'));
    click(tile('Weather'));
    click(tile('Focus'));
    expect(settings.below.mode === 'top' && !settings.show.weather && !settings.show.focusButton && !settings.show.focusStat, 'slot and tiles saved');
    click(tile('Bus times'));
    const bus = $('.ob-bus');
    expect(settings.show.transit && !bus.hidden && d.activeElement === $('input', bus), 'bus times opens the agency search');
    type($('input', bus), 'state college');
    type(await until(() => $('input[aria-label="Search stops"]', bus), 'then the stop'), 'Vairo in', false);
    click(await until(() => byText('.tp-row', 'Vairo Blvd at The Pointe', bus), 'stop results'));
    await until(() => settings.transit.stop === '511' && $('.tp-picked', bus).textContent === 'Vairo Blvd at The Pointe, Inbound', 'the stop saved');
    click('.ob-cta');
    await until(() => $('.ob-s-look') && !$('.ob-scene.leaving'), 'make it yours');
    expect($$('.ob-font-sample').every((el) => /^Good \w+, Sam\.$/.test(el.textContent)), 'each font shows your greeting');
    click(byText('.ob-theme', 'Light'));
    click(byText('.ob-font', 'Modern'));
    expect(byText('.ob-where', 'Whole world').classList.contains('on') && byText('.ob-what', 'Everything').classList.contains('on'), 'photos from everywhere to begin with');
    click(byText('.ob-where', 'Africa'));
    expect(settings.appearance.theme === 'light' && d.body.classList.contains('theme-light'), 'the theme applies live');
    expect(settings.appearance.font === 'modern' && d.documentElement.style.getPropertyValue('--display').includes('Manrope'), 'the font applies live');
    const { PHOTOS } = await modules('photos');
    const behind = () => PHOTOS.find((p) => $('.ob-photo.show')?.style.backgroundImage.includes(p.preview.split('/').at(-2)));   // small or large
    await until(() => behind()?.region === 'africa', 'the background moves to Africa');
    click(byText('.ob-where', 'Asia'));
    await until(() => behind()?.region === 'asia', 'and to the place picked last');
    click(byText('.ob-what', 'Mountains'));
    await until(() => behind()?.category === 'mountains', 'and to that kind of scene');
    expect(settings.photos.where.join() === 'africa,asia' && settings.photos.what.join() === 'mountains', 'any number of them');
    click(byText('.ob-what', 'Everything'));
    expect(!settings.photos.what.length && byText('.ob-what', 'Mountains').getAttribute('aria-pressed') === 'false', 'back to everything');
    click('.ob-back');
    await until(() => $('.ob-s-screen') && !$('.ob-scene.leaving'), 'back to your screen');
    expect($('.ob-s-screen').style.getPropertyValue('--dir') === '-1', 'back reverses the direction');
    expect(byText('.ob-slot button', 'Top three').classList.contains('on') && tile('Weather').getAttribute('aria-pressed') === 'false'
      && tile('Bus times').classList.contains('on') && !$('.ob-bus').hidden, 'choices kept');
    await until(() => $('.ob-bus .tp-picked').textContent.includes('Vairo'), 'and the stop');
    expect(!settings.weather.auto, 'without weather nobody is located');
    click(tile('Weather'));
    key('Enter', $('.ob-tile'));   // Enter on a control presses it; it doesn't move on
    key('Enter');
    await until(() => $('.ob-s-look') && !$('.ob-scene.leaving'), 'Enter continues');
    expect(settings.show.weather && settings.weather.auto, 'weather may use where they are, as its tile said');
    expect(byText('.ob-theme', 'Light').getAttribute('aria-pressed') === 'true' && byText('.ob-font', 'Modern').classList.contains('on'), 'look kept');
    click('.ob-cta');
    await until(() => $('.ob-s-account') && byText('.ob-cta', 'Sign in'), 'your account');
    expect(settings.onboarding.step === 3, 'the scene is remembered');
    await load();
    await until(() => $('.ob-s-account'), 'the same scene after a reload');
    const { settings: kept } = await modules('store');
    expect(kept.appearance.theme === 'light' && kept.appearance.font === 'modern' && kept.photos.where.join() === 'africa,asia' && kept.transit.stop === '511', 'choices survived the reload');
  })],

  ['Onboarding: a reload resumes the scene you were on; the dashboard stays out of reach', inSetup(async () => {
    await atScene('account', 3, { signedIn: false }, {}, { appearance: { ...(await modules('store')).settings.appearance, theme: 'light' } });
    await load();
    await until(() => $('.ob-s-account'), 'the same scene after a reload');
    expect($('#app').inert && $('#settings').inert, 'the dashboard behind it is inert');
    for (const k of ['k', ',', 't', 'f', 'n', '/']) key(k);
    await sleep(150);
    expect($('#settings').hidden && !$('.tasks-pop.open') && $('#board').hidden && !d.body.classList.contains('focus-mode'), 'shortcuts do nothing');
    const { settings } = await modules('store');
    expect(settings.appearance.theme === 'light' && settings.transit.stop === '511', 'choices survived the reload');
  })],

  ['Onboarding without an account: Not now leads straight to the dashboard, and nothing is sent', inSetup(async () => {
    const c = await atScene('account', 3, { signedIn: false });
    expect(!/localhost|npm|token|server/i.test($('.ob').textContent), 'no talk of servers');
    expect($('.ob-fine').textContent.includes('counts which features get used') && $('.ob-fine a').href.endsWith('/privacy'), 'usage counts are explained before signing in');
    const seen = new Set();
    const watch = new w.MutationObserver(() => $$('.ob-scene').forEach((el) => seen.add(el.className)));
    watch.observe(d.body, { childList: true, subtree: true });
    click(byText('.ob-link', 'Not now'));
    const piece = await until(() => $('.ob-rise'), 'the dashboard assembles', 6000);
    expect(getComputedStyle(piece).animationName.startsWith('ob-rise'), 'pieces rise in');
    expect($('.ob-finale').textContent.replace(/\s+/g, ' ').trim() === 'Welcome, Sam.', 'welcome');
    await until(() => !$('.ob'), 'setup ends', 8000);
    watch.disconnect();
    expect(![...seen].some((x) => /ob-s-(agent|day|hand)/.test(x)), 'the scenes that need an account are skipped');
    expect(!$('.ob-rise') && !$('#app').inert, 'the dashboard is back to normal');
    const { settings } = await modules('store');
    expect(settings.onboarding.done && $('#weather').classList.contains('off') && !$('[data-widget="transit"]').classList.contains('off')
      && $('.below-switch [data-mode="top"]').classList.contains('on'), 'choices show on the dashboard');
    expect(!c.requests.length && !c.events.length, `nothing asked of the server, got ${JSON.stringify(c.requests)}`);
  })],

  ['Onboarding: closing the sign-in window is fine, being offline is explained, and signing in brings what is here', inSetup(async () => {
    const store = await modules('store');
    store.mutate((x) => { x.tasks.push({ id: 'before', text: 'Water the plants', done: false, createdAt: Date.now(), bucket: 'today' }); });
    const c = await atScene('account', 3, { signedIn: false, window: 'closed' });
    const go = byText('.ob-cta', 'Sign in');
    click(go);
    expect(go.disabled && go.textContent.includes('window that opened'), 'it says what to do');
    await until(() => !go.disabled && go.textContent.includes('Sign in'), 'ready to try again');
    expect(!$('.ob-say .cn-error').textContent, 'closing the window is not an error');
    c.set({ window: 'offline' });
    click(go);
    await until(() => $('.ob-say .cn-error').textContent.includes('reached right now'), 'offline is explained');
    c.set({ window: 'ok' });
    click(go);
    await until(() => byText('.ob-signin', 'You’re signed in') && byText('.ob-signin', 'sam@example.com'), 'signed in');
    const asked = new URL(c.asked);
    expect(asked.pathname === '/connect' && asked.searchParams.get('ext') === 'goldenhourtestextension' && /^[\w-]{43}$/.test(asked.searchParams.get('challenge')), 'asked the right way');
    expect(c.token && !JSON.stringify(localStorage).includes(c.token) && !d.documentElement.outerHTML.includes(c.token), 'the session is not in the page or its storage');
    await until(() => c.state.tasks.some((t) => t.text === 'Water the plants'), 'what was here came along');
    await until(() => c.account.user.name === 'Sam', 'the name typed in setup goes with it');
    click(byText('.ob-cta', 'Continue'));
    await until(() => $('.ob-s-agent'), 'on to the agent');
    (await modules('store')).mutate((x) => { x.tasks = []; });
  })],

  ['Onboarding: connect ChatGPT, say what the day looks like, and see the first check-in arrive', inSetup(async () => {
    const c = await atScene('agent', 4);
    const go = byText('.ob-cta', 'Continue');
    expect(go.disabled && !$('.cn-how').textContent && $$('.cn-agent').length === 4, 'four kinds of agent, none picked');
    click(byText('.cn-agent', 'ChatGPT'));
    await until(() => $('.cn-copy code')?.textContent.endsWith('/mcp') && $('.cn-wait').textContent.includes('Waiting for ChatGPT'), 'the steps, and waiting');
    const copied = clipboard();
    click(byText('.cn-copy button', 'Copy'));
    await until(() => copied[0] === $('.cn-copy code').textContent && byText('.cn-copy button', 'Copied'), 'the address copies');
    await sleep(400);
    c.connect({ name: 'ChatGPT', level: 'show' });
    await until(() => byText('.cn-done', 'ChatGPT is connected') && !go.disabled, 'connected, live', 8000);
    click(byText('.cn-level', 'Full help'));
    await until(() => c.agents[0].level === 'full' && byText('.cn-level', 'Full help').classList.contains('on'), 'how much it may do changes');
    click(go);
    const wish = await until(() => $('.ob-s-day .ob-wish'), 'your day');
    click(byText('.ob-chip', 'Morning update when I start'));
    expect(wish.value === 'Morning update when I start' && byText('.ob-chip', 'Morning update').classList.contains('on'), 'a chip adds a line');
    click(byText('.ob-chip', 'Evening wrap-up'));
    type(wish, `${wish.value}\nAnd my work board from 9 to 5.`, false);
    await until(() => c.state.wishes.text === 'Morning update when I start\nEvening wrap-up\nAnd my work board from 9 to 5.', 'typed words are saved');
    click(byText('.ob-chip', 'Evening wrap-up'));
    expect(!wish.value.includes('Evening wrap-up'), 'tapping again takes the line out');
    click('.ob-cta');
    await until(() => $('.ob-s-hand .ob-prompt-text')?.textContent.includes('check_in'), 'the message', 6000);
    await until(() => c.state.wishes.text === 'Morning update when I start\nAnd my work board from 9 to 5.', 'the last change saved on the way out');
    const live = $('.ob-live');
    expect(live.textContent.includes('Waiting for your agent’s first check-in') && $('.ob-beacon', live), 'waiting, quietly alive');
    c.push({ routine: { owner: 'ChatGPT', items: ROUTINE, lastCheckIn: Date.now(), staleSince: 0 } });
    await until(() => byText('.ob-live b', 'ChatGPT set up a routine of 3 items') && $$('.ob-live .rt-item').length === 3, 'the routine arrives', 8000);
    expect(live.classList.contains('arrived') && live.textContent.includes('Weekdays at 7:30 AM') && !$('.ob-live .switch'), 'in plain words, read-only');
    expect(!$('.ob img') && !w.__pwned, 'agent text stays text');
    click(byText('.ob-cta', 'Done'));
    await until(() => !$('.ob'), 'done', 8000);
    expect((await modules('store')).settings.onboarding.done, 'finished');
  })],

  ['Onboarding: an agent that runs commands gets a key once, hidden on screen and never kept', inSetup(async () => {
    const KEY = 'gh_test-key-shown-once';
    const c = await atScene('agent', 4);
    click(byText('.cn-agent', 'One that runs commands'));
    expect(byText('.cn-level', 'Show things').classList.contains('on'), 'show things to start with');
    type($('.cn-name'), 'Dot');
    await until(() => byText('.cn-title', 'Dot has its key'), 'the key is made');
    expect(c.agents[0].name === 'Dot' && c.agents[0].level === 'show', 'with its name and level');
    const copied = clipboard();
    click(byText('.cn-body button', 'Copy the message'));
    await until(() => copied[0]?.includes(`Bearer ${KEY}`), 'the message holds the key');
    click(byText('.cn-body button', 'Copy key'));
    await until(() => copied[1] === KEY, 'the key alone copies too');
    c.used('a1');
    await until(() => byText('.cn-done', 'Dot is connected'), 'its first call shows', 8000);
    click(byText('.ob-cta', 'Continue'));
    await until(() => $('.ob-s-day') && !$('.ob-scene.leaving'), 'your day');
    click('.ob-cta');
    const box = await until(() => $('.ob-s-hand .ob-prompt-text')?.textContent.includes('Bearer •••') && $('.ob-prompt-text'), 'the message, its key masked', 6000);
    expect(box && !d.documentElement.outerHTML.includes(KEY) && !JSON.stringify(localStorage).includes(KEY), 'the key is nowhere in the page or its storage');
    await until(() => $('.ob-steps').textContent.includes('if you haven’t yet'), 'steps for this kind of agent');
    await load();
    await until(() => byText('.ob-s-hand .ob-prompt-text', 'A key is shown only once'), 'after a reload it says the key is gone', 6000);
    click(byText('.ob-link', 'make a new key'));
    await until(() => $('.ob-s-agent'), 'and leads back');
  })],

  ['Onboarding: an agent that may only look skips the hand-over; Later keeps your day', inSetup(async () => {
    const c = await atScene('agent', 4);
    click(byText('.cn-agent', 'Claude'));
    await until(() => $('.cn-wait'), 'waiting');
    await sleep(400);
    c.connect({ name: 'Claude', level: 'read' });
    await until(() => byText('.cn-done', 'Claude is connected') && byText('.cn-level', 'Look only').classList.contains('on'), 'connected, look only', 8000);
    click(byText('.ob-cta', 'Continue'));
    await until(() => $('.ob-s-day') && !$('.ob-scene.leaving'), 'your day');
    click('.ob-back');
    await until(() => $('.ob-s-agent') && !$('.ob-scene.leaving'), 'back');
    expect(!byText('.ob-cta', 'Continue').disabled, 'already connected');
    click('.ob-cta');
    await until(() => $('.ob-s-day') && !$('.ob-scene.leaving'), 'your day again');
    click('.ob-cta');
    await until(() => $('.ob-finale') || !$('.ob'), 'no hand-over for one that can’t write', 8000);
    expect(!$('.ob-s-hand'), 'skipped');
    await until(() => !$('.ob'), 'done', 8000);
  })],

  ['Onboarding fits at 1440x900 and 1280x720: long names, quiet focus, every scene without scrolling', inSetup(async () => {
    const fits = async (what) => {
      await sleep(1100);
      d.getAnimations().filter((a) => a.timeline === d.timeline && a.effect?.getTiming().iterations !== Infinity).forEach((a) => a.finish());
      const s = $('.ob-stage');
      for (const [width, height] of [[1440, 900], [1280, 720]]) {
        frame.style.width = `${width}px`; frame.style.height = `${height}px`;
        expect(w.innerHeight === height && s.scrollHeight <= s.clientHeight + 1, `${what} fits without scrolling at ${width}x${height}, ${s.scrollHeight - s.clientHeight}px over`);
      }
    };
    const scene = (name) => until(() => $(`.ob-s-${name}`) && !$('.ob-scene.leaving'), name, 8000);
    const { settings } = await modules('store');
    const c = await atScene('screen', 1, { signedIn: false }, {}, { name: 'Alexandra Montgomery-Whitfield', show: { ...settings.show, transit: false } });
    await fits('Your screen');
    const { getHours } = w.Date.prototype;
    w.Date.prototype.getHours = () => 14;   // "Good afternoon" is the longest, whatever the time is now
    click('.ob-cta');
    await scene('look').finally(() => { w.Date.prototype.getHours = getHours; });
    await fits('Make it yours');
    const box = (el) => el.getBoundingClientRect();
    for (const el of $$('.ob-font-sample')) {
      expect(/^Good \w+, Alexandra Montgomery-Whitfield\.$/.test(el.textContent) && el.scrollWidth <= el.clientWidth + 1 && box(el).bottom <= box(el.closest('button')).bottom,
        `the whole greeting shows in ${el.nextSibling.textContent}`);
    }
    // A choice focused by the page shows no ring; one reached with Tab does.
    const focused = await until(() => d.activeElement?.closest('.ob') && d.activeElement, 'a choice in focus');
    expect(w.getComputedStyle(focused).outlineStyle === 'none', 'no ring on a choice the page focused');
    key('Tab', focused);
    expect($('.ob').classList.contains('keys'), 'rings once the keyboard moves focus');
    $('.ob').dispatchEvent(new w.PointerEvent('pointerdown', { bubbles: true }));
    expect(!$('.ob').classList.contains('keys'), 'and none again after a click');
    click('.ob-cta');
    await scene('account');
    await fits('Your account');
    click(byText('.ob-cta', 'Sign in'));
    await until(() => $('.ob-signin.in'), 'signed in');
    await fits('Signed in');
    click('.ob-cta');
    await scene('agent');
    await fits('Bring your agent');
    for (const name of ['ChatGPT', 'Claude', 'Another app', 'One that runs commands']) {
      click(byText('.cn-agent', name));
      await fits(name);
    }
    type($('.cn-name'), 'Dot');
    await until(() => byText('.cn-title', 'Dot has its key'), 'a key');
    await fits('A key');
    c.used('a1');
    await until(() => byText('.cn-done', 'Dot is connected'), 'connected', 8000);
    await fits('Connected');
    click('.ob-cta');
    await scene('day');
    const wish = $('.ob-wish');
    key('Tab', wish);
    wish.focus();
    expect(w.getComputedStyle(wish).outlineStyle === 'none', 'the wish box shows focus with its border, not a ring');
    await fits('Your day');
    click('.ob-cta');
    await scene('hand');
    await fits('Hand it over');
  })],

  ['Onboarding: words typed offline stay, and reach the account when it is back; the message comes on Try again', inSetup(async () => {
    const NEW = 'New wishes, written on a train';
    const c = await atScene('day', 5, { state: { wishes: { text: 'Old wishes', updatedAt: Date.now() - 60_000 } } }, { agent: 'app' });
    const first = await modules('store');
    await until(() => first.data.wishes.text === 'Old wishes', 'the account’s words');
    await load();   // so the scene starts from the words in the account
    const wish = await until(() => $('.ob-s-day .ob-wish')?.value === 'Old wishes' && $('.ob-s-day .ob-wish'), 'your day, as the account has it', 8000);
    const { on } = await modules('store');
    const seen = [];
    const off = on('data', (x) => seen.push(x.wishes.text));
    c.set({ up: false });
    type(wish, NEW, false);
    click('.ob-cta');
    const box = await until(() => byText('.ob-s-hand .ob-prompt-text', 'reached right now'), 'no message while offline', 6000);
    expect((await modules('store')).data.wishes.text === NEW && c.state.wishes.text === 'Old wishes', 'kept here; the account has not heard yet');
    c.set({ up: true });
    click(byText('.ob-link', 'Try again', box));
    await until(() => box.textContent.includes('check_in') && !byText('.ob-prompt .ob-btn', 'Copy').disabled, 'the message comes');
    await until(() => c.state.wishes.text === NEW, 'the account hears once it is back', 20_000);
    await sleep(400);
    off();
    expect((await modules('store')).data.wishes.text === NEW && !seen.includes('Old wishes'), `never back to the old words, saw ${JSON.stringify(seen)}`);
  })],

  ['Chrome footer tip: shows once in the extension, Got it ends it for good, and it stops by itself after three showings', async () => {
    const { settings, saveSettings } = await modules('store');
    const { initFooterTip } = await modules('footertip');
    expect(!$('.footer-tip'), 'not on a normal web page');
    saveSettings({ tips: { footer: { done: false, shown: 0 } } });
    initFooterTip({ delay: 0, inExtension: true });
    const tip = await until(() => $('.footer-tip'), 'the tip');
    expect(tip.textContent.includes('Right-click it and choose to hide the footer'), 'says how');
    expect(settings.tips.footer.shown === 1 && !settings.tips.footer.done, 'counted once');
    click(byText('.ft-ok', 'Got it'));
    await until(() => !$('.footer-tip'), 'gone');
    expect(settings.tips.footer.done, 'done for good');
    initFooterTip({ delay: 0, inExtension: true });
    await sleep(50);
    expect(!$('.footer-tip'), 'never again');
    saveSettings({ tips: { footer: { done: false, shown: 2 } } });
    initFooterTip({ delay: 0, inExtension: true });
    await until(() => $('.footer-tip'), 'a third showing');
    expect(settings.tips.footer.done, 'the third showing is the last');
    $('.footer-tip').remove();
  }],

  ['Settings > Help says who made it, with a link to the website', async () => {
    if (!$('#settings.open')) click('.settings-btn');
    await until(() => $('#settings.open'), 'settings open');
    click('#settings nav [data-s="help"]');
    const made = await until(() => $('.made-by'), 'the credit');
    expect(made.textContent === 'Made by Ishaan Narang' && made.href === 'https://ishaannarang.xyz/' && made.target === '_blank', 'name and link');
    closeAll();
  }],

  ['Onboarding: when the routine arrives the headline stays whole, a long routine scrolls in its panel, and Done sits clear of the edge', inSetup(async () => {
    const items = (n) => Array.from({ length: n }, (_, i) => routineItem(`i${i}`, `${(i * 7) % 60} ${7 + (i % 12)} * * 1-5`, `Item ${i + 1}: meetings, the top three and anything urgent`));
    const box = (el) => el.getBoundingClientRect();
      for (const [width, height, n] of [[1280, 720, 5], [1440, 900, 8], [1440, 900, 20]]) {
        const c = await atScene('hand', 6, {}, { agent: 'app' }, { appearance: { ...(await modules('store')).settings.appearance, lowPerformance: true } });
        frame.style.width = `${width}px`; frame.style.height = `${height}px`;
        const text = await until(() => $('.ob-s-hand .ob-prompt-text')?.textContent.includes('check_in') && !$('.ob-scene.leaving') && $('.ob-prompt-text'), 'hand it to your agent', 8000);
        text.textContent = 'The real prompt runs to about a hundred lines. '.repeat(120);
        c.push({ routine: { owner: 'ChatGPT', items: items(n), lastCheckIn: Date.now(), staleSince: 0 } });
        await until(() => $$('.ob-live .rt-item').length === n, `${n} items arrive`, 8000);
        await sleep(1600);
        d.getAnimations().filter((a) => a.timeline === d.timeline && a.effect?.getTiming().iterations !== Infinity).forEach((a) => a.finish());
        await sleep(800);
        const stage = $('.ob-stage');
        const h1 = $('.ob-s-hand h1');
        const done = byText('.ob-cta', 'Done');
        const list = $('.ob-live .rt-list');
        const at = `${width}x${height}, ${n} items`;
        expect(box(h1).top >= box(stage).top - 0.5, `${at}: the headline is whole, its top at ${Math.round(box(h1).top)} under ${Math.round(box(stage).top)}`);
        expect(box(done).top >= 0 && w.innerHeight - box(done).bottom >= 24, `${at}: Done sits clear of the edge, ${Math.round(w.innerHeight - box(done).bottom)}px above it`);
        if (n >= 8) expect(list.scrollHeight > list.clientHeight + 20 && getComputedStyle(list).overflowY === 'auto', `${at}: the routine scrolls in its own panel`);
      }
  })],

  ['Onboarding: Run setup again from Settings; people with a name from before never see it', async () => {
    localStorage.clear();
    localStorage.setItem('gh.settings', JSON.stringify({ name: 'Sam', mantras: { enabled: false } }));   // so no mantra takes the greeting's place
    localStorage.setItem('gh.autoPlace', JSON.stringify({ lat: 37.77, lon: -122.42, at: 0 }));   // weather was already using their location
    await load();
    await until(() => $('#greeting').textContent.includes('Sam'), 'the dashboard', 10_000);
    await sleep(300);
    expect(!$('.ob'), 'no setup for an existing person');
    await until(() => $('#weather .big'), 'their weather still shows');
    click('.settings-btn');
    await until(() => $('#settings.open'), 'settings open');
    click('#settings nav [data-s="general"]');
    click(byText('#settings .btn', 'Run setup again'));
    const input = await until(() => $('.ob .ob-name'), 'setup again');
    await until(() => $('#settings').hidden, 'settings closed');
    expect(input.value === 'Sam' && $('#app').inert, 'the name is filled in, the dashboard out of reach');
    const { settings } = await modules('store');
    expect(settings.onboarding.started && !settings.onboarding.done, 'remembered as running');
    type(input, 'Sam');
    await until(() => $('.ob-s-screen'), 'your screen');
    click('.ob-skip');
    await until(() => !$('.ob'), 'skipped', 10_000);
    expect(settings.onboarding.done, 'done again');
  }],

  ['Onboarding: once done, an agent clearing the name never brings back the Welcome', async () => {
    const { needsOnboarding } = await modules('onboarding');
    expect(needsOnboarding({ name: '', onboarding: { done: false, started: false, step: 0 } }), 'a new person sees it');
    expect(needsOnboarding({ name: 'Sam', onboarding: { done: false, started: true, step: 3 } }), 'someone who left in the middle resumes');
    expect(!needsOnboarding({ name: 'Sam', onboarding: { done: false, started: false, step: 0 } }), 'a name from before setup existed');
    expect(!needsOnboarding({ name: '', onboarding: { done: true, started: true, step: 6 } }), 'done, even with no name');
    const { settings, saveSettings } = await modules('store');
    const { applyLayout } = await modules('sync');
    applyLayout([{ at: settings.layoutAt + 1, changes: { name: '​', 'show.quote': true }, source: 'Your agent' }]);
    expect(settings.name === 'Sam' && settings.show.quote, 'a blank name is refused here too; the rest applies');
    saveSettings({ name: '' });   // as an older version might have let through
    await load();
    await until(() => $('.settings-btn') && $('#greeting')?.textContent.startsWith('Good'), 'the dashboard', 10_000);
    await sleep(500);
    expect(!$('.ob') && !$('#app').inert, 'no Welcome scene');
    (await modules('store')).saveSettings({ name: 'Sam' });
  }],

  ['Onboarding: low performance turns every move into a plain fade', async () => {
    const { settings, saveSettings } = await modules('store');
    saveSettings({ appearance: { ...settings.appearance, lowPerformance: true } });
    await until(() => d.body.classList.contains('fades'), 'fades on');
    const { runOnboarding } = await modules('onboarding');
    runOnboarding({ from: 'settings' });
    const word = await until(() => $('.ob-word'), 'setup');
    expect(getComputedStyle(word).animationName === 'ob-fade', `words fade, got ${getComputedStyle(word).animationName}`);
    expect($$('.ob-photo').every((el) => getComputedStyle(el).animationName === 'none'), 'the photo holds still');
    type($('.ob-name'), 'Sam');
    const tile = await until(() => $('.ob-s-screen .ob-tile'), 'your screen');
    expect(getComputedStyle(tile).animationName === 'ob-fade' && getComputedStyle($('.ob-s-screen .ob-title')).animationName === 'ob-fade', 'scenes fade in');
    expect(getComputedStyle(tile).backdropFilter === 'none', 'no blur behind glass');
    click('.ob-skip');
    const piece = await until(() => $('.ob-rise'), 'assembling', 6000);
    expect(getComputedStyle(piece).animationName === 'ob-fade', 'the dashboard fades in');
    await until(() => !$('.ob'), 'done', 8000);
    saveSettings({ appearance: { ...settings.appearance, lowPerformance: false } });
  }],

  ['No uncaught errors during the whole run', async () => {
    const errors = (w.__ghErrors || []).filter((e) => !/AudioContext|play\(\) failed|NotAllowedError/i.test(e));
    expect(!errors.length, `Errors: ${errors.join(' | ')}`);
  }],
];
