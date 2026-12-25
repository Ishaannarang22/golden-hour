// Choosing an agency and a stop: the same small flow in the bus panel, Settings > Bus and the first-run setup.
// Three steps in one place: agency (the short list, your own, or your AI agent), adding one, and the stop.
import { settings, saveSettings, data, on } from '../store.js';
import { h, iconEl } from '../ui.js';
import { PRESETS, AGENT, agencyOf, matchAgencies, cleanAgency, guessType, originsOf, MAX_OWN } from './agencies.js';
import { distanceWords } from './times.js';
import { providerFor } from './provider.js';
import { canRead, askToRead, giveBack } from './access.js';

export const currentAgency = () => agencyOf(settings.transit);
export const currentProvider = () => providerFor(currentAgency(), () => data.transit);
// Set directly: saveSettings(patch) can't clear a value back to null.
export function setTransit(patch) { Object.assign(settings.transit, patch); saveSettings(); }
export function setAgency(id) { if (id !== settings.transit.agency) setTransit({ agency: id, stop: null }); }
export const siteOf = (agency) => originsOf(agency).map((o) => o.split('/')[2]).join(' and ');
export const NO_ACCESS = (agency) => `Without Chrome’s OK to read ${siteOf(agency)}, ${agency.name} can’t show times.`;

const HINT = 'Type a street or a place near your stop.';
const KINDS = [
  ['gtfs', 'Timetable file', 'Look for “GTFS” on the agency’s open data or developers page. The link often ends in .zip.'],
  ['infopoint', 'Bus tracker', 'Paste the address of the agency’s live bus map. It has “InfoPoint” in it.'],
  ['onebusaway', 'OneBusAway', 'Paste the server’s address, and the key the agency gave you.'],
];

