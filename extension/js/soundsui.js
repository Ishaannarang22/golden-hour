// Sounds pill (top left) and the soundscape picker panel.
import { settings, saveSettings, on } from './store.js';
import { h, iconEl, setOpen, dismissible, toast } from './ui.js';
import { SCENES, play, stop, setVolume, playing, sceneLabel } from './sounds.js';

export function initSoundsUI(container) {
  const label = h('span', { class: 'sp-label' });
  const toggle = h('button', { class: 'icon-btn sp-toggle', title: 'Play or pause' });
  const vol = h('input', { type: 'range', min: '0', max: '1', step: '0.01', value: settings.sound.volume, class: 'sp-vol', 'aria-label': 'Volume' });
  vol.addEventListener('input', () => setVolume(Number(vol.value)));

  const grid = h('div', { class: 'scene-grid' });
  const url = h('input', { class: 'field', placeholder: 'Paste an audio stream or file URL', value: settings.sound.customUrl || '' });
  const panel = h('div', { class: 'pop sounds-pop', hidden: true },
    h('h3', {}, iconEl('sound'), 'Sounds'),
    grid,
    h('form', {
      class: 'custom-sound',
      onsubmit: (e) => {
        e.preventDefault();
        const u = url.value.trim();
        if (!u) return;
        settings.sound.customUrl = u;
        saveSettings();
        play('custom', u);
      },
    }, url, h('button', { class: 'btn', type: 'submit' }, 'Play')),
  );

  const renderGrid = () => grid.replaceChildren(...SCENES.map((s) =>
    h('button', {
      class: `scene ${playing() === s.id ? 'on' : ''}`, style: { background: s.color },
      onclick: () => (playing() === s.id ? stop() : play(s.id)),
    }, h('span', { class: 'scene-name' }, s.label), playing() === s.id ? h('span', { class: 'scene-eq' }, h('i'), h('i'), h('i')) : '')));

  const opener = h('button', { class: 'tile', title: 'Sounds', onclick: () => setOpen(panel, panel.hidden) }, iconEl('sound'), 'Sounds');
  const pill = h('div', { class: 'sound-pill' }, iconEl('sound'), label, toggle, vol);
  pill.addEventListener('click', (e) => { if (e.target === pill || e.target === label) setOpen(panel, panel.hidden); });
  toggle.addEventListener('click', () => (playing() ? stop() : play(settings.sound.last || 'rain')));

  const render = () => {
    const id = playing();
    opener.hidden = !!id;
    pill.hidden = !id;
    label.textContent = id ? sceneLabel(id) : '';
    toggle.replaceChildren(iconEl(id ? 'pause' : 'play'));
    renderGrid();
  };

  const wrap = h('div', { class: 'anchor', 'data-widget': 'sounds' }, opener, pill, panel);
  container.append(wrap);
  dismissible(panel, () => setOpen(panel, false), [opener, pill]);
  on('sound', (e) => { if (e?.error) toast(e.error); render(); });
  render();
}
