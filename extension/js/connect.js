// Connecting an agent to the account, for Settings > Agents and first-run setup: pick who it is, follow a few steps
// (an address to paste, or a key made on the spot), and see it connect. The steps follow ChatGPT's and Claude's help
// pages of December 2026 and name the places loosely, so a renamed menu doesn't leave anyone stuck.
import { cloud } from './cloud.js';
import { settings } from './store.js';
import { h, iconEl, toast } from './ui.js';
import { knownAccount, loadAccount } from './account.js';
import { sinceWords } from './routine.js';
import { count } from './usage.js';

// The same words as the server's consent page (server/src/permissions.mjs).
export const LEVELS = [
  ['read', 'Look only', 'See your tasks, goal, notes, calendar and cards. Change nothing.'],
  ['show', 'Show things', 'Also put cards, views and messages on your screen, and keep your routine.'],
  ['full', 'Full help', 'Also change your tasks, goals, notes, layout and designs, and start focus and sounds.'],
];

export const AGENTS = [
  { id: 'chatgpt', icon: 'spark', name: 'ChatGPT', line: 'On the web or in its app', is: /chatgpt|openai/i, open: ['Open ChatGPT', 'https://chatgpt.com/plugins'],
    find: 'In ChatGPT, open Plugins, press the plus and choose to add a custom MCP server.', finish: 'Choose OAuth if it asks how to sign in, create it and install it. A Golden Hour page asks how much it may do.',
    note: 'Can’t find it? It may be called Apps or Connectors, and some plans don’t have it yet. On a work plan, an admin may need to allow it.' },
  { id: 'claude', icon: 'sun', name: 'Claude', line: 'On the web or in its app', is: /claude/i, open: ['Open Claude', 'https://claude.ai/customize/connectors'],
    find: 'In Claude, open Customize, then Connectors, and add a custom connector.', finish: 'Connect it and sign in. A Golden Hour page asks how much it may do.',
    note: 'Can’t find it? Look for Connectors in Claude’s settings. On a team plan, an owner adds it first.' },
  { id: 'app', icon: 'plug', name: 'Another app', line: 'Anything that takes an MCP address', is: /$^/,
    find: 'In your app’s settings, find where it adds an MCP server or a connector.', finish: 'Sign in when it opens Golden Hour, and choose how much it may do.', note: 'If it asks how to sign in, choose OAuth.' },
  { id: 'key', icon: 'cloud', name: 'One that runs commands', line: 'A Dot, a coding agent or a script' },
];

// The words that hand the screen over, for the last step of setup. The one for a key holds that key, so it is only
// ever kept here, while this tab is open.
let keyPrompt = '';
export const startingMessage = async (how) => (how === 'key' ? keyPrompt : (await loadAccount()).prompt);

export function copyButton(cls, label, text, said) {
  const paint = (icon, words, done = false) => { btn.replaceChildren(iconEl(icon), words); btn.classList.toggle('done', done); };
  const btn = h('button', { class: cls, onclick: async () => {
    try { await navigator.clipboard.writeText(await text()); } catch (e) { return toast(e.status == null ? 'Couldn’t copy. Try once more.' : e.message); }
    paint('check', 'Copied', true);
    if (said) toast(said);
    setTimeout(() => paint('copy', label), 2400);
  } });
  paint('copy', label);
  return btn;
}

function levelChoices(level, pick) {
  const btns = LEVELS.map(([id, name, about]) => h('button', { class: 'cn-level', role: 'radio', onclick: () => { paint(id); pick(id); } }, h('b', {}, name), h('small', {}, about)));
  const paint = (now) => btns.forEach((b, i) => { const on = LEVELS[i][0] === now; b.classList.toggle('on', on); b.setAttribute('aria-checked', String(on)); });
  paint(level);
  return h('div', { class: 'cn-levels', role: 'radiogroup', 'aria-label': 'How much it may do' }, ...btns);
}

