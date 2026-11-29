// Full-screen "Today" board: big, calm list of today's tasks over the photo. Toggle with T.
import { data, on } from './store.js';
import { h, iconEl, setOpen, isPanelOpen } from './ui.js';
import { updateTask, addTask } from './tasks.js';
import { currentGoal } from './goal.js';
import { upcomingEvents } from './calendar.js';

let root;

function render() {
  if (root.hidden) return;
  const tasks = data.tasks.filter((t) => t.list === 'today');
  const open = tasks.filter((t) => !t.done);
  const done = tasks.filter((t) => t.done);
  const goal = currentGoal();
  const now = Date.now();
  const endOfDay = new Date().setHours(23, 59, 59, 999);
  const events = upcomingEvents().filter((e) => !e.allDay && e.end > now && e.start < endOfDay).slice(0, 4);
  const input = h('input', { class: 'board-add', placeholder: 'Add a task for today' });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && input.value.trim()) { addTask(input.value.trim()); input.value = ''; }
  });
  root.replaceChildren(
    h('button', { class: 'icon-btn board-close', title: 'Close (Esc)', onclick: () => toggleBoard(false) }, iconEl('close')),
    h('div', { class: 'board-inner' },
      h('div', { class: 'board-date' }, new Date().toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })),
      h('h1', {}, 'Today'),
      goal && h('div', { class: `board-goal ${goal.done ? 'done' : ''}` }, h('span', { class: 'lbl' }, 'Main goal'), goal.text),
      h('ul', { class: 'board-list' },
        ...open.map((t) => item(t)),
        ...done.map((t) => item(t))),
      input,
      events.length ? h('div', { class: 'board-events' }, ...events.map((e) =>
        h('div', {}, h('span', { class: 'time' }, new Date(e.start).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })), e.title))) : '',
      h('div', { class: 'board-count' }, tasks.length ? `${done.length} of ${tasks.length} done` : 'Nothing planned yet'),
    ),
  );
}

function item(t) {
  const check = h('button', { class: `check ${t.done ? 'on' : ''}`, 'aria-label': 'Toggle done', onclick: () => updateTask(t.id, { done: !t.done }) }, iconEl('check'));
  return h('li', { class: t.done ? 'done' : '' }, check, h('span', {}, t.title));
}

export function toggleBoard(open = !isPanelOpen(root)) {
  setOpen(root, open);
  document.body.classList.toggle('board-open', open);
  if (open) render();
}

export function initBoard() {
  root = document.getElementById('board');
  on('data', render);
  on('events', render);
  document.addEventListener('keydown', (e) => {
    if (e.target.closest('input, textarea, [contenteditable="true"]') || e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key.toLowerCase() === 't') toggleBoard();
    if (e.key === 'Escape' && !root.hidden) toggleBoard(false);
  });
}
