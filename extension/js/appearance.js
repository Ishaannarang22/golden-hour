// Appearance: theme (dark, light, system, photo match), font style, labels, low performance, contrast.
import { settings, on } from './store.js';
import { currentPhoto } from './background.js';

export const FONTS = {
  classic: { label: 'Classic', display: "'Playfair Display', Georgia, serif", family: 'Playfair+Display:ital,wght@0,500;0,700;0,800;1,500' },
  neutral: { label: 'Neutral', display: "'Inter', sans-serif", family: 'Inter:wght@500;700;800' },
  modern: { label: 'Modern', display: "'Manrope', sans-serif", family: 'Manrope:wght@500;700;800' },
  future: { label: 'Future', display: "'Space Grotesk', sans-serif", family: 'Space+Grotesk:wght@500;700' },
  retro: { label: 'Retro', display: "'DM Serif Display', serif", family: 'DM+Serif+Display' },
  quirky: { label: 'Quirky', display: "'Fraunces', serif", family: 'Fraunces:opsz,wght@9..144,600;9..144,800' },
  writer: { label: 'Writer', display: "'Courier Prime', monospace", family: 'Courier+Prime:wght@400;700' },
  cute: { label: 'Cute', display: "'Nunito', sans-serif", family: 'Nunito:wght@600;800' },
};

const loaded = new Set(['classic']);
function loadFont(key) {
  if (loaded.has(key) || !FONTS[key]) return;
  loaded.add(key);
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = `https://fonts.googleapis.com/css2?family=${FONTS[key].family}&display=swap`;
  document.head.append(link);
}

let photoTint = null;
// Average color of the current photo, used by the "Photo match" theme.
export function tintFromImage(url) {
  const img = new Image();
  img.crossOrigin = 'anonymous';
  img.onload = () => {
    try {
      const c = document.createElement('canvas');
      c.width = 24; c.height = 16;
      const ctx = c.getContext('2d');
      ctx.drawImage(img, 0, 0, 24, 16);
      const d = ctx.getImageData(0, 0, 24, 16).data;
      let r = 0, g = 0, b = 0;
      for (let i = 0; i < d.length; i += 4) { r += d[i]; g += d[i + 1]; b += d[i + 2]; }
      const n = d.length / 4;
      photoTint = [r / n, g / n, b / n].map((v) => Math.round(v * 0.35));
      apply();
    } catch { photoTint = null; }
  };
  img.src = url;
}

function systemDark() { return matchMedia('(prefers-color-scheme: dark)').matches; }
const reduced = matchMedia('(prefers-reduced-motion: reduce)');

export function apply() {
  const a = settings.appearance;
  const root = document.documentElement.style;
  const body = document.body.classList;
  const light = a.theme === 'light' || (a.theme === 'system' && !systemDark());
  body.toggle('theme-light', light);
  if (a.theme === 'photo' && !photoTint && currentPhoto()) tintFromImage(currentPhoto().preview);
  if (a.theme === 'photo' && photoTint) root.setProperty('--panel', `rgba(${photoTint.join(',')}, 0.82)`);
  else root.removeProperty('--panel');
  loadFont(a.font);
  root.setProperty('--display', FONTS[a.font]?.display || FONTS.classic.display);
  body.toggle('labels-hover', a.labels === 'hover');
  body.toggle('low-perf', a.lowPerformance);
  // Reduce motion and low performance turn motion into plain fades, everywhere on the page, from the start.
  body.toggle('fades', a.lowPerformance || reduced.matches);
  body.remove('contrast-low', 'contrast-high');
  if (a.contrast !== 'off') body.add(`contrast-${a.contrast}`);
}

export function initAppearance() {
  apply();
  on('settings', apply);
  on('photo', (p) => { if (settings.appearance.theme === 'photo') tintFromImage(p.preview); });
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', apply);
  reduced.addEventListener('change', apply);
}
