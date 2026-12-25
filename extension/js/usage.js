// Usage counts: which features get used, as names from a short list and nothing else, never what anyone writes.
// Only someone who is signed in is counted, since the sign-in step says so, and not when they turned it off in
// Settings > Account or their browser asks not to be tracked. Names wait here and go out together, at most twice an hour.
import { cloud } from './cloud.js';
import { timerState } from './focus.js';
import { data, on } from './store.js';

const KEY = 'gh.usage';           // { names, sentAt, openedOn }
const EVERY = 30 * 60_000;
const MOST = 50;
const read = () => { try { return { names: [], sentAt: 0, openedOn: '', ...JSON.parse(localStorage.getItem(KEY)) }; } catch { return { names: [], sentAt: 0, openedOn: '' }; } };
const write = (u) => localStorage.setItem(KEY, JSON.stringify(u));
const allowed = () => !!cloud.account()?.counts && !navigator.globalPrivacyControl && navigator.doNotTrack !== '1';

export function count(name) {
  if (!allowed()) return;
  const u = read();
  if (u.names.length < MOST) write({ ...u, names: [...u.names, name] });
  send(name === 'signed_out');   // the last chance
}
function send(now = false) {
  if (!allowed()) return localStorage.removeItem(KEY);
  const u = read();
  if (!u.names.length || (!now && Date.now() - u.sentAt < EVERY)) return;
  write({ ...u, names: [], sentAt: Date.now() });
  cloud.api('POST', '/v1/events', { events: u.names }).catch(() => {});   // a lost count doesn't matter
}

const OPS = {
  'goal.set': () => 'goal_set', 'goal.done': (op) => op.done && 'goal_completed', 'top.done': (op) => op.done && 'top_task_completed',
  'task.add': () => 'task_added', 'task.update': (op) => op.patch.done && 'task_completed', 'note.add': () => 'note_added',
  'focus.session': () => 'focus_finished', 'card.event': () => 'card_clicked', 'card.dismiss': () => 'card_dismissed',
  'view.end': () => 'view_closed', 'wishes.set': () => 'wishes_saved',
};

export function initUsage() {
  let view = data.view?.startedAt;
  let running = timerState().running;
  let playing = null;
  let tiles = null;
  const all = () => Object.values(data.widgets).reduce((n, list) => n + list.length, 0);
  on('op', (op) => {
    const name = OPS[op.type]?.(op);
    if (name) count(name);
    if (op.type === 'widgets.set' && tiles != null && all() > tiles) count('widget_added');
    tiles = all();
  });
  on('data', () => { if (data.view && data.view.startedAt !== view) count('view_shown'); view = data.view?.startedAt; tiles ??= all(); });
  on('timer', (t) => { const now = t.running && t.phase === 'focus'; if (now && !running) count('focus_started'); running = now; });
  on('sound', (s) => { if (s.playing && s.playing !== playing) count('sound_played'); if ('playing' in s) playing = s.playing; });
  on('sync', () => {
    if (!allowed()) return;
    const today = new Date().toDateString();
    const u = read();
    if (u.openedOn !== today) { write({ ...u, openedOn: today }); count('app_opened'); }   // once a day, not once a tab
    send();
  });
}
