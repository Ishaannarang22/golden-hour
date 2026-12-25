// Tasks panel (bottom right): Today / Inbox / Done, add, check, edit, reorder by drag.
import { data, mutate, on, uid } from './store.js';
import { h, iconEl, setOpen, dismissible, isPanelOpen } from './ui.js';

const LISTS = [['today', 'Today'], ['inbox', 'Inbox'], ['done', 'Done']];
let view = localStorage.getItem('gh.taskView') || 'today';
let pop;
let listEl;
let switchEl;
let badgeEl;
let pinnedOpen = localStorage.getItem('gh.tasksOpen') === '1';

export function addTask(title, list = 'today', source = 'you') {
  const task = { id: uid(), title, done: false, list, createdAt: Date.now(), doneAt: null, source };
  mutate((d) => { d.tasks.push(task); }, { type: 'task.add', task });
  return task;
}
export function updateTask(id, patch) {
  mutate((d) => {
    const t = d.tasks.find((x) => x.id === id);
    if (!t) return;
    Object.assign(t, patch);
    if ('done' in patch) t.doneAt = patch.done ? Date.now() : null;
  }, { type: 'task.update', id, patch });
}
export function deleteTask(id) {
  mutate((d) => { d.tasks = d.tasks.filter((x) => x.id !== id); }, { type: 'task.delete', id });
}
function reorder(ids) {
  mutate((d) => {
    const pos = new Map(ids.map((id, i) => [id, i]));
    d.tasks.sort((a, b) => (pos.get(a.id) ?? 1e9) - (pos.get(b.id) ?? 1e9));
  }, { type: 'task.order', ids });
}

function visible() {
  if (view === 'done') return data.tasks.filter((t) => t.done).sort((a, b) => (b.doneAt || 0) - (a.doneAt || 0));
  return data.tasks.filter((t) => t.list === view && !t.done);
}

// Who added a task. Any other agent, also one saved by an older version, is just AI.
const sourceLabel = (source) => (!source || source === 'you' ? '' : { chatgpt: 'ChatGPT', claude: 'Claude' }[source] || 'AI');

function row(t) {
  const check = h('button', { class: `check ${t.done ? 'on' : ''}`, 'aria-label': 'Toggle done' }, iconEl('check'));
  const text = h('span', { class: 't' }, t.title);
  const from = sourceLabel(t.source);
  const el = h('div', { class: `task ${t.done ? 'done' : ''}`, draggable: view !== 'done' ? 'true' : false, 'data-id': t.id },
    check, text,
    from && h('span', { class: 'src', title: `Added by ${from}` }, from),
    h('button', { class: 'icon-btn x', title: 'Delete', onclick: () => leave(el, () => deleteTask(t.id)) }, iconEl('close')),
  );
  check.addEventListener('click', () => {
    check.classList.toggle('on');
    el.classList.toggle('done');
    leave(el, () => updateTask(t.id, { done: !t.done }), 420);
  });
  text.addEventListener('dblclick', () => {
    text.contentEditable = 'true';
    text.focus();
    document.getSelection().selectAllChildren(text);
    const commit = () => {
      text.contentEditable = 'false';
      const v = text.textContent.trim();
      if (v && v !== t.title) updateTask(t.id, { title: v }); else text.textContent = t.title;
    };
    text.addEventListener('blur', commit, { once: true });
    text.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); text.blur(); }
      if (e.key === 'Escape') { text.textContent = t.title; text.blur(); }
    });
  });
  return el;
}

function leave(el, fn, delay = 0) {
  setTimeout(() => {
    el.classList.add('leaving');
    setTimeout(fn, 260);
  }, delay);
}

function renderList() {
  const items = visible();
  const counts = {
    today: data.tasks.filter((t) => t.list === 'today' && !t.done).length,
    inbox: data.tasks.filter((t) => t.list === 'inbox' && !t.done).length,
    done: data.tasks.filter((t) => t.done).length,
  };
  switchEl.replaceChildren(...LISTS.map(([id, label]) =>
    h('button', { class: `chip ${view === id ? 'on' : ''}`, onclick: () => { view = id; localStorage.setItem('gh.taskView', id); renderList(); } },
      label, counts[id] ? h('span', { class: 'n' }, counts[id]) : '')));
  if (!items.length) {
    const msg = view === 'done' ? 'Nothing finished yet' : view === 'today' ? 'Add a task to get started' : 'Your inbox is clear';
    listEl.replaceChildren(h('div', { class: 'empty' }, iconEl('sun'), msg));
  } else {
    listEl.replaceChildren(...items.map(row));
  }
  badgeEl.textContent = counts.today || '';
  badgeEl.hidden = !counts.today;
}

function enableDrag() {
  let dragged;
  listEl.addEventListener('dragstart', (e) => {
    dragged = e.target.closest('.task');
    dragged?.classList.add('dragging');
  });
  listEl.addEventListener('dragend', () => {
    if (!dragged) return;
    dragged.classList.remove('dragging');
    reorder([...listEl.querySelectorAll('.task')].map((el) => el.dataset.id));
    dragged = null;
  });
  listEl.addEventListener('dragover', (e) => {
    if (!dragged) return;
    e.preventDefault();
    const after = [...listEl.querySelectorAll('.task:not(.dragging)')].find((el) => {
      const r = el.getBoundingClientRect();
      return e.clientY < r.top + r.height / 2;
    });
    if (after) listEl.insertBefore(dragged, after); else listEl.append(dragged);
  });
}

export function openTasks(open = !isPanelOpen(pop)) {
  setOpen(pop, open);
  if (open) setTimeout(() => pop.querySelector('.new-task input')?.focus(), 80);
}

export function initTasks(dock, { onExpand } = {}) {
  const input = h('input', { placeholder: 'New task', 'aria-label': 'New task', maxlength: '200' });
  input.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' || !input.value.trim()) return;
    addTask(input.value.trim(), view === 'done' ? 'today' : view);
    input.value = '';
  });
  listEl = h('div', { class: 'task-list' });
  switchEl = h('div', { class: 'list-switch' });
  pop = h('div', { class: 'pop tasks-pop', hidden: true },
    h('div', { class: 'tasks-head' },
      h('div', { class: 'title' }, iconEl('sun'), 'Tasks'),
      h('button', {
        class: `icon-btn ${pinnedOpen ? 'pinned' : ''}`, title: 'Keep open',
        onclick: (e) => { pinnedOpen = !pinnedOpen; localStorage.setItem('gh.tasksOpen', pinnedOpen ? '1' : '0'); e.currentTarget.classList.toggle('pinned', pinnedOpen); },
      }, iconEl('pin')),
      h('button', { class: 'icon-btn', title: 'Full screen board (T)', onclick: () => onExpand?.() }, iconEl('expand')),
    ),
    switchEl, listEl,
    h('label', { class: 'new-task' }, iconEl('plus'), input),
  );
  badgeEl = h('span', { class: 'badge', hidden: true });
  const btn = h('button', { class: 'tile', title: 'Tasks', onclick: () => openTasks() },
    h('span', {}, 'Tasks', badgeEl), iconEl('tasks'));
  const wrap = h('div', { class: 'anchor dock-item', 'data-widget': 'todo' }, pop, btn);
  dock.append(wrap);
  dismissible(pop, () => { if (!pinnedOpen) setOpen(pop, false); }, [btn]);
  enableDrag();
  renderList();
  on('data', () => { if (!listEl.querySelector('[contenteditable="true"]')) renderList(); });
  if (pinnedOpen) openTasks(true);
}
