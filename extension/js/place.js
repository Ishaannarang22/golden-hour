// Where free panels go. An agent can't see the screen and windows come in every size, so a panel is asked for by how far
// along the free room it sits (x and y, 0 to 1), then moved to the nearest spot that covers nothing it shouldn't.
// Pure: rectangles in, rectangles out.

export const MARGIN = 26;   // in line with the corners of the page
const GAP = 14;
const MIN_W = 200;
const MIN_H = 80;
const clamp = (v, lo, hi) => Math.min(Math.max(v, lo), Math.max(lo, hi));
const px = (v, whole) => (v <= 1 ? v * whole : v);

// The size a box asks for in this window. Without h it is `natural`, the height of its content (0 when not known yet).
export function sizeOf(box = {}, win, natural = 0) {
  const w = clamp(px(box.w ?? 360, win.width), MIN_W, win.width - 2 * MARGIN);
  const most = win.height - 2 * MARGIN;
  return { w: Math.round(w), h: Math.round(box.h == null ? Math.min(natural || MIN_H, most) : clamp(px(box.h, win.height), MIN_H, most)) };
}
export function spotOf(box = {}, { w, h }, win) {
  return { left: Math.round(MARGIN + (box.x ?? 0) * Math.max(0, win.width - 2 * MARGIN - w)), top: Math.round(MARGIN + (box.y ?? 0.5) * Math.max(0, win.height - 2 * MARGIN - h)) };
}
// The box for a rectangle the person left on screen, so it keeps its side when the window changes size.
export function boxOf({ left, top, w, h }, win) {
  const share = (at, room) => (room > 0 ? +clamp((at - MARGIN) / room, 0, 1).toFixed(4) : 0.5);
  return { x: share(left, win.width - 2 * MARGIN - w), y: share(top, win.height - 2 * MARGIN - h) };
}

const overlap = (a, b) => Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left)) * Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
export const covers = (a, list) => list.some((b) => overlap(a, b) > 1);

// panels: [{ id, left, top, w, h, mine, over }] in the order they should win. `mine`: the person put it there, so it only
// makes way for the middle of the screen; `over`: they put it over the middle on purpose, so it stays.
// middle: what may never be covered (the clock, the greeting, what is under it). others: what is better left clear.
// Gives back { id, left, top } for each, or { id, fold: true } when this window has no room for it.
export function arrange(panels, { width, height, middle = [], others = [] }) {
  const placed = [];
  return panels.map((p) => {
    const at = (left, top) => ({ left, top, right: left + p.w, bottom: top + p.h });
    const inX = (v) => clamp(v, MARGIN, width - MARGIN - p.w);
    const inY = (v) => clamp(v, MARGIN, height - MARGIN - p.h);
    const want = at(inX(p.left), inY(p.top));
    const avoid = p.over ? [] : middle;
    const soft = p.mine ? [] : [...others, ...placed];
    let best = null;
    const consider = (x, y) => {
      const r = at(inX(x), inY(y));
      if (covers(r, avoid)) return;
      const cost = Math.hypot(r.left - want.left, r.top - want.top) + soft.reduce((n, o) => n + (overlap(r, o) > 1 ? 400 + overlap(r, o) / 40 : 0), 0);
      if (!best || cost < best.cost) best = { ...r, cost };
    };
    consider(want.left, want.top);
    if (!best || best.cost > 0) {
      const all = [...avoid, ...soft];
      const xs = new Set([want.left, MARGIN, width, ...all.flatMap((o) => [o.left - GAP - p.w, o.right + GAP])]);
      const ys = new Set([want.top, MARGIN, height, ...all.flatMap((o) => [o.top - GAP - p.h, o.bottom + GAP])]);
      for (const x of xs) for (const y of ys) consider(x, y);
    }
    if (!best) return { id: p.id, fold: true };
    placed.push(best);
    return { id: p.id, left: Math.round(best.left), top: Math.round(best.top) };
  });
}
