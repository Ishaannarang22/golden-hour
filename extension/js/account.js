// Your account in the dashboard: signing in, what the account holds (Settings > Account), and the agents that may use it.
import { cloud, SERVER } from './cloud.js';
import { settings } from './store.js';
import { h, iconEl, toast } from './ui.js';
import { sinceWords } from './routine.js';
import { count } from './usage.js';

// ---------- the account, as last heard ----------
let account = null;
let asking = null;
export const knownAccount = () => (account && account.user.email.toLowerCase() === cloud.account()?.email ? account : null);
export function loadAccount() {
  asking ||= cloud.api('GET', '/v1/account').then((a) => (account = a)).finally(() => { asking = null; });
  return asking;
}

export async function signIn() {
  account = null;
  const { user } = await cloud.signIn();
  count('signed_in');
  if (!user.name && settings.name) cloud.updateAccount({ name: settings.name }).catch(() => {});
}
// A sign-in button that says what is happening, and why it didn't work. Closing the window is not a problem.
export function signInButton({ cls = 'btn primary', text = 'Sign in', onDone = () => {} } = {}) {
  const say = h('p', { class: 'cn-error', role: 'alert' });
  const label = h('span', {}, text);
  const btn = h('button', { class: cls }, label, iconEl('next'));
  btn.addEventListener('click', async () => {
    btn.disabled = true;
    label.textContent = 'Finish in the window that opened';
    say.textContent = '';
    try { await signIn(); onDone(); } catch (e) { if (!e.closed) say.textContent = e.message; }
    btn.disabled = false;
    label.textContent = text;
  });
  return { btn, say };
}
export const FINE_PRINT = () => ['Signing in keeps your tasks, notes, goals, upcoming events and screen settings in your account online, where your agents can reach them. It also counts which features get used, never what you write, and you can turn that off. ',
  h('a', { href: `${SERVER}/privacy`, target: '_blank', rel: 'noopener' }, 'Privacy')];

export const REASONS = [
  ['spark', 'Your agent can reach it', 'ChatGPT, Claude or another agent can fill this screen for you.'],
  ['laptop', 'The same day everywhere', 'Tasks, notes and your goal follow you to every browser you sign in to.'],
  ['heart', 'It stays yours', 'Download everything or delete it whenever you like.'],
];

// ---------- Settings > Account ----------
const row = (title, desc, ...end) => h('div', { class: 'row' }, h('div', {}, h('div', { class: 'row-title' }, title), desc ? h('div', { class: 'row-desc ac-desc' }, desc) : ''), ...end);
const since = (at) => sinceWords(new Date(at).getTime(), { clock24: settings.clock24 });
const plural = (n, one) => `${n} ${one}${n === 1 ? '' : 's'}`;

function syncWords() {
  const n = cloud.unsent();
  if (cloud.full()) return ['warn', `Your account is full. ${plural(n, 'change')} ${n === 1 ? 'waits' : 'wait'} here until you clear some finished tasks or old notes.`];
  if (!cloud.connected()) return ['wait', n ? `Can’t reach your account right now. ${plural(n, 'change')} ${n === 1 ? 'is' : 'are'} safe here and will follow.` : 'Can’t reach your account right now. Everything you do here will follow.'];
  return n ? ['wait', 'Saving…'] : ['ok', 'Everything is saved to your account'];
}

function invite({ card, head }) {
  const { btn, say } = signInButton();
  return [
    ...head('Account', 'Golden Hour works without one. Sign in when you want more from it.'),
    card('Sign in', h('div', { class: 'ac-reasons' }, ...REASONS.map(([icon, title, line]) => h('div', { class: 'ac-reason' }, iconEl(icon), h('div', {}, h('b', {}, title), h('span', { class: 'cn-small' }, line))))),
      cloud.available() ? h('div', { class: 'ac-go' }, btn, h('p', { class: 'cn-small' }, 'With Google or a code by email. What you have here comes along.')) : h('p', { class: 'cn-small' }, 'Sign in from the Golden Hour extension in Chrome.'), say),
    h('p', { class: 'cn-small ac-fine' }, ...FINE_PRINT()),
  ];
}

// A switch that asks the account first and goes back if it didn't take.
function accountSwitch(title, desc, on, change) {
  const input = h('input', { type: 'checkbox', class: 'switch', 'aria-label': title });
  input.checked = on;
  input.addEventListener('change', async () => {
    const want = input.checked;
    try { await cloud.updateAccount(change(want)); await loadAccount(); } catch (e) { input.checked = !want; toast(e.message); }
  });
  return h('label', { class: 'row' }, h('div', {}, h('div', { class: 'row-title' }, title), h('div', { class: 'row-desc ac-desc' }, desc)), input);
}

