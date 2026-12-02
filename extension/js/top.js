// Top three: your highest-priority tasks, kept up to date by an agent through the bridge (set_top_tasks).
// You can check them off here; the agent sees what you finished and replaces it on its next run.
import { data, mutate, on } from './store.js';
import { h, iconEl } from './ui.js';
import { openSettings } from './settings.js';

const FROM = { chatgpt: 'ChatGPT', claude: 'Claude', friday: 'Friday' };
let root;
let shown = '';

function ago(at) {
  const m = Math.floor((Date.now() - at) / 60_000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m} min ago`;
  return m < 1440 ? `${Math.floor(m / 60)}h ago` : `${Math.floor(m / 1440)}d ago`;
}

function setDone(id, done) {
  mutate((d) => { const t = d.top.items.find((x) => x.id === id); if (t) t.done = done; }, { type: 'top.done', id, done });
}

function rowEl(t) {
  return h('li', { class: `top-row ${t.done ? 'done' : ''}` },
    h('button', { class: `check ${t.done ? 'on' : ''}`, 'aria-label': `${t.done ? 'Mark not done' : 'Mark done'}: ${t.title}`, onclick: () => setDone(t.id, !t.done) }, iconEl('check')),
    h('div', { class: 'top-mid' }, h('div', { class: 'top-title' }, t.title), t.why ? h('div', { class: 'top-why' }, t.why) : ''));
}

function render() {
  const { items, at, source } = data.top;
  const key = JSON.stringify([items, at]);
  if (key !== shown) {
    shown = key;
    root.replaceChildren(...(items.length
      ? [h('div', { class: 'top-card' }, h('div', { class: 'goal-label' }, 'Top three'), h('ol', { class: 'top-list' }, ...items.map(rowEl)), h('div', { class: 'top-when' }))]
      : [h('button', { class: 'pill-btn', onclick: () => openSettings('connections') }, iconEl('links'), 'Connect ChatGPT'),
        h('div', { class: 'below-hint' }, 'Your top three tasks show here once an agent sets them')]));
  }
  const when = root.querySelector('.top-when');
  if (when) when.textContent = `${FROM[source] ? `${FROM[source]} · ` : ''}updated ${ago(at)}`;
}

export function buildTop() {
  root = h('div', { class: 'below top-mode', hidden: true });
  render();
  on('data', render);
  setInterval(render, 30_000);
  return root;
}
