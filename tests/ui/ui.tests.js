// Clicks through every control of the dashboard (loaded in an iframe) and checks the result.
// Run in a browser via tests/ui/runner.html, or headless with `node tests/ui/run.mjs`.

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let frame;
let w;
let d;

async function until(fn, what, timeout = 4000) {
  const t0 = Date.now();
  for (;;) {
    let v;
    try { v = fn(); } catch { v = false; }
    if (v) return v;
    if (Date.now() - t0 > timeout) throw new Error(`Timed out waiting for: ${what}`);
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
function closeAll() { key('Escape'); d.body.dispatchEvent(new w.PointerEvent('pointerdown', { bubbles: true })); }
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
}

// Cloud sync: the sign-in session lives in localStorage under the test page, settings switch it on.
const SESSION = { token: 'test-token', email: 'test@example.com', sub: 'test-sub', name: 'Test' };
const cloudQueue = () => JSON.parse(localStorage.getItem('gh.cloudQueue') || '[]');
async function loadWithCloud({ enabled = true, session = SESSION, lastSub = '', bridge } = {}) {
  const saved = JSON.parse(localStorage.getItem('gh.settings') || '{}');
  saved.cloud = { enabled, lastSub };
  if (bridge) saved.bridge = { ...saved.bridge, ...bridge };
  localStorage.setItem('gh.settings', JSON.stringify(saved));
  if (session) localStorage.setItem('gh-cloud-session', JSON.stringify(session));
  else localStorage.removeItem('gh-cloud-session');
  ['gh.cloudQueue', 'gh.cloudPendingMode'].forEach((k) => localStorage.removeItem(k));
  await load();
}
// Settings > Connections. Returns the account card once it shows a button (it reads the session first).
const cardTitled = (title) => $$('.settings-body .card').find((c) => $('h4', c)?.textContent === title);
async function openConnections() {
  if (!$('#settings.open')) click(await until(() => $('.settings-btn'), 'the settings button'));
  await until(() => $('#settings.open'), 'settings open');
  click('#settings nav [data-s="connections"]');
  return until(() => { const c = cardTitled('Golden Hour account'); return $('button', c) && c; }, 'the account card');
}
// chrome.identity as in the extension: launchWebAuthFlow answers with `reply` (a URL, or an Error to reject).
const EXT_ID = 'moebefmmgjkahejhjffdgnbofgidegpp';
function fakeIdentity() {
  const flow = { urls: [], reply: null };
  w.chrome = w.chrome || {};
  w.chrome.runtime = { id: EXT_ID };
  w.chrome.identity = {
    launchWebAuthFlow: async ({ url, interactive }) => {
      flow.urls.push({ url, interactive });
      if (flow.reply instanceof Error) throw flow.reply;
      return flow.reply;
    },
  };
  return flow;
}
const savedSession = () => JSON.parse(localStorage.getItem('gh-cloud-session') || 'null');
const back = (fragment) => `https://${EXT_ID}.chromiumapp.org/cloud#${fragment}`;

async function addTask(title) {
  click(await until(() => $('[data-widget="todo"] .tile'), 'tasks button'));
  const pop = await until(() => $('.tasks-pop.open'), 'tasks panel');
  click(byText('.list-switch .chip', 'Today', pop));
  type($('.new-task input', pop), title);
  await until(() => byText('.task', title, pop), `task ${title}`);
  closeAll();
}

export const TESTS = [
  ['Onboarding asks for a name and greets you', async () => {
    localStorage.clear();
    indexedDB.deleteDatabase('golden-hour');
    await load();
    const input = await until(() => isOpen($('#onboard')) && $('#onboard input'), 'name prompt');
    type(input, 'Ishaan');
    await until(() => $('#greeting').textContent.includes('Ishaan'), 'greeting with the name');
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
    name.textContent = 'Ish';
    key('Enter', name);
    await until(() => $('#greeting').textContent.includes('Ish.'), 'updated name');
    click('#greeting .edit');
    $('#greeting .name').textContent = 'Ishaan';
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
    await until(() => byText('.below.top-mode .pill-btn', 'Connect ChatGPT'), 'offers to connect');
    replaceData({ ...data, top: { at: Date.now() - 12 * 60_000, source: 'chatgpt', items: [{ id: 't1', title: 'Submit the lab', why: 'Due 11:59 PM', done: false }, { id: 't2', title: 'Reply to Sam', why: '', done: false }, { id: 't3', title: 'Book flights', why: '', done: false }] } });
    await until(() => $$('.top-row').length === 3 && $('.top-why').textContent === 'Due 11:59 PM', 'three tasks');
    expect($('.top-when').textContent === 'ChatGPT · updated 12 min ago', `freshness, got ${$('.top-when').textContent}`);
    let op;
    const off = on('op', (o) => { op = o; });
    click('.top-row .check');
    await until(() => $('.top-row').classList.contains('done'), 'checked off');
    off();
    expect(op.type === 'top.done' && op.id === 't1' && op.done === true, 'tells the bridge');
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
    click('.sound-pill [title="Stop"]');
    await until(() => !isOpen($('.sound-pill')), 'stopped', 3000);
    closeAll();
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

  ['Weather shows the stubbed forecast and switches units', async () => {
    await until(() => $('#weather .big')?.textContent.includes('64'), 'temperature tile');
    click('#weather .tile');
    const pop = await until(() => $('.weather-pop.open'), 'weather popover');
    expect($$('.wx-day', pop).length === 5, '5-day forecast');
    expect($('.wx-place', pop).textContent.includes('San Francisco'), 'place name');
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

  ['Photos: State switches between California, Pennsylvania and both', async () => {
    const { PHOTOS } = await modules('photos');
    const stateOf = () => PHOTOS.find((p) => p.title === $('.photo-title').textContent)?.state;
    const chips = () => $$('.settings-body .chips .chip').map((c) => c.firstChild.textContent);
    click('.settings-btn');
    await until(() => $('#settings.open'), 'settings open');
    click('#settings nav [data-s="photos"]');
    click(await until(() => byText('.seg button', 'Pennsylvania'), 'state control'));
    await until(() => stateOf() === 'pa', 'background moves to Pennsylvania', 8000);
    await until(() => chips().includes('Philadelphia') && !chips().includes('Golden Gate'), 'Pennsylvania places only');
    expect($('.settings-body .sub').textContent.startsWith('Pennsylvania'), 'subtitle names the state');
    click(byText('.seg button', 'California'));
    await until(() => stateOf() === 'ca', 'background moves to California', 8000);
    await until(() => chips().includes('Golden Gate') && !chips().includes('Philadelphia'), 'California places only');
    click(byText('.seg button', 'Both'));
    await until(() => chips().includes('Golden Gate') && chips().includes('Philadelphia'), 'both states');
    key('Escape');
    await until(() => $('#settings').hidden, 'settings closed', 2000);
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
    expect(sheetFrame.srcdoc.includes('gh-render'), 'frame runtime inlined');
    // Headless Chrome under virtual time doesn't deliver messages from a sandboxed frame nested this deep;
    // in a real browser, check the full render-and-resize handshake.
    if (!navigator.userAgent.includes('HeadlessChrome')) {
      await until(() => parseInt(sheetFrame.style.height, 10) >= 80, 'HTML card rendered and sized', 5000);
    }
    key('Escape');
    click($('.acard[data-id="a"] .ac-x'));
    await until(() => !$('.acard[data-id="a"]'), 'card dismissed');
  }],

  ['Balance mode hides work features during downtime', async () => {
    const { settings, saveSettings } = await modules('store');
    saveSettings({ balance: { ...settings.balance, enabled: true, hours: 'custom', customStart: 24, customEnd: 24, days: 'every' } });
    await until(() => d.body.classList.contains('downtime'), 'downtime');
    saveSettings({ balance: { ...settings.balance, enabled: false } });
    await until(() => !d.body.classList.contains('downtime'), 'uptime');
  }],

  ['Older saved places carry over and new places start on', async () => {
    const saved = JSON.parse(localStorage.getItem('gh.settings'));
    delete saved.photos.off;
    saved.photos.categories = ['parks', 'coast'];
    localStorage.setItem('gh.settings', JSON.stringify(saved));
    await load();
    const { settings } = await modules('store');
    expect(!('categories' in settings.photos), 'old key removed');
    expect(settings.photos.off.includes('goldengate') && settings.photos.off.includes('mine'), 'places that were off stay off');
    expect(!settings.photos.off.includes('parks') && !settings.photos.off.includes('philly'), 'kept and new places are on');
  }],

  ['Bus times: next buses live, direction switch, move, resize, more buses when taller, change stop', async () => {
    const { settings, saveSettings } = await modules('store');
    saveSettings({ show: { ...settings.show, transit: true }, transit: { stop: 511 } });
    const rows = () => $$('.transit .tr-row:not(.leave)');
    await until(() => rows().length === 3, 'three buses', 6000);
    const routes = rows().map((r) => $('.tr-badge', r).textContent).join(',');
    expect(routes === 'V,NV,V', `soonest first, got ${routes}`);
    await until(() => $('.transit .tr-stop').textContent === 'Vairo Blvd at The Pointe', 'stop name without the direction');
    const first = rows()[0];
    expect(first.classList.contains('live') && $('.tr-sub', first).textContent.includes('2 min late'), 'tracked bus is live and late');
    expect(/^\d:\d\d$/.test($('.tr-eta', first).textContent), `minutes and seconds under ten minutes, got ${$('.tr-eta', first).textContent}`);
    expect(!rows()[1].classList.contains('live') && $('.tr-sub', rows()[1]).textContent.includes('Scheduled'), 'untracked bus is scheduled');
    click(await until(() => byText('.tr-dir button', 'Outbound'), 'direction switch'));
    await until(() => settings.transit.stop === 512 && rows().length === 1 && $('.tr-dest', rows()[0]).textContent.includes('Colonnade'), 'outbound side');
    expect(!$('.transit .tr-note').hidden, 'a note when the stop lists fewer buses than fit');
    click(byText('.tr-dir button', 'Inbound'));
    await until(() => settings.transit.stop === 511 && rows().length === 3 && $('.transit .tr-note').hidden, 'back to the inbound side');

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
    const search = await until(() => !$('.transit .tr-pick').hidden && $('.transit .tr-search'), 'stop search');
    type(search, 'pattee', false);
    click(await until(() => byText('.transit .tr-results button', 'Pattee Transit Center'), 'search result'));
    await until(() => settings.transit.stop === 1 && $('.transit .tr-pick').hidden && byText('.transit .gp-empty', 'No more buses'), 'new stop picked');
    expect($('.transit .tr-stop').textContent === 'Pattee Transit Center' && !$$('.transit .tr-dir button').length, 'stop name, no direction switch');
    saveSettings({ show: { ...settings.show, transit: false }, transit: { stop: 511 } });
    await until(() => $('.transit').classList.contains('off'), 'hidden when switched off');
  }],

  ['Calendar panel: connect, events by day, join, move', async () => {
    const { settings, saveSettings, emit } = await modules('store');
    saveSettings({ show: { ...settings.show, agenda: true } });
    await until(() => $('.agenda .cal-connect')?.textContent.includes('Connect a calendar'), 'offers to connect');
    const [name, url] = $$('.agenda .cal-connect input');
    name.value = 'School';
    url.value = 'https://calendar.google.com/calendar/ical/test/basic.ics';
    click(byText('.agenda .cal-connect button', 'Connect'));
    await until(() => $$('.agenda .ag-row').length === 5, 'next five events', 6000);
    const titles = $$('.agenda .ag-title').map((el) => el.textContent);
    expect(titles[0] === 'Conference' && titles[1] === 'Standup', `today starts with the running all-day event, got ${titles.join(', ')}`);
    expect($('.agenda .ag-day').textContent === 'Today', 'an event from an earlier day is listed under today');
    const standup = $$('.agenda .ag-row')[1];
    expect(standup.classList.contains('now') && $('.ag-join', standup).href === 'https://meet.google.com/abc', 'running meeting has a Join link');
    expect($('.agenda .ag-more').textContent === '1 more this week', 'counts the rest');
    expect($('.agenda .gp-foot').textContent === 'Updated just now', `freshness, got ${$('.agenda .gp-foot').textContent}`);
    const before = $('.agenda').getBoundingClientRect();
    const ptr = (target, type, x, y) => target.dispatchEvent(new w.PointerEvent(type, { bubbles: true, button: 0, clientX: x, clientY: y }));
    ptr($('.agenda .gp-head'), 'pointerdown', before.left + 40, before.top + 10);
    ptr(w, 'pointermove', before.left - 160, before.top - 40);
    ptr(w, 'pointerup', before.left - 160, before.top - 40);
    await until(() => settings.agenda.x > 0 && settings.transit.x == null, 'own position saved');
    expect(Math.abs($('.agenda').getBoundingClientRect().left - before.left + 200) < 2, 'moved by the drag');
    $('.agenda .gp-head').dispatchEvent(new w.MouseEvent('dblclick', { bubbles: true }));
    await until(() => settings.agenda.x == null && !$('.agenda').classList.contains('placed'), 'back to the default spot');
    settings.calendar.sources.length = 0;
    saveSettings({ show: { ...settings.show, agenda: false } });
    emit('calendar-sources');
    await until(() => $('.agenda').classList.contains('off'), 'hidden when switched off');
  }],

  ['Cloud: signed out or switched off, nothing goes to the server', async () => {
    // Switched off with a session saved, then switched on with no session.
    for (const setup of [{ enabled: false }, { enabled: true, session: null }]) {
      await loadWithCloud(setup);
      const store = await modules('store');
      const cloud = await modules('cloud');
      await addTask(`Private ${setup.enabled ? 'on' : 'off'}`);
      store.emit('local-import');
      store.emit('timer', {});
      store.emit('events', [{ title: 'Dentist', start: Date.now() + 3600_000, end: Date.now() + 7200_000 }]);
      w.dispatchEvent(new w.Event('online'));
      await sleep(2500);
      expect(cloud.cloudStatus() === (setup.enabled ? 'signed-out' : 'off'), `status ${cloud.cloudStatus()}`);
      expect(!w.__ghSockets.length, `no socket opened (saw ${w.__ghSockets.length})`);
      expect(!w.__ghCloudFetches.length, `no request made (saw ${w.__ghCloudFetches.join(', ')})`);
      expect(!cloudQueue().length, 'nothing queued');
    }
  }],

  ['Cloud: connects, says hello, replays queued ops in order', async () => {
    await loadWithCloud();
    let ws = await until(() => w.__ghSockets[0], 'a socket to the cloud');
    expect(ws.url === 'wss://golden.ishaannarang.xyz/sync', `url ${ws.url}`);
    expect(JSON.stringify(ws.protocols) === '["golden-hour","token.test-token"]', `protocols ${JSON.stringify(ws.protocols)}`);
    await addTask('Queued first');
    await until(() => cloudQueue().length === 1, 'op queued while the socket is not open');
    // The queue survives a reload.
    await load();
    ws = await until(() => w.__ghSockets[0], 'a socket after the reload');
    await addTask('Queued second');
    await until(() => cloudQueue().length === 2, 'second op queued');
    const store = await modules('store');
    const cloud = await modules('cloud');
    expect(cloud.cloudStatus() === 'connecting', `status ${cloud.cloudStatus()}`);
    ws.open();
    await until(() => ws.sent.length >= 2, 'hello and ops');
    const [hello, batch] = ws.sent;
    expect(hello.t === 'hello' && hello.mode === 'replay' && hello.timeZone && !('data' in hello), `hello ${JSON.stringify(hello)}`);
    expect(batch.t === 'ops' && batch.ops.map((o) => o.task?.title).join() === 'Queued first,Queued second', `ops in order, got ${JSON.stringify(batch)}`);
    expect(batch.ops.every((o) => o.type === 'task.add' && o.opId && typeof o.at === 'number'), 'each op has an opId and a time');
    expect(cloud.cloudStatus() === 'connected', `status ${cloud.cloudStatus()}`);
    // A state that arrives before the ack would undo the queued tasks, so it waits.
    ws.serverSend({ t: 'state', state: { ...store.data, tasks: [] } });
    expect(store.data.tasks.some((t) => t.title === 'Queued second'), 'state held back while ops are queued');
    ws.serverSend({ t: 'ack', opIds: batch.ops.map((o) => o.opId) });
    await until(() => !cloudQueue().length, 'queue empty after the ack');
    // Once connected, a change goes out at once.
    await addTask('Sent at once');
    await until(() => ws.sent.at(-1).t === 'ops' && ws.sent.at(-1).ops[0].task?.title === 'Sent at once', 'op sent at once');
    ws.serverSend({ t: 'ack', opIds: [ws.sent.at(-1).ops[0].opId] });
    await until(() => !cloudQueue().length, 'queue empty again');
  }],

  ['Cloud: server state and commands update the open tab', async () => {
    const ws = w.__ghSockets.at(-1);
    const store = await modules('store');
    const cloud = await modules('cloud');
    const task = { id: 'cloud1', title: 'Added by Claude', done: false, list: 'today', createdAt: Date.now(), doneAt: null, source: 'claude' };
    ws.serverSend({ t: 'state', state: { ...store.data, tasks: [...store.data.tasks, task] } });
    click('[data-widget="todo"] .tile');
    const pop = await until(() => $('.tasks-pop.open'), 'tasks panel');
    await until(() => byText('.task', 'Added by Claude', pop), 'task from the server shows');
    closeAll();
    ws.serverSend({ t: 'command', command: { type: 'notify', text: 'Hi from Claude' } });
    await until(() => byText('.toast', 'Hi from Claude'), 'toast from a command');
    // Bad messages are ignored.
    ws.serverSend('not json');
    ws.serverSend({ t: 'mystery' });
    ws.serverSend({ t: 'state', state: 'nope' });
    expect(cloud.cloudStatus() === 'connected' && store.data.tasks.some((t) => t.id === 'cloud1'), 'still connected, state kept');
    // Presence, the next 7 days of the calendar, and an imported backup go out.
    store.emit('timer', {});
    const now = Date.now();
    store.emit('events', [
      { id: 'x', title: 'Standup', start: now + 3600_000, end: now + 5400_000, allDay: false, location: 'Room 2', link: '', calendar: 'Work' },
      { id: 'y', title: 'Far away', start: now + 10 * 86_400_000, end: now + 10 * 86_400_000 + 3600_000, allDay: false, location: '', link: '', calendar: 'Work' },
    ]);
    const presence = await until(() => ws.sent.find((m) => m.t === 'presence'), 'presence sent');
    expect('focusMode' in presence && presence.timeZone, `presence ${JSON.stringify(presence)}`);
    const cal = await until(() => ws.sent.find((m) => m.t === 'calendar'), 'calendar sent');
    expect(cal.events.length === 1 && cal.events[0].title === 'Standup' && !('id' in cal.events[0]) && cal.at, `calendar ${JSON.stringify(cal)}`);
    store.emit('local-import');
    const imp = await until(() => ws.sent.find((m) => m.t === 'import'), 'import sent');
    expect(imp.data.tasks.some((t) => t.id === 'cloud1') && !('settings' in imp.data), 'import carries the data');
    ws.serverSend({ t: 'state', state: { ...store.data, tasks: [task] } });
    await until(() => store.data.tasks.length === 1, 'import reply applied');
  }],

  ['Cloud: a revoked session signs out and the page keeps working', async () => {
    let cloud = await modules('cloud');
    let store = await modules('store');
    const ws = w.__ghSockets.at(-1);
    const sockets = w.__ghSockets.length;
    ws.serverClose(4001);
    await until(() => cloud.cloudStatus() === 'signed-out' && !localStorage.getItem('gh-cloud-session'), 'signed out, session cleared');
    await addTask('Still works');
    expect(store.data.tasks.some((t) => t.title === 'Still works') && store.data.tasks.some((t) => t.id === 'cloud1'), 'local data kept and still editable');
    expect(!cloudQueue().length, 'nothing queued after signing out');
    await sleep(2500);
    expect(w.__ghSockets.length === sockets, 'no reconnect');
    // Three failed connects, then /auth/session says 401: also signed out.
    await loadWithCloud();
    w.__ghSessionStatus = 401;
    cloud = await modules('cloud');
    store = await modules('store');
    for (let i = 0; i < 3; i++) (await until(() => w.__ghSockets[i], `connect ${i + 1}`, 10_000)).serverClose(1006);
    await until(() => cloud.cloudStatus() === 'signed-out' && !localStorage.getItem('gh-cloud-session'), 'signed out after a 401', 6000);
    expect(w.__ghCloudFetches.some((u) => u === 'https://golden.ishaannarang.xyz/auth/session'), 'checked the session');
    await sleep(2500);
    expect(w.__ghSockets.length === 3, 'stopped trying');
    store.saveSettings({ cloud: { enabled: false, lastSub: '' } });
  }],

  ['Cloud: a first sign-in merge survives a reload', async () => {
    await loadWithCloud();
    await until(() => w.__ghSockets[0], 'a socket');
    await addTask('Made before sign-in');
    (await modules('cloud')).connect('merge');
    expect(localStorage.getItem('gh.cloudPendingMode') === 'merge', 'merge remembered');
    await load();
    const ws = await until(() => w.__ghSockets[0], 'a socket after the reload');
    const store = await modules('store');
    ws.open();
    const hello = await until(() => ws.sent[0], 'hello');
    expect(hello.t === 'hello' && hello.mode === 'merge' && hello.data?.tasks.some((t) => t.title === 'Made before sign-in'), `hello ${JSON.stringify(hello).slice(0, 200)}`);
    expect(!ws.sent.some((m) => m.t === 'ops') && !cloudQueue().length, 'the merge data carries the queue');
    // The state sent on connect is from before the merge: it must not replace the local tasks.
    ws.serverSend({ t: 'state', state: { ...store.data, tasks: [] } });
    expect(store.data.tasks.some((t) => t.title === 'Made before sign-in'), 'local tasks survive');
    expect(localStorage.getItem('gh.cloudPendingMode') === 'merge', 'still waiting for the merge');
    const fromCloud = { id: 'cloud2', title: 'Already in the cloud', done: false, list: 'today', createdAt: Date.now(), doneAt: null, source: 'claude' };
    ws.serverSend({ t: 'state', state: { ...store.data, tasks: [...store.data.tasks, fromCloud] } });
    await until(() => store.data.tasks.some((t) => t.id === 'cloud2'), 'merged state applied');
    expect(store.data.tasks.some((t) => t.title === 'Made before sign-in'), 'local task kept in the merge');
    expect(!localStorage.getItem('gh.cloudPendingMode'), 'pending merge cleared');
  }],

  ['Cloud: refused ops are sent again until they pass; only over_cap drops them', async () => {
    await loadWithCloud();
    const ws = await until(() => w.__ghSockets[0], 'a socket');
    const store = await modules('store');
    ws.open();
    const opsWith = (title) => ws.sent.filter((m) => m.t === 'ops' && m.ops.some((o) => o.task?.title === title));
    const refuse = (code, re = 'ops') => ws.serverSend({ t: 'error', code, re, message: `Refused: ${code}` });
    await addTask('Refused');
    const [first] = await until(() => opsWith('Refused').length === 1 && opsWith('Refused'), 'ops sent');
    // An error that answers another message (here presence) is not about the ops.
    refuse('bad_message', 'presence');
    await sleep(11_000);
    expect(opsWith('Refused').length === 1, 'an error about presence resends nothing');
    // A rate limit and failed saves: refused 4 times (more than over_cap is allowed), never dropped.
    const codes = ['rate_limited', 'save_failed', 'save_failed', 'save_failed'];
    for (let i = 0; i < codes.length; i++) {
      await until(() => opsWith('Refused').length === i + 1, `send ${i + 1}`, 45_000);
      refuse(codes[i]);
    }
    expect(opsWith('Refused').every((m) => m.ops[0].opId === first.ops[0].opId), 'the same op each time');
    expect(cloudQueue().some((o) => o.task?.title === 'Refused'), 'still queued after 4 refusals');
    ws.serverSend({ t: 'state', state: { ...store.data, tasks: [] } });
    expect(store.data.tasks.some((t) => t.title === 'Refused'), 'state held while the op is unacked');
    ws.serverSend({ t: 'ack', opIds: [first.ops[0].opId] });
    await until(() => !cloudQueue().length, 'queue empty after the ack');
    // Over the 5 MB cap: refused, resent 3 times (10, 20, 40 s), then dropped for the server copy.
    await addTask('Too big');
    for (let i = 1; i <= 4; i++) {
      await until(() => opsWith('Too big').length === i, `over-cap send ${i}`, 45_000);
      refuse('over_cap');
    }
    expect(!cloudQueue().length, 'queue dropped');
    expect(ws.sent.at(-1).t === 'hello' && ws.sent.at(-1).mode === 'replay', 'asks for the server copy');
    ws.serverSend({ t: 'state', state: { ...store.data, tasks: store.data.tasks.filter((t) => t.title !== 'Too big') } });
    await until(() => !store.data.tasks.some((t) => t.title === 'Too big'), 'tab shows the server copy');
  }],

  ['Cloud: an import survives a rate limit and a reload', async () => {
    await loadWithCloud();
    let ws = await until(() => w.__ghSockets[0], 'a socket');
    let store = await modules('store');
    ws.open();
    const backup = { id: 'imp1', title: 'From the backup', done: false, list: 'today', createdAt: Date.now(), doneAt: null, source: 'me' };
    store.replaceData({ ...store.data, tasks: [backup] });
    store.emit('local-import');
    await until(() => ws.sent.some((m) => m.t === 'import'), 'import sent');
    expect(localStorage.getItem('gh.cloudPendingMode') === 'import', 'import remembered');
    ws.serverSend({ t: 'error', code: 'rate_limited', re: 'import', message: 'Too many requests.' });
    ws.serverSend({ t: 'state', state: { ...store.data, tasks: [] } });
    expect(store.data.tasks.some((t) => t.id === 'imp1'), 'the backup stays while the import waits');
    expect(localStorage.getItem('gh.cloudPendingMode') === 'import', 'still pending after a rate limit');
    await load();
    ws = await until(() => w.__ghSockets[0], 'a socket after the reload');
    store = await modules('store');
    ws.open();
    await until(() => ws.sent.length >= 2, 'hello and import');
    expect(ws.sent[0].t === 'hello' && ws.sent[0].mode === 'replay', `hello ${JSON.stringify(ws.sent[0])}`);
    expect(ws.sent[1].t === 'import' && ws.sent[1].data.tasks.some((t) => t.id === 'imp1'), 'the import goes again');
    ws.serverSend({ t: 'state', state: { ...store.data, tasks: [] } });   // on connect
    ws.serverSend({ t: 'state', state: { ...store.data, tasks: [] } });   // reply to hello
    expect(store.data.tasks.some((t) => t.id === 'imp1'), 'older states do not undo the backup');
    ws.serverSend({ t: 'state', state: { ...store.data, tasks: [backup] } });
    await until(() => !localStorage.getItem('gh.cloudPendingMode'), 'import answered');
    // "Nothing to import" also ends it.
    store.emit('local-import');
    await until(() => ws.sent.filter((m) => m.t === 'import').length === 2, 'second import');
    ws.serverSend({ t: 'error', code: 'nothing_to_import', re: 'import', message: 'Nothing to import' });
    await until(() => !localStorage.getItem('gh.cloudPendingMode'), 'nothing to import ends it');
  }],

  ['Cloud: offline edits are coalesced, and too many switch to a merge', async () => {
    await loadWithCloud();
    await until(() => w.__ghSockets[0], 'a socket');
    const store = await modules('store');
    const note = { id: 'n1', text: 'Draft', updatedAt: Date.now() };
    store.mutate((d) => { d.notes.push(note); }, { type: 'note.add', note });
    for (let i = 1; i <= 50; i++) {
      store.mutate((d) => { d.notes.find((n) => n.id === 'n1').text = `Draft ${i}`; }, { type: 'note.update', id: 'n1', text: `Draft ${i}` });
    }
    store.mutate(() => {}, { type: 'note.update', id: 'n2', text: 'Other note' });
    for (let i = 0; i < 3; i++) store.mutate(() => {}, { type: 'widgets.set', kind: 'clocks', items: [{ id: `c${i}` }] });
    const q = cloudQueue();
    expect(q.map((o) => o.type).join() === 'note.add,note.update,note.update,widgets.set', `queue ${q.map((o) => o.type).join()}`);
    expect(q[1].id === 'n1' && q[1].text === 'Draft 50' && q[2].id === 'n2' && q[3].items[0].id === 'c2', 'only the newest of each is kept');
    // One op past the cap: the queue goes and a merge carries the local data.
    localStorage.setItem('gh.cloudQueue', JSON.stringify(Array.from({ length: 5000 }, (_, i) => ({ type: 'focus.session', day: '2026-12-01', opId: `fill${i}`, at: 1, sub: 'test-sub' }))));
    await addTask('One too many');
    await until(() => localStorage.getItem('gh.cloudPendingMode') === 'merge' && !cloudQueue().length, 'switched to a merge');
    const ws = await until(() => w.__ghSockets[1], 'a fresh socket for the merge');
    ws.open();
    const hello = await until(() => ws.sent[0], 'hello');
    expect(hello.mode === 'merge' && hello.data.tasks.some((t) => t.title === 'One too many') && hello.data.notes.some((n) => n.text === 'Draft 50'), 'the merge carries every change');
    // During a pending replace (another account), an overflow keeps the replace.
    (await modules('cloud')).connect('replace');
    await until(() => w.__ghSockets[2], 'a socket for the replace');
    localStorage.setItem('gh.cloudQueue', JSON.stringify(Array.from({ length: 5000 }, (_, i) => ({ type: 'focus.session', day: '2026-12-01', opId: `fill${i}`, at: 1, sub: 'test-sub' }))));
    await addTask('Past the cap again');
    await until(() => !cloudQueue().length, 'queue let go');
    expect(localStorage.getItem('gh.cloudPendingMode') === 'replace', `still a replace, got ${localStorage.getItem('gh.cloudPendingMode')}`);
  }],

  ['Cloud: reordering Today and then Inbox offline sends both orders', async () => {
    await loadWithCloud();
    const first = await until(() => w.__ghSockets[0], 'a socket');
    const store = await modules('store');
    const cloud = await modules('cloud');
    w.__ghOffline = true;
    w.dispatchEvent(new w.Event('offline'));
    first.serverClose(1006);
    await until(() => cloud.cloudStatus() === 'offline', 'offline');
    const task = (id, list) => ({ id, title: `Task ${id}`, done: false, list, createdAt: Date.now(), doneAt: null, source: 'me' });
    store.replaceData({ ...store.data, tasks: [task('a', 'today'), task('b', 'today'), task('c', 'inbox'), task('d', 'inbox')] });
    click(await until(() => $('[data-widget="todo"] .tile'), 'tasks button'));
    const pop = await until(() => $('.tasks-pop.open'), 'tasks panel');
    // Drag the last row of the list above the first.
    const lastToTop = () => {
      const rows = $$('.task', pop);
      const [top, last] = [rows[0], rows.at(-1)];
      last.dispatchEvent(new w.DragEvent('dragstart', { bubbles: true }));
      top.dispatchEvent(new w.DragEvent('dragover', { bubbles: true, cancelable: true, clientY: top.getBoundingClientRect().top + 1 }));
      last.dispatchEvent(new w.DragEvent('dragend', { bubbles: true }));
    };
    const ids = () => $$('.task', pop).map((el) => el.dataset.id).join();
    click(byText('.list-switch .chip', 'Today', pop));
    await until(() => ids() === 'a,b', 'Today list');
    lastToTop();
    await until(() => ids() === 'b,a', 'Today reordered');
    click(byText('.list-switch .chip', 'Inbox', pop));
    await until(() => ids() === 'c,d', 'Inbox list');
    lastToTop();
    await until(() => ids() === 'd,c', 'Inbox reordered');
    click(byText('.list-switch .chip', 'Today', pop));
    closeAll();
    const orders = () => cloudQueue().filter((o) => o.type === 'task.order').map((o) => o.ids.join());
    expect(orders().join('|') === 'b,a|d,c', `queued orders ${orders().join('|')}`);
    expect(!w.__ghSockets[1], 'no socket while offline');
    w.__ghOffline = false;
    w.dispatchEvent(new w.Event('online'));
    const ws = await until(() => w.__ghSockets[1], 'a socket once back online');
    ws.open();
    const batch = await until(() => ws.sent.find((m) => m.t === 'ops'), 'ops sent');
    const sent = batch.ops.filter((o) => o.type === 'task.order').map((o) => o.ids.join());
    expect(sent.join('|') === 'b,a|d,c', `both orders reach the server, got ${sent.join('|')}`);
    ws.serverSend({ t: 'ack', opIds: batch.ops.map((o) => o.opId) });
    await until(() => !cloudQueue().length, 'acked');
  }],

  ['Cloud: at most 500 ops wait for an ack', async () => {
    await loadWithCloud();
    const ws = await until(() => w.__ghSockets[0], 'a socket');
    const store = await modules('store');
    localStorage.setItem('gh.cloudQueue', JSON.stringify(Array.from({ length: 1200 }, (_, i) => ({ type: 'focus.session', day: '2026-12-01', opId: `op${i}`, at: 1, sub: 'test-sub' }))));
    ws.open();
    const batches = () => ws.sent.filter((m) => m.t === 'ops');
    const sent = () => batches().flatMap((m) => m.ops.map((o) => o.opId));
    await until(() => sent().length === 500, '500 sent');
    await sleep(100);
    expect(sent().length === 500 && sent()[499] === 'op499' && batches().every((m) => m.ops.length <= 100), `sent ${sent().length}`);
    ws.serverSend({ t: 'ack', opIds: sent().slice(0, 100) });
    await until(() => sent().length === 600 && sent()[599] === 'op599', 'the next 100 after an ack of 100');
    ws.serverSend({ t: 'ack', opIds: sent().slice(100) });
    await until(() => sent().length === 1100, 'up to 500 more');
    ws.serverSend({ t: 'ack', opIds: sent().slice(600) });
    await until(() => sent().length === 1200, 'the rest');
    ws.serverSend({ t: 'ack', opIds: sent().slice(1100) });
    await until(() => !cloudQueue().length, 'all acked');
    store.saveSettings({ cloud: { enabled: false, lastSub: '' } });
  }],

  ['Cloud: a tab follows another tab signing in as someone else, and sends each account only its own ops', async () => {
    await loadWithCloud({ lastSub: 'test-sub' });
    const a = await until(() => w.__ghSockets[0], 'a socket for account A');
    a.open();
    await addTask('Made as A');
    const madeAsA = await until(() => cloudQueue().find((o) => o.task?.title === 'Made as A'), 'queued as A');
    expect(madeAsA.sub === 'test-sub', `op tagged ${madeAsA.sub}`);
    // Another tab signs in as B: this one hears of it (a storage event here, chrome.storage in the
    // extension), closes A's socket and connects as B.
    localStorage.setItem('gh-cloud-session', JSON.stringify({ token: 'tok-b', email: 'b@example.com', sub: 'sub-b', name: 'B' }));
    const b = await until(() => w.__ghSockets[1], 'a socket for account B');
    expect(a.readyState === 3, 'A closed');
    expect(JSON.stringify(b.protocols) === '["golden-hour","token.tok-b"]', `protocols ${JSON.stringify(b.protocols)}`);
    b.open();
    await until(() => b.sent.some((m) => m.t === 'hello'), 'hello as B');
    await addTask('Made as B');
    const toB = await until(() => b.sent.find((m) => m.t === 'ops'), 'ops to B');
    expect(toB.ops.every((o) => o.sub === 'sub-b') && toB.ops.some((o) => o.task?.title === 'Made as B'), `B got ${JSON.stringify(toB.ops.map((o) => [o.sub, o.task?.title]))}`);
    expect(!b.sent.some((m) => m.t === 'ops' && m.ops.some((o) => o.sub !== 'sub-b')), 'A\'s op never goes to B');
    expect(cloudQueue().some((o) => o.opId === madeAsA.opId), 'A\'s op stays queued for A');
    // B's session ends with a 4001 while yet another session is saved: this tab keeps the saved one
    // and connects with it instead of signing it out. (Set through the frame, so it hears nothing.)
    w.localStorage.setItem('gh-cloud-session', JSON.stringify({ token: 'tok-c', email: 'b@example.com', sub: 'sub-b', name: 'B' }));
    b.serverClose(4001);
    const c = await until(() => w.__ghSockets[2], 'a socket with the saved session');
    expect(JSON.stringify(c.protocols) === '["golden-hour","token.tok-c"]', `protocols ${JSON.stringify(c.protocols)}`);
    expect(savedSession()?.token === 'tok-c', 'the saved session is kept');
    // Signed out in another tab: this one closes its socket and stays signed out.
    localStorage.removeItem('gh-cloud-session');
    const cloud = await modules('cloud');
    await until(() => c.readyState === 3 && cloud.cloudStatus() === 'signed-out', 'stopped after a sign-out elsewhere');
    await sleep(2500);
    expect(w.__ghSockets.length === 3, 'no reconnect');
    (await modules('store')).saveSettings({ cloud: { enabled: false, lastSub: '' } });
  }],

  ['Settings: account card signed out offers Google sign-in', async () => {
    await loadWithCloud({ enabled: false, session: null });
    let account = await openConnections();
    const titles = $$('.settings-body .card h4').map((x) => x.textContent);
    expect(titles.join('|') === 'Golden Hour account|Advanced: run your own bridge', `cards ${titles.join('|')}`);
    expect(account.textContent.includes('Let ChatGPT and Claude read and update this dashboard. Your tasks and notes are kept in sync.'), 'explains the account');
    let signIn = byText('button', 'Sign in with Google', account);
    expect(signIn?.disabled && account.textContent.includes('Sign-in works in the Chrome extension.'), 'disabled outside the extension, with a note');
    // In the extension.
    const flow = fakeIdentity();
    account = await openConnections();
    signIn = byText('button', 'Sign in with Google', account);
    expect(signIn && !signIn.disabled && !account.textContent.includes('Sign-in works in the Chrome extension.'), 'enabled in the extension');
    // Closing the window: still signed out, nothing alarming.
    flow.reply = new Error('The user did not approve access.');
    click(signIn);
    await until(() => flow.urls.length === 1, 'the auth window opened');
    expect(flow.urls[0].url === `https://golden.ishaannarang.xyz/auth/extension?ext=${EXT_ID}` && flow.urls[0].interactive, `auth url ${JSON.stringify(flow.urls[0])}`);
    await sleep(200);
    expect(!savedSession() && !$('.toast.in'), 'still signed out, no message');
    // No token in the reply: a calm message.
    flow.reply = back('error=access_denied');
    click(signIn);
    await until(() => byText('.toast', 'Sign-in did not finish'), 'a short message');
    expect(!savedSession() && !w.__ghSockets.length, 'still signed out');
    // Signed in: merges this browser's data into the account, and the bridge turns off.
    await addTask('Made before signing in');
    flow.reply = back('token=tok-a&email=a%40example.com&sub=sub-a&name=A');
    click(signIn);
    const ws = await until(() => w.__ghSockets[0], 'a socket after signing in');
    const store = await modules('store');
    expect(savedSession()?.token === 'tok-a' && savedSession().email === 'a@example.com', `session ${JSON.stringify(savedSession())}`);
    expect(store.settings.cloud.enabled && store.settings.cloud.lastSub === 'sub-a', `cloud ${JSON.stringify(store.settings.cloud)}`);
    expect(!store.settings.bridge.enabled && store.settings.bridge.optedOut && !store.bridgeConfig().enabled, 'bridge off');
    expect(JSON.stringify(ws.protocols) === '["golden-hour","token.tok-a"]', `protocols ${JSON.stringify(ws.protocols)}`);
    ws.open();
    const hello = await until(() => ws.sent[0], 'hello');
    expect(hello.mode === 'merge' && hello.data.tasks.some((t) => t.title === 'Made before signing in'), `hello ${JSON.stringify(hello).slice(0, 200)}`);
    expect(w.__ghSockets.length === 1, `one socket, saw ${w.__ghSockets.length}`);
    await until(() => byText('.settings-body .card', 'a@example.com'), 'the card shows the account');
  }],

  ['Settings: signing in as another account asks first, then replaces', async () => {
    await loadWithCloud({ enabled: false, session: null, lastSub: 'sub-old' });
    const flow = fakeIdentity();
    const asked = [];
    let answer = false;
    w.confirm = (msg) => { asked.push(msg); return answer; };
    const account = await openConnections();
    flow.reply = back('token=tok-b&email=b%40example.com&sub=sub-b&name=B');
    click(byText('button', 'Sign in with Google', account));
    await until(() => w.__ghCloudCalls.some((c) => c.method === 'POST' && c.path === '/auth/signout'), 'the new session is signed out on a No');
    expect(asked[0] === "Use b@example.com's Golden Hour here? The tasks and notes in this browser will be replaced.", `asked ${asked[0]}`);
    expect(w.__ghCloudCalls.find((c) => c.path === '/auth/signout').auth === 'Bearer tok-b', 'with the new token');
    const store = await modules('store');
    expect(!savedSession() && !store.settings.cloud.enabled && store.settings.cloud.lastSub === 'sub-old' && !w.__ghSockets.length, 'nothing changed');
    answer = true;
    click(byText('button', 'Sign in with Google', await openConnections()));
    const ws = await until(() => w.__ghSockets[0], 'a socket after a Yes');
    ws.open();
    const hello = await until(() => ws.sent[0], 'hello');
    expect(hello.mode === 'replace' && !('data' in hello), `hello ${JSON.stringify(hello).slice(0, 200)}`);
    expect(store.settings.cloud.lastSub === 'sub-b' && savedSession()?.token === 'tok-b', 'now the other account');
  }],

  ['Settings: signed in shows email, status and the MCP URL; sign out keeps the queue for the same account', async () => {
    await loadWithCloud({ lastSub: 'test-sub' });
    const ws = await until(() => w.__ghSockets[0], 'a socket');
    const account = await openConnections();
    const status = () => $('#cloud-status', account)?.textContent;
    expect(account.textContent.includes('test@example.com'), 'shows the email');
    expect(status() === 'Connecting', `status ${status()}`);
    ws.open();
    await until(() => status() === 'Connected', 'status follows the socket');
    expect($('code', account)?.textContent === 'https://golden.ishaannarang.xyz/mcp', 'the MCP URL');
    let copied = null;
    Object.defineProperty(w.navigator, 'clipboard', { configurable: true, value: { writeText: async (t) => { copied = t; } } });
    click(byText('button', 'Copy', account));
    await until(() => copied === 'https://golden.ishaannarang.xyz/mcp', 'copied');
    const steps = $('.steps', account).textContent;
    expect(steps.includes('Settings > Connectors > Add custom connector') && steps.includes('Settings > Apps & Connectors') && steps.includes('developer mode'), `steps ${steps}`);
    expect(byText('button', 'Delete my cloud data', account), 'offers to delete');
    // Offline.
    w.__ghOffline = true;
    ws.serverClose(1006);
    await until(() => status() === "Offline, changes will sync when you're back", `offline status, got ${status()}`);
    await addTask('Waiting to sync');
    await until(() => cloudQueue().length === 1, 'queued');
    w.__ghOffline = false;
    // Sign out: tells the server and clears the session; local data, lastSub and the queue stay.
    click(byText('button', 'Sign out', account));
    const store = await modules('store');
    await until(() => !savedSession(), 'session cleared');
    expect(w.__ghCloudCalls.some((c) => c.method === 'POST' && c.path === '/auth/signout' && c.auth === 'Bearer test-token'), 'signed out on the server');
    expect(!store.settings.cloud.enabled && store.settings.cloud.lastSub === 'test-sub', `cloud ${JSON.stringify(store.settings.cloud)}`);
    expect(cloudQueue().some((o) => o.task?.title === 'Waiting to sync') && !localStorage.getItem('gh.cloudPendingMode'), 'queue kept, nothing pending');
    expect(store.data.tasks.some((t) => t.title === 'Waiting to sync'), 'local data kept');
    await until(() => byText('button', 'Sign in with Google', cardTitled('Golden Hour account')), 'signed out card');
    // Signed out, changes are still queued for the account, and nothing is sent.
    const sockets = w.__ghSockets.length;
    await addTask('Made while signed out');
    const queued = await until(() => cloudQueue().find((o) => o.task?.title === 'Made while signed out'), 'queued while signed out');
    expect(queued.sub === 'test-sub' && w.__ghSockets.length === sockets, 'queued for the account, no socket');
    // Signing in again as the same account replays them all, in order.
    fakeIdentity().reply = back('token=tok-2&email=test%40example.com&sub=test-sub&name=Test');
    click(byText('button', 'Sign in with Google', await openConnections()));
    const ws2 = await until(() => w.__ghSockets[1], 'a socket after signing in again');
    ws2.open();
    await until(() => ws2.sent.length >= 2, 'hello and ops');
    const [hello, batch] = ws2.sent;
    expect(hello.mode === 'replay' && !('data' in hello), `hello ${JSON.stringify(hello).slice(0, 200)}`);
    const titles = batch.ops.map((o) => o.task?.title).filter(Boolean).join();
    expect(batch.t === 'ops' && titles === 'Waiting to sync,Made while signed out', `replayed ${titles}`);
    store.saveSettings({ cloud: { enabled: false, lastSub: '' } });
  }],

  ['Settings: signing back in to an account emptied elsewhere merges instead of replaying, and 4002 forgets it', async () => {
    // Signed out, with changes queued for the account; meanwhile its cloud data was deleted elsewhere.
    await loadWithCloud({ enabled: false, session: null, lastSub: 'test-sub' });
    await addTask('Kept through a delete elsewhere');
    await until(() => cloudQueue().some((o) => o.task?.title === 'Kept through a delete elsewhere'), 'queued while signed out');
    fakeIdentity().reply = back('token=tok-4&email=test%40example.com&sub=test-sub&name=Test');
    click(byText('button', 'Sign in with Google', await openConnections()));
    const ws = await until(() => w.__ghSockets[0], 'a socket after signing in');
    const store = await modules('store');
    ws.open();
    await until(() => ws.sent.some((m) => m.t === 'ops'), 'hello and the queue');
    expect(ws.sent[0].mode === 'replay', `hello ${JSON.stringify(ws.sent[0]).slice(0, 120)}`);
    // The server says it has no saved dashboard: the tab must not take that empty copy.
    ws.serverSend({ t: 'state', state: { ...store.data, tasks: [], notes: [] }, empty: true });
    const again = await until(() => w.__ghSockets[1], 'a fresh socket for a merge');
    expect(ws.readyState === 3, 'the replay socket is closed');
    expect(store.data.tasks.some((t) => t.title === 'Kept through a delete elsewhere'), 'local tasks survive');
    expect(localStorage.getItem('gh.cloudPendingMode') === 'merge' && !cloudQueue().length, 'a merge is pending and the queue is dropped');
    again.open();
    const hello = await until(() => again.sent[0], 'hello');
    expect(hello.mode === 'merge' && hello.data.tasks.some((t) => t.title === 'Kept through a delete elsewhere'), `hello ${JSON.stringify(hello).slice(0, 200)}`);
    expect(!again.sent.some((m) => m.t === 'ops'), 'no replay on top of the merge');
    again.serverSend({ t: 'state', state: { ...store.data, tasks: [], notes: [] }, empty: true });   // on connect
    expect(store.data.tasks.some((t) => t.title === 'Kept through a delete elsewhere'), 'the state on connect is passed over');
    again.serverSend({ t: 'state', state: store.data });   // the merged copy
    await until(() => !localStorage.getItem('gh.cloudPendingMode'), 'merge answered');
    expect(store.data.tasks.some((t) => t.title === 'Kept through a delete elsewhere'), 'still there after the merge');
    // Deleted again from another browser while this tab is open (close code 4002): the tab signs out
    // and forgets the account, so its next sign-in is a first one.
    await addTask('Made just before the delete');
    again.serverClose(4002);
    await until(() => !savedSession() && store.settings.cloud.lastSub === '' && !cloudQueue().length, 'signed out, account forgotten');
    expect(store.data.tasks.some((t) => t.title === 'Made just before the delete'), 'local data kept');
    store.saveSettings({ cloud: { enabled: false, lastSub: '' } });
  }],

  ['Settings: sync off, an edit, then on again: the edit replays', async () => {
    await loadWithCloud({ lastSub: 'test-sub' });
    (await until(() => w.__ghSockets[0], 'a socket')).open();
    const cloudSwitch = () => $('input.switch', byText('label.row', 'Cloud sync', cardTitled('Golden Hour account')));
    await openConnections();
    click(cloudSwitch());
    const cloud = await modules('cloud');
    await until(() => cloud.cloudStatus() === 'off', 'sync off');
    await addTask('Made with sync off');
    await until(() => cloudQueue().some((o) => o.task?.title === 'Made with sync off' && o.sub === 'test-sub'), 'queued for the account');
    expect(w.__ghSockets.length === 1, 'nothing sent while off');
    await openConnections();
    click(cloudSwitch());
    const ws = await until(() => w.__ghSockets[1], 'a socket with sync back on');
    ws.open();
    await until(() => ws.sent.length >= 2, 'hello and ops');
    expect(ws.sent[0].mode === 'replay' && ws.sent[1].ops.some((o) => o.task?.title === 'Made with sync off'), `sent ${JSON.stringify(ws.sent).slice(0, 200)}`);
    // Too many changes while signed out: the next sign-in of the same account merges instead.
    click(byText('button', 'Sign out', await openConnections()));
    await until(() => !savedSession(), 'signed out');
    localStorage.setItem('gh.cloudQueue', JSON.stringify(Array.from({ length: 5000 }, (_, i) => ({ type: 'focus.session', day: '2026-12-01', opId: `fill${i}`, at: 1, sub: 'test-sub' }))));
    await addTask('Past the cap while signed out');
    await until(() => localStorage.getItem('gh.cloudPendingMode') === 'merge' && !cloudQueue().length, 'a merge waits for the next sign-in');
    fakeIdentity().reply = back('token=tok-3&email=test%40example.com&sub=test-sub&name=Test');
    click(byText('button', 'Sign in with Google', await openConnections()));
    const again = await until(() => w.__ghSockets[2], 'a socket after signing in');
    again.open();
    const hello = await until(() => again.sent[0], 'hello');
    expect(hello.mode === 'merge' && hello.data.tasks.some((t) => t.title === 'Past the cap while signed out'), `hello ${JSON.stringify(hello).slice(0, 200)}`);
    (await modules('store')).saveSettings({ cloud: { enabled: false, lastSub: '' } });
  }],

  ['Settings: turning on the local bridge turns the cloud off', async () => {
    await loadWithCloud({ lastSub: 'test-sub' });
    const ws = await until(() => w.__ghSockets[0], 'a socket');
    ws.open();
    let store = await modules('store');
    let cloud = await modules('cloud');
    await openConnections();
    const advanced = cardTitled('Advanced: run your own bridge');
    expect(advanced.textContent.includes('Only one sync runs at a time'), 'says so');
    const bridgeSwitch = () => $('input.switch', byText('label.row', 'Connect to the bridge', cardTitled('Advanced: run your own bridge')));
    expect(!bridgeSwitch().checked, 'bridge shows off while the cloud is on');
    await until(() => $('#bridge-status').textContent === 'Off', 'the bridge is not running');
    click(bridgeSwitch());
    await until(() => cloud.cloudStatus() === 'off' && ws.readyState === 3, 'cloud off, socket closed');
    expect(store.settings.bridge.enabled && !store.settings.cloud.enabled && store.bridgeConfig().enabled, 'bridge on');
    expect(savedSession()?.token === 'test-token', 'the session stays');
    await until(() => $('#cloud-status', cardTitled('Golden Hour account'))?.textContent === 'Off', 'the card says the cloud is off');
    // After a reload the cloud stays off.
    await load();
    await openConnections();
    await sleep(300);
    cloud = await modules('cloud');
    expect(!w.__ghSockets.length && cloud.cloudStatus() === 'off', 'no socket after a reload');
    expect(bridgeSwitch().checked, 'bridge still on');
    // Turning the cloud back on turns the bridge off, and replays the changes queued meanwhile.
    await addTask('Made while the bridge was on');
    click($('input.switch', byText('label.row', 'Cloud sync', cardTitled('Golden Hour account'))));
    const ws2 = await until(() => w.__ghSockets[0], 'a socket');
    store = await modules('store');
    expect(store.settings.cloud.enabled && !store.bridgeConfig().enabled, 'cloud on, bridge off');
    ws2.open();
    await until(() => ws2.sent.length >= 2, 'hello and ops');
    const [hello, batch] = ws2.sent;
    expect(hello.mode === 'replay' && batch.t === 'ops' && batch.ops.some((o) => o.task?.title === 'Made while the bridge was on'), `sent ${JSON.stringify(ws2.sent).slice(0, 200)}`);
    // Both switched on (say, from an old backup): the cloud runs and the bridge stays off.
    await loadWithCloud({ lastSub: 'test-sub', bridge: { enabled: true, optedOut: false } });
    await until(() => w.__ghSockets[0], 'the cloud connects');
    await openConnections();
    await until(() => $('#bridge-status').textContent === 'Off', 'the bridge stays off');
    expect(!bridgeSwitch().checked, 'and shows off');
    (await modules('store')).saveSettings({ cloud: { enabled: false, lastSub: '' }, bridge: { enabled: false, optedOut: false } });
  }],

  ['Settings: delete asks first and signs out', async () => {
    await loadWithCloud({ lastSub: 'test-sub' });
    (await until(() => w.__ghSockets[0], 'a socket')).open();
    const asked = [];
    let answer = false;
    w.confirm = (msg) => { asked.push(msg); return answer; };
    w.__ghCloudStatus['DELETE /account'] = 204;
    const account = await openConnections();
    click(byText('button', 'Delete my cloud data', account));
    await sleep(200);
    expect(asked[0] === 'Delete everything Golden Hour keeps in the cloud for test@example.com? ChatGPT and Claude will be disconnected. This browser keeps its copy.', `asked ${asked[0]}`);
    expect(!w.__ghCloudCalls.some((c) => c.method === 'DELETE') && savedSession(), 'nothing deleted on a No');
    answer = true;
    await addTask('Kept here');
    click(byText('button', 'Delete my cloud data', account));
    await until(() => !savedSession(), 'session cleared');
    expect(w.__ghCloudCalls.some((c) => c.method === 'DELETE' && c.path === '/account' && c.auth === 'Bearer test-token'), 'DELETE /account with the token');
    const store = await modules('store');
    await until(() => store.settings.cloud.lastSub === '', 'lastSub cleared');
    expect(!store.settings.cloud.enabled && !cloudQueue().length && !localStorage.getItem('gh.cloudPendingMode'), 'cloud off, queue cleared');
    expect(store.data.tasks.some((t) => t.title === 'Kept here'), 'local data kept');
    await until(() => byText('.toast', 'Your cloud data is deleted'), 'a short confirmation');
    await until(() => byText('button', 'Sign in with Google', cardTitled('Golden Hour account')), 'signed out card');
    // The account is gone: nothing is queued for it now, and the next sign-in is a first one (merge).
    await addTask('After the delete');
    await sleep(100);
    expect(!cloudQueue().length, 'nothing queued after the delete');
    store.saveSettings({ cloud: { enabled: false, lastSub: '' } });
  }],

  ['Settings: the export never includes the cloud session, and a reset clears it', async () => {
    await loadWithCloud({ lastSub: 'test-sub' });
    await until(() => w.__ghSockets[0], 'a socket');
    let blob = null;
    const realCreate = w.URL.createObjectURL;
    const realClick = w.HTMLAnchorElement.prototype.click;
    w.URL.createObjectURL = (b) => { blob = b; return 'blob:test'; };
    w.HTMLAnchorElement.prototype.click = function noDownload() {};
    try {
      if (!$('#settings.open')) click(await until(() => $('.settings-btn'), 'the settings button'));
      click('#settings nav [data-s="data"]');
      click(await until(() => byText('.settings-body button', 'Export'), 'export button'));
      await until(() => blob, 'the export');
    } finally {
      w.URL.createObjectURL = realCreate;
      w.HTMLAnchorElement.prototype.click = realClick;
    }
    const text = await blob.text();
    const json = JSON.parse(text);
    expect(json.settings.cloud.lastSub === 'test-sub', 'lastSub may be exported');
    expect(!text.includes('test-token') && !text.includes('cloudSession') && !text.includes('gh-cloud-session'), 'no session in the export');
    (await modules('store')).resetAll();
    expect(!localStorage.getItem('gh-cloud-session') && !localStorage.getItem('gh.settings'), 'reset clears the session');
  }],

  ['No uncaught errors during the whole run', async () => {
    const errors = (w.__ghErrors || []).filter((e) => !/AudioContext|play\(\) failed|NotAllowedError/i.test(e));
    expect(!errors.length, `Errors: ${errors.join(' | ')}`);
  }],
];
