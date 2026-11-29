// Clock, greeting and the first-run name prompt.
import { settings, saveSettings, on } from './store.js';
import { h, iconEl, setOpen, dismissible, toggleOpen } from './ui.js';
import { greetingMantra } from './mantras.js';

let clockEl;
let greetingEl;

function analog(d) {
  const ns = 'http://www.w3.org/2000/svg';
  const svgEl = document.createElementNS(ns, 'svg');
  svgEl.setAttribute('viewBox', '0 0 100 100');
  svgEl.setAttribute('class', 'analog');
  const deg = (v, max) => (v / max) * 360;
  const hand = (len, angle, w, cls) => `<line class="${cls}" x1="50" y1="50" x2="${50 + len * Math.sin((angle * Math.PI) / 180)}" y2="${50 - len * Math.cos((angle * Math.PI) / 180)}" stroke-width="${w}"/>`;
  const ticks = Array.from({ length: 12 }, (_, i) => { const a = (i * 30 * Math.PI) / 180; return `<line class="tick" x1="${50 + 40 * Math.sin(a)}" y1="${50 - 40 * Math.cos(a)}" x2="${50 + 44 * Math.sin(a)}" y2="${50 - 44 * Math.cos(a)}"/>`; }).join('');
  svgEl.innerHTML = `<circle cx="50" cy="50" r="47" class="face"/>${ticks}`
    + hand(24, deg(d.getHours() % 12 + d.getMinutes() / 60, 12), 3.2, 'hh')
    + hand(35, deg(d.getMinutes() + d.getSeconds() / 60, 60), 2.2, 'mh')
    + (settings.showSeconds ? hand(38, deg(d.getSeconds(), 60), 0.8, 'sh') : '') + '<circle cx="50" cy="50" r="2.2" class="pin"/>';
  return svgEl;
}

function render() {
  const d = new Date();
  clockEl.dataset.style = settings.clockStyle;
  if (settings.clockStyle === 'percent') {
    const pct = Math.floor(((d.getHours() * 3600 + d.getMinutes() * 60 + d.getSeconds()) / 86400) * 100);
    const next = `<span class="hm">${pct}%</span><span class="pct-label">of today</span>`;
    if (clockEl.innerHTML !== next) clockEl.innerHTML = next;
    renderGreeting(d);
    return;
  }
  if (settings.clockStyle === 'analog') {
    clockEl.replaceChildren(analog(d));
    renderGreeting(d);
    return;
  }
  let hours = d.getHours();
  const mins = String(d.getMinutes()).padStart(2, '0');
  let ampm = '';
  if (!settings.clock24) {
    ampm = hours >= 12 ? 'PM' : 'AM';
    hours = hours % 12 || 12;
  }
  const hh = settings.clock24 ? String(hours).padStart(2, '0') : String(hours);
  const parts = [`${hh}:${mins}`];
  const html = [`<span class="hm">${parts[0]}</span>`];
  if (settings.showSeconds) html.push(`<span class="sec">${String(d.getSeconds()).padStart(2, '0')}</span>`);
  if (ampm && settings.showAmPm) html.push(`<span class="ampm">${ampm}</span>`);
  const next = html.join('');
  if (clockEl.innerHTML !== next) clockEl.innerHTML = next;
  renderGreeting(d);
}

function partOfDay(d) {
  const hr = d.getHours();
  if (hr < 5) return 'evening';
  if (hr < 12) return 'morning';
  if (hr < 17) return 'afternoon';
  return 'evening';
}

let lastGreeting = '';
function renderGreeting(d) {
  const mantra = greetingMantra();
  if (mantra) {
    if (lastGreeting !== mantra) { lastGreeting = mantra; greetingEl.replaceChildren(h('span', { class: 'mantra-line' }, mantra)); }
    return;
  }
  const text = `Good ${partOfDay(d)}`;
  const key = text + settings.name;
  if (key === lastGreeting || greetingEl.querySelector('[contenteditable="true"]')) return;
  lastGreeting = key;
  const name = h('span', { class: 'name', spellcheck: 'false' }, settings.name);
  const edit = h('button', { class: 'icon-btn edit', title: 'Edit name', onclick: () => editName(name) }, iconEl('edit'));
  name.addEventListener('dblclick', () => editName(name));
  greetingEl.replaceChildren(text, settings.name ? ', ' : '', name, settings.name ? '.' : '', edit);
}

function editName(nameEl) {
  nameEl.contentEditable = 'true';
  nameEl.focus();
  document.getSelection().selectAllChildren(nameEl);
  const done = () => {
    nameEl.contentEditable = 'false';
    const v = nameEl.textContent.trim();
    if (v) saveSettings({ name: v });
    lastGreeting = '';
    render();
  };
  nameEl.addEventListener('blur', done, { once: true });
  nameEl.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); nameEl.blur(); }
    if (e.key === 'Escape') { nameEl.textContent = settings.name; nameEl.blur(); }
  });
}

function clockMenu(wrap) {
  const menu = h('div', { class: 'pop menu clock-menu', hidden: true });
  const fill = () => menu.replaceChildren(
    h('div', { class: 'menu-seg' }, ...[['digital', 'Clock'], ['percent', 'Percent'], ['analog', 'Analog']].map(([v, l]) =>
      h('button', { class: settings.clockStyle === v ? 'on' : '', onclick: () => { saveSettings({ clockStyle: v }); fill(); render(); } }, l))),
    settings.clockStyle === 'digital' && h('button', { onclick: () => { saveSettings({ clock24: !settings.clock24 }); fill(); render(); } }, settings.clock24 ? '12-hour clock' : '24-hour clock'),
    h('button', { onclick: () => { saveSettings({ showSeconds: !settings.showSeconds }); fill(); render(); } }, settings.showSeconds ? 'Hide seconds' : 'Show seconds'),
    settings.clockStyle === 'digital' && !settings.clock24 && h('button', { onclick: () => { saveSettings({ showAmPm: !settings.showAmPm }); fill(); render(); } }, settings.showAmPm ? 'Hide AM/PM' : 'Show AM/PM'),
  );
  fill();
  on('settings', fill);
  const btn = h('button', { class: 'icon-btn side-btn right', title: 'Clock options', onclick: () => toggleOpen(menu) }, iconEl('more'));
  wrap.append(btn, menu);
  dismissible(menu, () => setOpen(menu, false), [btn]);
}

export function initClock() {
  clockEl = document.getElementById('clock');
  greetingEl = document.getElementById('greeting');
  clockMenu(document.getElementById('clock-wrap'));
  render();
  // Tick on the second boundary so the minute flips exactly on time.
  const tick = () => { render(); setTimeout(tick, 1000 - (Date.now() % 1000) + 5); };
  tick();
  on('settings', () => { lastGreeting = ''; render(); });
}

export function askName() {
  return new Promise((resolve) => {
    const box = document.getElementById('onboard');
    const input = h('input', { class: 'goal-input', placeholder: '', 'aria-label': 'Your name', maxlength: '40' });
    box.replaceChildren(h('h2', {}, 'Hello, what’s your name?'), input);
    box.hidden = false;
    document.body.classList.remove('loading');
    document.getElementById('app').style.opacity = '0';
    input.focus();
    input.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' || !input.value.trim()) return;
      saveSettings({ name: input.value.trim() });
      box.style.transition = 'opacity 600ms';
      box.style.opacity = '0';
      setTimeout(() => {
        box.hidden = true;
        document.getElementById('app').style.opacity = '';
        resolve();
      }, 600);
    });
  });
}
