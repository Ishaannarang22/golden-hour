// "Get a public address with Tailscale": finds this computer's Tailscale address and, on one click, has the bridge
// turn on Funnel, require its token and save the address. Used by onboarding and Settings > Agents.
import { h, iconEl } from './ui.js';
import { getPublicSetup, runPublicSetup } from './bridge.js';

const DOWNLOAD = 'https://tailscale.com/download';

// onSaved(url) runs once the bridge has checked and saved the address. onReady(bool) says whether the one-click
// button is showing, so the caller can fold its own address box away; `extra` sits beside that button.
// `btn` and `link` are the caller's classes.
export function tailscaleHelper({ onSaved, onReady = () => {}, extra = '', btn = 'btn primary', link = 'btn' }) {
  const el = h('div', { class: 'ts', hidden: true });
  const line = (icon, ...text) => h('p', { class: 'ts-line' }, icon ? iconEl(icon) : '', h('span', {}, ...text));
  const out = (href, label) => h('a', { class: link, href, target: '_blank', rel: 'noopener' }, label, iconEl('external'));
  const again = (label = 'Check again') => h('button', { class: link, onclick: () => refresh() }, label);
  const paint = (...kids) => { el.hidden = false; el.replaceChildren(...kids); onReady(!!el.querySelector('.ts-go')); };

  async function refresh() {
    let s;
    try { s = await getPublicSetup(); } catch { el.hidden = true; onReady(false); return; }   // an older bridge, or none: the address box is enough
    const ts = s.tailscale;
    if (s.publicUrl && ts.funnel && s.publicUrl === ts.address) { el.hidden = true; onReady(false); return; }
    if (!ts.found) {
      return paint(line('cloud', h('b', {}, 'Get a public address with Tailscale. '), 'Install it on this computer and sign in, then come back. It is free for personal use.'),
        h('div', { class: 'ts-actions' }, out(DOWNLOAD, 'Get Tailscale'), again()));
    }
    if (!ts.running) return paint(line('cloud', h('b', {}, 'Tailscale is installed. '), 'Open it and sign in, then check again.'), h('div', { class: 'ts-actions' }, again()));
    const go = h('button', { class: `${btn} ts-go`, onclick: () => turnOn(go) }, ts.funnel ? 'Use this address' : 'Turn on public address');
    paint(line('check', h('b', {}, 'Tailscale found: '), h('span', { class: 'ts-addr' }, ts.address.replace(/^https:\/\//, ''))),
      h('p', { class: 'ts-note' }, `${ts.funnel ? '' : 'Turns on Tailscale Funnel for your bridge. '}${s.public ? 'Your agent gets its own key.' : 'Every request then needs your token, which this screen keeps.'}`),
      h('div', { class: 'ts-actions' }, go, extra));
  }

  async function turnOn(go) {
    go.disabled = true;
    go.textContent = 'Turning on…';
    try {
      const url = await runPublicSetup();
      el.hidden = true;
      onReady(false);
      onSaved(url);
    } catch (e) {
      const actions = e.step === 'allow' ? [out(e.url, 'Allow Funnel'), again('Try again')] : [again('Try again')];
      paint(h('p', { class: 'ts-line ts-error', role: 'alert' }, e.message), h('div', { class: 'ts-actions' }, ...actions));
    }
  }

  el.refresh = refresh;
  refresh();
  return el;
}
