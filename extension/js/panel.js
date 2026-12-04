// Frosted glass panels you can place: drag the top to move one, the corner to resize it, double-click the top to put it back.
// The top-left corner is saved in settings[key] as a fraction of the window (0 to 1 each way) plus a scale, so a panel keeps
// its place when the window changes size, and its corner stays put when it grows or shrinks. It is always kept on screen.
// A panel made with rows ({ height, min, max, initial }) also grows taller or shorter by whole rows when the corner is
// dragged down or up; the count is saved as settings[key].rows and the card gets it as the --rows CSS variable.
import { settings, saveSettings, on } from './store.js';
import { h } from './ui.js';

const MIN_SCALE = 0.75;
const MAX_SCALE = 1.6;
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

function savePlacement(key, patch) {
  Object.assign(settings[key], patch);   // set directly: saveSettings(patch) can't clear a value back to null
  saveSettings();
}
export function resetPlacement(key) {
  savePlacement(key, { x: null, y: null, scale: 1, ...('rows' in settings[key] && { rows: null }) });
}

// Builds the panel for settings[key] around a header and its content, and adds it to the page.
export function glassPanel(key, { label, head, body, rows }) {
  head.classList.add('gp-head');
  head.title = 'Drag to move. Double-click to put it back.';
  const grip = h('div', { class: 'gp-resize', title: 'Drag to resize', 'aria-hidden': 'true' });
  const card = h('div', { class: 'gp-card' }, head, ...body, grip);
  const panel = h('aside', { class: `gpanel ${key} widget`, 'data-widget': key, 'aria-label': label }, card);

  const savedScale = () => clamp(Number(settings[key].scale) || 1, MIN_SCALE, MAX_SCALE);
  const rowCount = () => (rows ? clamp(Number(settings[key].rows) || rows.initial, rows.min, rows.max) : 0);
  const spotOf = (left, top) => ({ x: +(left / innerWidth).toFixed(4), y: +(top / innerHeight).toFixed(4) });
  function place() {
    const scale = savedScale();
    card.style.zoom = scale === 1 ? '' : String(scale);
    if (rows) card.style.setProperty('--rows', rowCount());
    const { x, y } = settings[key];
    const free = x != null && y != null;
    panel.classList.toggle('placed', free);
    if (!free) { panel.style.left = ''; panel.style.top = ''; return; }
    const r = panel.getBoundingClientRect();
    panel.style.left = `${Math.round(clamp(x * innerWidth, 0, Math.max(0, innerWidth - r.width)))}px`;
    panel.style.top = `${Math.round(clamp(y * innerHeight, 0, Math.max(0, innerHeight - r.height)))}px`;
  }
  function pinAt(r) {
    panel.classList.add('placed');
    panel.style.left = `${r.left}px`;
    panel.style.top = `${r.top}px`;
  }
  function drag(e, onMove, onEnd) {
    e.preventDefault();
    const sx = e.clientX;
    const sy = e.clientY;
    panel.classList.add('dragging');
    const move = (ev) => onMove(ev.clientX - sx, ev.clientY - sy);
    const up = () => {
      removeEventListener('pointermove', move);
      removeEventListener('pointerup', up);
      removeEventListener('pointercancel', up);
      panel.classList.remove('dragging');
      onEnd();
    };
    addEventListener('pointermove', move);
    addEventListener('pointerup', up);
    addEventListener('pointercancel', up);
  }
  head.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || e.target.closest('button, input, a')) return;
    const r = panel.getBoundingClientRect();
    let left = r.left;
    let top = r.top;
    pinAt(r);
    drag(e, (dx, dy) => {
      left = clamp(r.left + dx, 0, Math.max(0, innerWidth - r.width));
      top = clamp(r.top + dy, 0, Math.max(0, innerHeight - r.height));
      panel.style.left = `${left}px`;
      panel.style.top = `${top}px`;
    }, () => { if (left !== r.left || top !== r.top) savePlacement(key, spotOf(left, top)); else place(); });
  });
  head.addEventListener('dblclick', (e) => { if (!e.target.closest('button, input')) resetPlacement(key); });
  grip.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    const r = panel.getBoundingClientRect();
    const start = savedScale();
    const startRows = rowCount();
    let scale = start;
    let n = startRows;
    pinAt(r);
    drag(e, (dx, dy) => {
      scale = clamp((start * (r.width + dx)) / r.width, MIN_SCALE, MAX_SCALE);
      card.style.zoom = String(scale);
      if (!rows) return;
      const next = clamp(startRows + Math.round(dy / (rows.height * scale)), rows.min, rows.max);
      if (next === n) return;
      n = next;
      settings[key].rows = n;
      card.style.setProperty('--rows', n);
      rows.changed?.();
    }, () => savePlacement(key, { scale: +scale.toFixed(3), ...(rows && { rows: n }), ...spotOf(r.left, r.top) }));
  });

  document.getElementById('app').append(panel);
  on('settings', () => queueMicrotask(place));   // after every settings listener, so visibility is applied and the panel can be measured
  addEventListener('resize', place);
  place();
  return { panel, place, rowCount };
}