// onPick runs once a stop is chosen (or the agent, which needs none). showStop: name the chosen stop above the search.
export function stopPicker({ onPick = () => {}, showStop = false } = {}) {
  const el = h('div', { class: 'tp' });
  let view = '';
  let typed = 0;   // the latest search, so a slow answer never replaces a newer one

  function show(next, ...parts) {
    view = next;
    typed++;
    el.replaceChildren(h('div', { class: `tp-view tp-${next}` }, ...parts));
  }
  const say = (box, text, kind = '') => box.replaceChildren(h('div', { class: `tp-hint ${kind}`, role: kind === 'bad' ? 'alert' : 'status' }, text));
  const waitingFor = (box, text) => box.replaceChildren(h('div', { class: 'tp-hint', role: 'status' }, h('i', { class: 'tp-spin', 'aria-hidden': 'true' }), text));
  const back = (to) => h('button', { class: 'tp-back', onclick: to }, iconEl('prev'), 'Back');
  const enterPicks = (input, results) => input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); results.querySelector('button.tp-row')?.click(); } });

  // ---------- 1. the agency ----------
  function agencies() {
    const input = h('input', { class: 'tp-field', placeholder: 'City or agency', 'aria-label': 'Search agencies', autocomplete: 'off', 'data-own-enter': '' });
    const list = h('div', { class: 'tp-results' });
    const note = h('div', {});
    const row = (a) => h('div', { class: 'tp-line' },
      h('button', { class: `tp-row ${a.id === settings.transit.agency ? 'on' : ''}`, onclick: () => choose(a, note) },
        h('span', {}, h('b', {}, a.name), h('small', {}, a.place)),
        a.type === 'gtfs' && !a.realtime ? h('small', { class: 'tp-tag', title: 'This agency shares its timetable, not live times' }, 'Timetable') : ''),
      settings.transit.own.includes(a) ? h('button', { class: 'tp-x', title: `Remove ${a.name}`, 'aria-label': `Remove ${a.name}`, onclick: () => remove(a) }, iconEl('trash')) : '');
    const paint = () => {
      const hits = matchAgencies([...settings.transit.own, ...PRESETS], input.value);
      list.replaceChildren(...(hits.length ? hits.map(row) : [h('div', { class: 'tp-hint' }, 'Not on the list yet. You can add any agency below.')]));
    };
    input.addEventListener('input', paint);
    enterPicks(input, list);
    paint();
    show('agencies', settings.transit.agency ? back(home) : '', input, note, list, h('div', { class: 'tp-more' },
      h('button', { class: 'tp-row', onclick: add }, iconEl('plus'), h('span', {}, h('b', {}, 'Add your own'), h('small', {}, 'Any agency that shares its times'))),
      h('button', { class: `tp-row ${settings.transit.agency === 'agent' ? 'on' : ''}`, onclick: () => choose(AGENT, note) }, iconEl('spark'), h('span', {}, h('b', {}, AGENT.name), h('small', {}, AGENT.place)))));
    return input;
  }
  async function choose(agency, note) {
    if (!(await askToRead(agency))) { say(note, NO_ACCESS(agency), 'bad'); return; }
    setAgency(agency.id);
    home();
    if (agency.type === 'agent') onPick(); else el.querySelector('input')?.focus({ preventScroll: true });
  }
  function remove(agency) {
    const own = settings.transit.own.filter((a) => a !== agency);
    setTransit({ own, ...(settings.transit.agency === agency.id && { agency: null, stop: null }) });
    giveBack(agency, own.concat(currentAgency() || []));
    agencies();
  }

  // ---------- 2. your own ----------
  function add() {
    if (settings.transit.own.length >= MAX_OWN) { say(el.querySelector('.tp-view > div'), 'That’s as many as fit. Remove one first.', 'bad'); return; }
    let type = 'gtfs';
    let chosen = false;
    const field = (name, label, placeholder, attrs = {}) => h('label', { class: 'tp-label', 'data-field': name }, label, h('input', { class: 'tp-field', name, placeholder, autocomplete: 'off', spellcheck: 'false', 'data-own-enter': '', ...attrs }));
    const name = field('name', 'Agency name', 'Like Maple City Transit');
    const url = field('url', 'Link', 'https://');
    const realtime = field('realtime', 'Live times link (optional)', 'https://');
    const key = field('key', 'Key', 'Only if the agency gave you one', { type: 'password' });
    const keyName = field('keyName', 'What the key is called', 'api_key');
    const keyIn = h('label', { class: 'tp-label' }, 'Where the key goes', h('select', { class: 'tp-field', name: 'keyIn' }, h('option', { value: 'query' }, 'In the link'), h('option', { value: 'header' }, 'In a header')));
    const seg = h('div', { class: 'tp-seg', role: 'radiogroup', 'aria-label': 'Where the times come from' }, ...KINDS.map(([id, label]) => h('button', { type: 'button', role: 'radio', 'data-type': id, onclick: () => { chosen = true; type = id; paint(); } }, label)));
    const help = h('div', { class: 'tp-hint' });
    const note = h('div', {});
    const save = h('button', { type: 'submit', class: 'tp-go' }, 'Add agency');
    function paint() {
      seg.querySelectorAll('button').forEach((b) => { b.classList.toggle('on', b.dataset.type === type); b.setAttribute('aria-checked', String(b.dataset.type === type)); });
      help.textContent = KINDS.find(([id]) => id === type)[2];
      realtime.hidden = type !== 'gtfs';
      key.hidden = type === 'infopoint';
      keyName.hidden = keyIn.hidden = type !== 'gtfs' || !key.lastChild.value.trim();
    }
    url.addEventListener('input', () => { const g = guessType(url.lastChild.value); if (g && !chosen) { type = g; paint(); } });
    key.addEventListener('input', paint);
    const form = h('form', { class: 'tp-form', novalidate: '' }, name, url, seg, help, realtime, key, keyName, keyIn, note, save);
    form.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.matches('input')) { e.preventDefault(); form.requestSubmit(); } });
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (save.disabled) return;
      note.replaceChildren();
      const { agency, error, field: bad } = cleanAgency({ ...Object.fromEntries([name, url, realtime, key, keyName, keyIn].map((l) => [l.lastChild.name, l.lastChild.value])), type });
      if (error) { say(note, error, 'bad'); form.querySelector(`[name="${bad}"]`)?.focus(); return; }
      if (!(await askToRead(agency))) { say(note, `${NO_ACCESS(agency)} Nothing was added.`, 'bad'); return; }
      save.disabled = true;
      waitingFor(note, 'Checking that it works…');
      try {
        await providerFor(agency).near(0, 0, 1);   // reads its stops, so a wrong link shows now and not later
        setTransit({ own: [...settings.transit.own, agency], agency: agency.id, stop: null });
        home();
        el.querySelector('input')?.focus({ preventScroll: true });
      } catch (err) {
        giveBack(agency, [...settings.transit.own, currentAgency()].filter(Boolean));
        say(note, err.kind === 'key' ? 'The agency didn’t accept that key.' : err.message, 'bad');
        save.disabled = false;
      }
    });
    paint();
    show('add', back(agencies), form, h('div', { class: 'tp-hint' }, 'No link anywhere? Go back and pick “My AI agent”, then ask it to send your bus times.'));
    name.lastChild.focus({ preventScroll: true });
  }

  // ---------- 3. the stop ----------
  function stops() {
    const agency = currentAgency();
    const provider = currentProvider();
    const top = h('button', { class: 'tp-agency', title: 'Change agency', onclick: () => agencies().focus({ preventScroll: true }) }, iconEl(agency.type === 'agent' ? 'spark' : 'bus'),
      h('span', {}, h('b', {}, agency.name), agency.place ? h('small', {}, agency.place) : ''), h('em', {}, 'Change'));
    if (agency.type === 'agent') {
      show('stops', top, h('div', { class: 'tp-hint' }, 'Tell your agent which bus you take. It sends the times, and they show up here.'));
      return;
    }
    const picked = h('div', { class: 'tp-picked', hidden: true });
    const input = h('input', { class: 'tp-field', placeholder: 'Search stops', 'aria-label': 'Search stops', autocomplete: 'off', 'data-own-enter': '' });
    const near = h('button', { class: 'tp-near', title: 'Stops near where you are now' }, iconEl('pin'), 'Near me');
    const results = h('div', { class: 'tp-results' });
    const row = (s) => h('button', { class: `tp-row ${s.id === settings.transit.stop ? 'on' : ''}`, onclick: () => { setTransit({ stop: s.id }); if (showStop) stops(); onPick(); } },
      h('span', {}, h('b', {}, s.name), s.direction ? h('small', {}, s.direction) : ''),
      h('small', {}, s.meters != null ? distanceWords(s.meters, settings.weather.units === 'f') : s.code ? `#${s.code}` : ''));
    const list = async (ask, none) => {
      const mine = ++typed;
      const slow = setTimeout(() => { if (mine === typed) waitingFor(results, agency.type === 'gtfs' ? 'Getting the list of stops…' : 'Looking…'); }, 150);
      try {
        const hits = await ask();
        if (mine === typed) { if (hits.length) results.replaceChildren(...hits.map(row)); else say(results, none); }
      } catch (e) {
        if (mine === typed) say(results, typeof e.code === 'number' ? 'Chrome couldn’t tell where you are. Search by name instead.' : e.message, 'bad');
      } finally { clearTimeout(slow); }
    };
    let timer;
    input.addEventListener('input', () => {
      clearTimeout(timer);
      const q = input.value.trim();
      if (!q) { typed++; say(results, HINT); return; }
      timer = setTimeout(() => list(() => provider.search(q, 6), 'No stops match. Try fewer words.'), agency.type === 'onebusaway' ? 400 : 80);
    });
    enterPicks(input, results);
    near.addEventListener('click', () => list(async () => {   // the only place that asks where you are
      const { coords } = await new Promise((resolve, reject) => navigator.geolocation.getCurrentPosition(resolve, reject, { timeout: 10_000, maximumAge: 60_000 }));
      return provider.near(coords.latitude, coords.longitude, 6);
    }, 'No stops within walking distance. Search by name instead.'));
    say(results, HINT);
    show('stops', top, picked, h('div', { class: 'tp-find' }, input, near), results);
    canRead(agency).then((ok) => { if (!ok && results.isConnected) results.replaceChildren(allow(agency, stops)); });
    if (showStop && settings.transit.stop) {
      const id = settings.transit.stop;
      provider.stop(id).then(({ stop }) => { picked.hidden = false; picked.replaceChildren(iconEl('check'), h('span', {}, stop ? [stop.name, stop.direction].filter(Boolean).join(', ') : `Stop ${id}`)); }).catch(() => {});
    }
  }

  const home = () => (currentAgency() ? stops() : agencies());
  home();
  // Follow a change made elsewhere (the panel, an agent), but never while someone is typing here.
  let last = `${settings.transit.agency}:${settings.transit.stop}`;
  const off = on('settings', () => {
    if (!el.isConnected) { off(); return; }
    const now = `${settings.transit.agency}:${settings.transit.stop}`;
    if (now === last) return;
    last = now;
    if (view !== 'add' && !el.contains(document.activeElement)) home();
  });
  el.home = home;
  el.focusFirst = () => el.querySelector('input')?.focus({ preventScroll: true });
  return el;
}

// "Chrome needs your OK": shown when an agency was set by an agent, or the permission was taken away.
export function allow(agency, onOk) {
  const box = h('div', { class: 'tp-allow' }, h('span', {}, `Chrome needs your OK to read ${siteOf(agency)}.`),
    h('button', { class: 'tp-go', onclick: async () => { if (await askToRead(agency)) onOk(); else box.firstChild.textContent = NO_ACCESS(agency); } }, 'Allow'));
  return box;
}
