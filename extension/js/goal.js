// "What is your main goal for today?" — one goal per day, checkable, editable.
import { data, mutate, on, today } from './store.js';
import { h, iconEl, setOpen, dismissible, toggleOpen } from './ui.js';

const CHEERS = ['Great work.', 'Nicely done.', 'That’s the one that mattered.', 'Way to go.', 'Done. Enjoy the rest of the day.'];
let root;
let cheerTimer;

function goal() {
  const g = data.goal;
  return g && g.date === today() && g.text ? g : null;
}

export function setGoal(text) {
  mutate((d) => { d.goal = { text, date: today(), done: false }; }, { type: 'goal.set', text });
}
export function toggleGoal() {
  const done = !data.goal.done;
  mutate((d) => { d.goal.done = done; }, { type: 'goal.done', done });
  return done;
}
function clearGoal() {
  mutate((d) => { d.goal = { text: '', date: '', done: false }; }, { type: 'goal.clear' });
}

function renderPrompt() {
  const input = h('input', { class: 'goal-input', 'aria-label': 'Main goal for today', maxlength: '120' });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && input.value.trim()) setGoal(input.value.trim());
  });
  root.replaceChildren(h('p', { class: 'goal-prompt' }, 'What is your main goal for today?'), input);
}

function renderGoal(g) {
  const check = h('button', { class: `check ${g.done ? 'on' : ''}`, 'aria-label': g.done ? 'Mark not done' : 'Mark done' }, iconEl('check'));
  const text = h('span', { class: 'goal-text' }, g.text);
  const menu = h('div', { class: 'pop menu', hidden: true, style: { top: '100%', right: '-60px', marginTop: '8px' } },
    h('button', { onclick: () => { setOpen(menu, false); editGoal(text, g); } }, iconEl('edit'), 'Edit'),
    h('button', { onclick: () => { setOpen(menu, false); clearGoal(); } }, iconEl('trash'), 'Clear'),
  );
  const more = h('button', { class: 'icon-btn more', title: 'More', onclick: () => toggleOpen(menu) }, iconEl('more'));
  const row = h('div', { class: `goal-row ${g.done ? 'done' : ''}` }, check, text, more, menu);
  const cheer = h('div', { class: 'goal-cheer' }, '');
  check.addEventListener('click', () => {
    const done = toggleGoal();
    if (done) {
      cheer.textContent = CHEERS[Math.floor(Math.random() * CHEERS.length)];
      requestAnimationFrame(() => cheer.classList.add('show'));
      clearTimeout(cheerTimer);
      cheerTimer = setTimeout(() => cheer.classList.remove('show'), 3500);
    }
  });
  text.addEventListener('dblclick', () => editGoal(text, g));
  root.replaceChildren(h('div', { class: 'goal-label' }, 'Today'), row, cheer);
  undismiss?.();
  undismiss = dismissible(menu, () => setOpen(menu, false), [more]);
  root._cheer = cheer;
}

function editGoal(textEl, g) {
  const input = h('input', { class: 'goal-input', value: g.text, maxlength: '120' });
  textEl.replaceWith(input);
  input.focus();
  input.select();
  const commit = () => {
    const v = input.value.trim();
    if (done) return;
    done = true;
    if (v && v !== g.text) mutate((d) => { d.goal = { ...d.goal, text: v, done: false }; }, { type: 'goal.set', text: v });
    else { lastKey = ''; render(); }
  };
  let done = false;
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') commit();
    if (e.key === 'Escape') { input.value = g.text; commit(); }
  });
  input.addEventListener('blur', commit);
}

let lastKey = '';
let undismiss;
function render() {
  const g = goal();
  const key = g ? `${g.text}|${g.done}` : '';
  if (key === lastKey && root.childElementCount) return;
  const wasDoneToggle = g && lastKey.split('|')[0] === g.text;
  lastKey = key;
  if (!g) return renderPrompt();
  if (wasDoneToggle) {
    // Only the done state changed: update in place so the check animates.
    root.querySelector('.goal-row')?.classList.toggle('done', g.done);
    root.querySelector('.goal-row .check')?.classList.toggle('on', g.done);
    return;
  }
  renderGoal(g);
}

export function initGoal() {
  root = document.getElementById('focus');
  render();
  on('data', render);
  // New day: the goal resets on its own.
  setInterval(render, 60_000);
}

export const currentGoal = goal;
