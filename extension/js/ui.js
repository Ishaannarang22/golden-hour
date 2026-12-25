// Small DOM helpers, icons and toasts.

export function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === false || v == null) continue;
    if (k === 'class') el.className = v;
    else if (k === 'html') el.innerHTML = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === 'style' && typeof v === 'object') for (const [p, val] of Object.entries(v)) { if (p.startsWith('--')) el.style.setProperty(p, val); else el.style[p] = val; }
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat()) {
    if (c == null || c === false) continue;
    el.append(c.nodeType ? c : document.createTextNode(String(c)));
  }
  return el;
}

const P = (d) => `<path d="${d}"/>`;
const svg = (inner, vb = 24) =>
  `<svg viewBox="0 0 ${vb} ${vb}" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${inner}</svg>`;

export const icon = {
  links: svg(P('M14 4h6v6') + P('M20 4l-9 9') + P('M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5')),
  focus: svg('<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="3.5"/>'),
  settings: svg(P('M4 7h10') + P('M18 7h2') + '<circle cx="16" cy="7" r="2"/>' + P('M4 17h4') + P('M12 17h8') + '<circle cx="10" cy="17" r="2"/>'),
  tasks: svg('<rect x="4" y="4" width="16" height="16" rx="3"/>' + P('M8.5 12.5l2.5 2.5 4.5-5')),
  sound: svg(P('M4 10v4') + P('M8 7v10') + P('M12 4v16') + P('M16 8v8') + P('M20 11v2')),
  calendar: svg('<rect x="4" y="5" width="16" height="15" rx="2"/>' + P('M4 10h16') + P('M9 3v4') + P('M15 3v4')),
  heart: svg(P('M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z')),
  skip: svg(P('M6 6l8 6-8 6z') + P('M18 6v12')),
  prev: svg(P('M15 6l-6 6 6 6')),
  next: svg(P('M9 6l6 6-6 6')),
  more: svg('<circle cx="5" cy="12" r="1.2"/><circle cx="12" cy="12" r="1.2"/><circle cx="19" cy="12" r="1.2"/>'),
  check: svg(P('M5 12.5l4.5 4.5L19 7.5')),
  close: svg(P('M6 6l12 12') + P('M18 6L6 18')),
  plus: svg(P('M12 5v14') + P('M5 12h14')),
  search: svg('<circle cx="11" cy="11" r="6.5"/>' + P('M20 20l-4-4')),
  play: svg(P('M7 5l12 7-12 7z')),
  pause: svg(P('M8 5v14') + P('M16 5v14')),
  reset: svg(P('M4 12a8 8 0 1 0 2.3-5.7') + P('M4 4v4h4')),
  expand: svg(P('M4 9V4h5') + P('M20 9V4h-5') + P('M4 15v5h5') + P('M20 15v5h-5')),
  pin: svg(P('M12 17v4') + P('M8 3h8l-1 6 3 4H6l3-4z')),
  external: svg(P('M14 4h6v6') + P('M20 4l-9 9')),
  edit: svg(P('M4 20h4L19 9l-4-4L4 16z')),
  trash: svg(P('M5 7h14') + P('M10 7V5h4v2') + P('M7 7l1 13h8l1-13')),
  sun: svg('<circle cx="12" cy="12" r="4"/>' + P('M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4')),
  moon: svg(P('M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z')),
  cloud: svg(P('M7 18h10a4 4 0 0 0 .5-8 6 6 0 0 0-11.4 1.6A3.3 3.3 0 0 0 7 18z')),
  partly: svg('<circle cx="8" cy="8" r="3"/>' + P('M8 2v1.5M2 8h1.5M3.8 3.8l1 1M12.2 3.8l-1 1') + P('M9 19h8a3.5 3.5 0 0 0 .4-7 5 5 0 0 0-9.5 1.4A2.8 2.8 0 0 0 9 19z')),
  rain: svg(P('M7 15h10a4 4 0 0 0 .5-8 6 6 0 0 0-11.4 1.6A3.3 3.3 0 0 0 7 15z') + P('M8 18l-1 2M12 18l-1 2M16 18l-1 2')),
  snow: svg(P('M7 15h10a4 4 0 0 0 .5-8 6 6 0 0 0-11.4 1.6A3.3 3.3 0 0 0 7 15z') + '<circle cx="8" cy="19" r=".6"/><circle cx="12" cy="20" r=".6"/><circle cx="16" cy="19" r=".6"/>'),
  storm: svg(P('M7 15h10a4 4 0 0 0 .5-8 6 6 0 0 0-11.4 1.6A3.3 3.3 0 0 0 7 15z') + P('M12 15l-2 4h3l-2 3')),
  fog: svg(P('M4 9h16M6 13h12M4 17h16')),
  copy: svg('<rect x="8" y="8" width="12" height="12" rx="2"/>' + P('M16 8V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3')),
  stash: svg(P('M4 13h4l1.5 2.5h5L16 13h4') + P('M4 13l2-8h12l2 8v6H4z') + P('M12 5v6') + P('M9.5 8.5L12 11l2.5-2.5')),
  block: svg('<circle cx="12" cy="12" r="8"/>' + P('M6.5 6.5l11 11')),
  flag: svg(P('M5 21V4') + P('M5 4h11l-2 4 2 4H5')),
  board: svg('<rect x="3" y="4" width="18" height="16" rx="2"/>' + P('M7 9h10M7 13h7')),
  plug: svg(P('M9 3v5M15 3v5') + P('M6 8h12v3a6 6 0 0 1-12 0z') + P('M12 17v4')),
  bus: svg('<rect x="5" y="3.5" width="14" height="14" rx="3"/>' + P('M5 11h14') + P('M8 20.5v-3M16 20.5v-3') + '<circle cx="8.5" cy="14.3" r=".7"/><circle cx="15.5" cy="14.3" r=".7"/>'),
  quote: svg(P('M10 7.5c-2.6.8-4 2.8-4 5.6V17h4.2v-4.2H8') + P('M18.5 7.5c-2.6.8-4 2.8-4 5.6V17h4.2v-4.2h-2.2')),
  note: svg(P('M6 4h9l4 4v12H6z') + P('M14 4v5h5') + P('M9 13h7M9 16.5h5')),
  clock: svg('<circle cx="12" cy="12" r="8"/>' + P('M12 7.5V12l3 2')),
  spark: svg(P('M12 3.5l1.9 5.1 5.1 1.9-5.1 1.9L12 17.5l-1.9-5.1L5 10.5l5.1-1.9z') + P('M18.5 15.5l.7 1.8 1.8.7-1.8.7-.7 1.8-.7-1.8-1.8-.7 1.8-.7z')),
  laptop: svg('<rect x="5" y="5" width="14" height="10" rx="1.5"/>' + P('M3 19h18')),
};

