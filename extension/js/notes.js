// Notes (top left): quick notes that autosave and sync, so assistants can read and add them.
import { data, mutate, on, uid } from './store.js';
import { h, iconEl, setOpen, dismissible, toggleOpen } from './ui.js';

let pop;
let listEl;
let editor;
let currentId = null;
let saveTimer;

const notes = () => [...(data.notes || [])].sort((a, b) => b.updatedAt - a.updatedAt);
const titleOf = (n) => (n.text.split('\n')[0] || 'New note').slice(0, 40);

export function addNote(text, source = 'you') {
  const note = { id: uid(), text, updatedAt: Date.now(), source };
  mutate((d) => { d.notes = [...(d.notes || []), note]; }, { type: 'note.add', note });
  return note;
}
function updateNote(id, text) {
  mutate((d) => { const n = d.notes.find((x) => x.id === id); if (n) { n.text = text; n.updatedAt = Date.now(); } }, { type: 'note.update', id, text });
}
function deleteNote(id) {
  mutate((d) => { d.notes = d.notes.filter((x) => x.id !== id); }, { type: 'note.delete', id });
  if (currentId === id) currentId = null;
}

function renderList() {
  const all = notes();
  if (!currentId && all.length) currentId = all[0].id;
  listEl.replaceChildren(
    h('button', { class: 'note-new', onclick: () => { currentId = addNote('').id; renderList(); editor.focus(); } }, iconEl('plus'), 'New note'),
    ...all.map((n) => h('div', { class: `note-item ${n.id === currentId ? 'on' : ''}`, onclick: () => { currentId = n.id; renderList(); } },
      h('div', { class: 'note-title' }, titleOf(n)),
      h('div', { class: 'note-date' }, new Date(n.updatedAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })),
      h('button', { class: 'icon-btn x', title: 'Delete note', onclick: (e) => { e.stopPropagation(); deleteNote(n.id); renderList(); } }, iconEl('trash')))),
  );
  const cur = all.find((n) => n.id === currentId);
  if (document.activeElement !== editor) editor.value = cur ? cur.text : '';
  editor.disabled = !cur;
  editor.placeholder = cur ? 'Write something…' : 'Create a note to start writing';
}

export function initNotes(topLeft) {
  listEl = h('div', { class: 'note-list' });
  editor = h('textarea', { class: 'note-editor', spellcheck: 'true', maxlength: '200000' });
  editor.addEventListener('input', () => {
    clearTimeout(saveTimer);
    const id = currentId;
    const text = editor.value;
    saveTimer = setTimeout(() => id && updateNote(id, text), 400);
  });
  pop = h('div', { class: 'pop notes-pop', hidden: true }, h('h3', {}, iconEl('edit'), 'Notes'), h('div', { class: 'notes-body' }, listEl, editor));
  const btn = h('button', { class: 'tile', title: 'Notes', onclick: () => { renderList(); toggleOpen(pop); } }, iconEl('edit'), 'Notes');
  topLeft.append(h('div', { class: 'anchor', 'data-widget': 'notes' }, btn, pop));
  dismissible(pop, () => setOpen(pop, false), [btn]);
  on('data', () => { if (!pop.hidden) renderList(); });
}