// pick: who is chosen first. onConnected(agent) runs once an agent is there or has
// its key; el.agent() is that agent.
// btn, strong: the caller's button classes. panel: classes for the two halves.
export function connectAgent({ pick = '', btn = 'btn', strong = 'btn primary', panel = '', onPick = () => {}, onConnected = () => {} } = {}) {
  let who = AGENTS.find((a) => a.id === pick) || null;
  let known = null;       // ids of the agents that were there before
  let made = null;        // the agent just given a key
  let connected = null;
  let timer = 0;

  const list = h('div', { class: 'cn-who', role: 'radiogroup', 'aria-label': 'Your agent' });
  const how = h('div', { class: `cn-how ${panel}` });
  const el = h('div', { class: 'cn' }, h('div', { class: `cn-left ${panel}` }, list), how);

  const forms = AGENTS.map((a) => {
    const b = h('button', { class: 'cn-agent', role: 'radio', 'data-agent': a.id, onclick: () => { if (who !== a) { who = a; connected = made = null; onPick(a.id); paint(); } } },
      h('span', { class: 'cn-ico' }, iconEl(a.icon)), h('span', {}, h('b', {}, a.name), h('small', {}, a.line)));
    return b;
  });
  list.append(...forms);

  const waiting = (words) => h('div', { class: 'cn-wait', role: 'status' }, h('span', { class: 'cn-beacon' }), words);
  const step = (...kids) => h('li', {}, h('div', {}, ...kids));

  function appSteps(a) {
    const address = h('code', {}, knownAccount()?.mcpUrl || '…');
    loadAccount().then((x) => { address.textContent = x.mcpUrl; }, () => {});
    return [
      h('ol', { class: 'cn-steps' },
        step(a.find, a.open ? h('a', { class: `${btn} cn-open`, href: a.open[1], target: '_blank', rel: 'noopener' }, a.open[0], iconEl('external')) : ''),
        step('Name it Golden Hour and paste this address.', h('div', { class: 'cn-copy' }, address, copyButton(btn, 'Copy', async () => (await loadAccount()).mcpUrl))),
        step(a.finish)),
      waiting(`Waiting for ${a.id === 'app' ? 'your app' : a.name} to connect`),
      h('p', { class: 'cn-small' }, a.note),
    ];
  }

  function keySteps() {
    let level = 'show';
    const name = h('input', { class: 'field cn-name', maxlength: 40, 'aria-label': 'What you call it', placeholder: 'My agent', 'data-own-enter': '', spellcheck: 'false' });
    const say = h('p', { class: 'cn-error', role: 'alert' });
    const go = h('button', { class: strong, onclick: make }, 'Make its key');
    async function make() {
      go.disabled = true;
      say.textContent = '';
      try {
        made = await cloud.api('POST', '/v1/agents', { name: name.value.trim() || 'My agent', level });
        keyPrompt = made.prompt || '';
        paint();
        onConnected(made);
      } catch (e) { say.textContent = e.message; go.disabled = false; }
    }
    name.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); make(); } });
    return [h('label', { class: 'cn-field' }, h('span', {}, 'What do you call it?'), name), h('div', { class: 'cn-field' }, h('span', {}, 'How much may it do?'), levelChoices(level, (v) => { level = v; })), h('div', { class: 'cn-go' }, go), say];
  }
  function keyMade() {
    const { key, prompt, name } = made;
    return [
      h('b', { class: 'cn-title' }, `${name} has its key`),
      h('p', { class: 'cn-small' }, prompt ? 'This message has the key and everything it needs to know. It is shown only now, so send it before you go on.' : 'It is shown only now. Give it to your agent before you go on.'),
      h('div', { class: 'cn-copy' }, h('code', {}, `${key.slice(0, 7)}••••••••••••`), copyButton(btn, 'Copy key', async () => key)),
      prompt ? copyButton(strong, 'Copy the message', async () => { count('agent_prompt_copied'); return prompt; }, 'Copied. It holds the key, so send it only to your agent.') : '',
      waiting(`Waiting to hear from ${name}`),
    ];
  }
  function done() {
    return [
      h('div', { class: 'cn-done', role: 'status' }, h('span', { class: 'cn-mark' }, iconEl('check')), h('b', {}, `${connected.name} is connected`)),
      h('div', { class: 'cn-field' }, h('span', {}, 'How much may it do?'), levelChoices(connected.level, (level) => setLevel(connected, level))),
      h('p', { class: 'cn-small' }, 'You can change this or disconnect it any time in Settings.'),
    ];
  }

  function paint() {
    forms.forEach((b) => { const on = b.dataset.agent === who?.id; b.classList.toggle('on', on); b.setAttribute('aria-checked', String(on)); });
    how.hidden = !who;
    el.classList.toggle('open', !!who);
    if (!who) return;
    // One that is already connected needs no steps.
    if (!connected && who.is) { const there = knownAccount()?.agents.find((a) => who.is.test(a.name)); if (there) { connected = there; onConnected(there); } }
    how.replaceChildren(h('div', { class: 'cn-body' }, ...(connected ? done() : who.id !== 'key' ? appSteps(who) : made ? keyMade() : keySteps())));
    if (who.id === 'key' && !made && !connected) how.querySelector('.cn-name').focus({ preventScroll: true });
  }

  async function look() {
    clearTimeout(timer);
    if (!el.isConnected) return;
    if (document.visibilityState === 'visible' && !connected && cloud.account()) {
      try {
        const { agents } = await loadAccount();
        const fresh = made ? agents.find((a) => a.id === made.id && a.lastUsed) : known && agents.find((a) => !known.has(a.id) && a.kind !== 'key');
        known ||= new Set(agents.map((a) => a.id));
        if (fresh && who) { connected = fresh; paint(); onConnected(fresh); }
      } catch { /* offline: look again in a moment */ }
    }
    timer = setTimeout(look, 3000);
  }
  // Coming back from the agent's own page is the moment to look.
  const seen = () => { if (!el.isConnected) return document.removeEventListener('visibilitychange', seen); if (document.visibilityState === 'visible') look(); };
  document.addEventListener('visibilitychange', seen);
  el.agent = () => connected || made;
  paint();
  setTimeout(() => look().then(() => { if (who && !connected && !made) paint(); }), 0);
  return el;
}