export function iconEl(name, cls = 'ico') {
  return h('span', { class: cls, html: icon[name] || '' });
}

const toastRoot = () => document.getElementById('toasts');
const MAX_TOASTS = 3;
// One toast per message: repeating a message that is already showing just keeps it up longer.
export function toast(text, { timeout = 3600, kind = '' } = {}) {
  const root = toastRoot();
  const hide = (t) => {
    t.classList.remove('in');
    t.addEventListener('transitionend', () => t.remove(), { once: true });
    setTimeout(() => t.remove(), 500);
  };
  const same = [...root.children].find((t) => t.textContent === text && t.classList.contains('in'));
  if (same) {
    clearTimeout(same._timer);
    same._timer = setTimeout(() => hide(same), timeout);
    return;
  }
  const t = h('div', { class: `toast ${kind}` }, text);
  root.append(t);
  void t.offsetWidth;
  t.classList.add('in');
  t._timer = setTimeout(() => hide(t), timeout);
  const live = [...root.children].filter((x) => x.classList.contains('in'));
  live.slice(0, Math.max(0, live.length - MAX_TOASTS)).forEach((x) => { clearTimeout(x._timer); hide(x); });
}

// Close a popover when clicking outside it or pressing Escape.
export function dismissible(panel, onClose, ignore = []) {
  const handler = (e) => {
    if (panel.hidden) return;
    if (panel.contains(e.target) || ignore.some((el) => el && el.contains(e.target))) return;
    onClose();
  };
  const onKey = (e) => { if (e.key === 'Escape' && !panel.hidden) onClose(); };
  document.addEventListener('pointerdown', handler);
  document.addEventListener('keydown', onKey);
  return () => { document.removeEventListener('pointerdown', handler); document.removeEventListener('keydown', onKey); };
}

// Show/hide with a CSS transition (.open class), keeping `hidden` for a11y once faded out.
export function setOpen(el, open) {
  if (open) {
    el.hidden = false;
    void el.offsetWidth; // apply the closed styles first so the open transition runs
    el.classList.add('open');
  } else {
    el.classList.remove('open');
    const done = () => { if (!el.classList.contains('open')) el.hidden = true; };
    el.addEventListener('transitionend', done, { once: true });
    setTimeout(done, 450);
  }
}

// Toggle by the open state, not `hidden`: a panel that is still fading out should reopen on click.
export const isPanelOpen = (el) => el.classList.contains('open');
export function toggleOpen(el) { setOpen(el, !isPanelOpen(el)); }

// Ask for optional extension permissions when a feature is turned on (must run in a click handler).
// Outside the extension there is nothing to ask for.
export async function ensurePermission(...permissions) {
  if (typeof chrome === 'undefined' || !chrome.permissions) return true;
  if (await chrome.permissions.contains({ permissions })) return true;
  return (await chrome.permissions.request({ permissions }).catch(() => false)) || chrome.permissions.contains({ permissions: permissions.slice(0, 1) });
}

export function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