function you({ card }) {
  const { email, name } = cloud.account();
  const state = h('div', { class: 'ac-state', role: 'status' });
  const paint = () => { const [kind, words] = syncWords(); state.dataset.kind = kind; state.replaceChildren(h('span', { class: 'ac-dot' }), words); };
  paint();
  const out = h('button', { class: 'btn', onclick: async () => {
    out.disabled = true;
    count('signed_out');
    await cloud.signOut();
    toast('Signed out. What you had stays in this browser.', { timeout: 6000 });
  } }, 'Sign out');
  const el = card('Signed in', h('div', { class: 'ac-you' }, h('span', { class: 'rt-badge ac-face', 'aria-hidden': 'true' }, (name || email)[0].toUpperCase()),
    h('div', {}, h('b', {}, name || email), name ? h('div', { class: 'row-desc' }, email) : ''), out), state);
  el.refresh = paint;
  return el;
}

function browsers(a) {
  return a.sessions.map((s) => {
    const out = s.current ? '' : h('button', { class: 'btn', 'aria-label': `Sign out ${s.label}`, onclick: async () => {
      out.disabled = true;
      try { await cloud.api('DELETE', `/v1/sessions/${s.id}`); item.remove(); loadAccount().catch(() => {}); } catch (e) { out.disabled = false; toast(e.message); }
    } }, 'Sign out');
    const item = row(s.label || 'A browser', s.current ? 'This browser' : `Last used ${since(s.lastUsed)}`, out);
    return item;
  });
}

function dataCard({ card }) {
  const save = h('button', { class: 'btn', onclick: async () => {
    save.disabled = true;
    try {
      const file = URL.createObjectURL(new Blob([JSON.stringify(await cloud.api('GET', '/v1/account/export'), null, 2)], { type: 'application/json' }));
      h('a', { href: file, download: 'golden-hour-account.json' }).click();
      setTimeout(() => URL.revokeObjectURL(file), 10_000);
    } catch (e) { toast(e.message); }
    save.disabled = false;
  } }, 'Download');
  const ask = h('button', { class: 'btn danger', onclick: () => { sure.hidden = false; ask.hidden = true; keep.focus(); } }, 'Delete');
  const keep = h('button', { class: 'btn', onclick: () => { sure.hidden = true; ask.hidden = false; ask.focus(); } }, 'Keep it');
  const go = h('button', { class: 'btn danger', onclick: async () => {
    go.disabled = keep.disabled = true;
    try { await cloud.deleteAccount(); toast('Your account is deleted. What was in this browser is still here.', { timeout: 7000 }); } catch (e) { go.disabled = keep.disabled = false; toast(e.message); }
  } }, 'Delete for good');
  const sure = h('div', { class: 'ac-sure', role: 'alert', hidden: true }, h('p', {}, h('b', {}, 'Delete your account? '), 'Your dashboard, agents and signed-in browsers are removed from our server at once, and it can’t be undone. What is in this browser stays.'), h('div', { class: 'ac-acts' }, keep, go));
  return card('Your data', row('Download my data', 'Everything your account holds, as one file', save), row('Delete my account', 'Removes it all from our server', ask), sure);
}

export function accountSection(ui) {
  if (!cloud.account()) return invite(ui);
  const mine = you(ui);
  const rest = h('div', { class: 'ac-rest' });
  const paint = (a) => {
    rest.replaceChildren(
      ui.card('Emails',
        accountSwitch('Morning summary', 'Today’s goal, tasks and events, once a day', a.emails.morning, (v) => ({ emails: { morning: v } })),
        accountSwitch('Weekly recap', 'What you finished and how long you focused', a.emails.weekly, (v) => ({ emails: { weekly: v } }))),
      ui.card('Usage counts', accountSwitch('Count which features I use', 'Only names like “a focus session was started”, with a random number. Never your words, tasks, sites or address.', a.analytics, (v) => ({ analytics: v }))),
      ui.card('Browsers', ...browsers(a)),
      dataCard(ui),
      h('p', { class: 'cn-small ac-fine' }, h('a', { href: `${SERVER}/privacy`, target: '_blank', rel: 'noopener' }, 'Privacy'), h('a', { href: `${SERVER}/terms`, target: '_blank', rel: 'noopener' }, 'Terms'), h('a', { href: `${SERVER}/support`, target: '_blank', rel: 'noopener' }, 'Support')));
  };
  const load = () => loadAccount().then((a) => { if (rest.isConnected) paint(a); }, (e) => {
    if (knownAccount() || !cloud.account()) return;
    rest.replaceChildren(h('div', { class: 'ac-off' }, h('p', { class: 'cn-small' }, e.message), h('button', { class: 'btn', onclick: load }, 'Try again')));
  });
  if (knownAccount()) paint(knownAccount()); else rest.append(h('div', { class: 'ac-wait', 'aria-label': 'Loading' }));
  setTimeout(load, 0);
  return [...ui.head('Account', 'Your things, on every browser you sign in to.'), mine, rest];
}