async function setLevel(agent, level) {
  try { await cloud.api('PATCH', `/v1/agents/${agent.id}`, { level }); agent.level = level; toast(`${agent.name}: ${LEVELS.find(([id]) => id === level)[1].toLowerCase()}`); return true; } catch (e) { toast(e.message); return false; }
}

// ---------- Settings > Agents ----------
let adding = false;       // the steps stay open while Settings redraws
export function agentsCard({ card }) {
  const list = h('div', { class: 'cn-list' });
  const box = h('div', { class: 'cn-box' });
  const add = h('button', { class: 'btn', onclick: () => { adding = !adding; paintBox(); } });
  const message = h('div', { class: 'row', hidden: true }, h('div', {}, h('div', { class: 'row-title' }, 'Hand it your screen'), h('div', { class: 'row-desc ac-desc' }, 'Paste this message into a new chat with your agent. It reads your day, writes its routine and starts checking in.')),
    copyButton('btn primary', 'Copy message', async () => { const text = await startingMessage('app'); count('agent_prompt_copied'); return text; }, 'Copied. Paste it into a new chat with your agent.'));
  function paintBox() {
    add.replaceChildren(iconEl(adding ? 'close' : 'plus'), adding ? 'Close' : 'Connect an agent');
    box.replaceChildren(adding ? connectAgent({ onConnected: load }) : '');
  }
  function agentRow(a) {
    const level = h('select', { class: 'field select', 'aria-label': `What ${a.name} may do` }, ...LEVELS.map(([id, name]) => h('option', { value: id }, name)));
    level.value = a.level;
    level.addEventListener('change', async () => { if (!(await setLevel(a, level.value))) level.value = a.level; });
    const off = h('button', { class: 'btn', 'aria-label': `Disconnect ${a.name}`, onclick: async () => {
      if (!off.classList.contains('danger')) { off.classList.add('danger'); off.textContent = 'Disconnect?'; setTimeout(() => { off.classList.remove('danger'); off.textContent = 'Disconnect'; }, 4000); return; }
      off.disabled = true;
      try { await cloud.api('DELETE', `/v1/agents/${a.id}`); toast(`${a.name} is disconnected`); load(); } catch (e) { off.disabled = false; toast(e.message); }
    } }, 'Disconnect');
    return h('div', { class: 'row cn-row', 'data-agent': a.id }, h('span', { class: 'rt-badge', 'aria-hidden': 'true' }, a.name[0].toUpperCase()),
      h('div', { class: 'cn-name-of' }, h('div', { class: 'row-title' }, a.name), h('div', { class: 'row-desc ac-desc' }, a.lastUsed ? `Last here ${sinceWords(new Date(a.lastUsed).getTime(), { clock24: settings.clock24 })}` : 'Not used yet')), level, off);
  }
  const paint = (a) => {
    list.replaceChildren(...(a.agents.length ? a.agents.map(agentRow) : [h('p', { class: 'cn-small' }, 'None yet. ChatGPT, Claude and other agents can fill this screen for you.')]));
    message.hidden = !a.agents.some((x) => x.kind !== 'key' && x.level !== 'read');
  };
  function load() { loadAccount().then((a) => { if (list.isConnected) paint(a); }, (e) => { if (!knownAccount() && list.isConnected) list.replaceChildren(h('p', { class: 'cn-small' }, e.message)); }); }
  if (knownAccount()) paint(knownAccount());
  paintBox();
  setTimeout(load, 0);
  return card('Your agents', list, message, h('div', { class: 'cn-foot' }, add), box);
}
