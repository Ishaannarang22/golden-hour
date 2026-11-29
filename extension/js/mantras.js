// Mantras: short phrases that sometimes replace the greeting, and show at the bottom during focus.
import { settings, saveSettings } from './store.js';

// Original short affirmations.
export const BUILTIN = [
  'Care for yourself.', 'Breathe in. Begin again.', 'One thing at a time, done well.', 'You are exactly where you need to be.',
  'This hour is for the work that matters.', 'Steady attention is a quiet superpower.', 'Small, calm steps add up.',
  'Come back to the task, gently.', 'Depth over speed.', 'Be here for this.', 'Progress, not perfection.', 'Let it be easy.',
];

const HISTORY = 'gh.mantraHistory';
const CHANCE = { rarely: 0.12, often: 0.4, always: 1 };

export function pool() {
  const m = settings.mantras;
  const custom = m.custom.map((c) => c.text);
  if (m.useMine && custom.length) return m.useBuiltin ? [...BUILTIN, ...custom] : custom;
  return BUILTIN;
}

function remember(text) {
  const h = JSON.parse(localStorage.getItem(HISTORY) || '[]').filter((x) => x !== text);
  h.unshift(text);
  localStorage.setItem(HISTORY, JSON.stringify(h.slice(0, 30)));
}
export const history = () => JSON.parse(localStorage.getItem(HISTORY) || '[]');

// Decided once per page load so the greeting doesn't flicker.
let chosen;
export function greetingMantra() {
  if (chosen !== undefined) return chosen;
  const m = settings.mantras;
  chosen = null;
  if (!settings.name) return chosen;   // first visit: always greet
  if (m.enabled && Math.random() < (CHANCE[m.frequency] || 0)) {
    const p = pool();
    chosen = p[Math.floor(Math.random() * p.length)];
    remember(chosen);
  }
  return chosen;
}

export function focusMantra() {
  const p = pool();
  const day = Math.floor(Date.now() / 86_400_000);
  return p[day % p.length];
}

export function toggleFavorite(text) {
  const f = settings.mantras.favorites;
  const i = f.indexOf(text);
  if (i >= 0) f.splice(i, 1); else f.push(text);
  saveSettings();
}
