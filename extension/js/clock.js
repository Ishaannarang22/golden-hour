// Clock, greeting and the first-run name prompt.
import { settings, saveSettings, on } from './store.js';
import { h, iconEl, setOpen, dismissible } from './ui.js';

let clockEl;
let greetingEl;

function render() {
  const d = new Date();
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
  const menu = h('div', { class: 'pop menu', hidden: true, style: { top: '50%', left: 'calc(100% + 56px)', transform: 'translateY(-50%)' } });
  const fill = () => menu.replaceChildren(
    h('button', { onclick: () => { saveSettings({ clock24: !settings.clock24 }); fill(); render(); } }, settings.clock24 ? '12-hour clock' : '24-hour clock'),
    h('button', { onclick: () => { saveSettings({ showSeconds: !settings.showSeconds }); fill(); render(); } }, settings.showSeconds ? 'Hide seconds' : 'Show seconds'),
    !settings.clock24 && h('button', { onclick: () => { saveSettings({ showAmPm: !settings.showAmPm }); fill(); render(); } }, settings.showAmPm ? 'Hide AM/PM' : 'Show AM/PM'),
  );
  fill();
  const btn = h('button', { class: 'icon-btn side-btn right', title: 'Clock options', onclick: () => setOpen(menu, menu.hidden) }, iconEl('more'));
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
