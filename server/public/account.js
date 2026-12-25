// The account page. It asks the same /v1 routes the extension uses, with the site's own sign-in.
const $ = (id) => document.getElementById(id);
const problem = document.querySelector('#account .error');
const say = (message) => { problem.textContent = message; problem.hidden = !message; if (message) problem.scrollIntoView({ block: 'center' }); };
const LEVELS = [...$('key-level').options].map((o) => [o.value, o.textContent]);

async function api(method, path, body) {
  const r = await fetch(path, { method, ...(body ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}) })
    .catch(() => { throw new Error('Golden Hour is not answering. Check your connection and try again.'); });
  if (r.status === 401) { location.assign('/connect'); return new Promise(() => {}); }
  const out = r.status === 204 ? null : await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(out?.error || 'Something went wrong. Try again.');
  return out;
}
const act = async (work) => { say(''); try { await work(); } catch (e) { say(e.message); await load().catch(() => {}); } };

const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
const when = (iso) => (iso ? new Date(iso).toLocaleDateString(undefined, { month: 'long', day: 'numeric', year: 'numeric' }) : '');

function agentRow(a) {
  const level = el('select', { ariaLabel: `What ${a.name} may do` }, ...LEVELS.map(([value, label]) => el('option', { value, textContent: label, selected: value === a.level })));
  level.addEventListener('change', () => act(() => api('PATCH', `/v1/agents/${a.id}`, { level: level.value })));
  const off = el('button', { type: 'button', className: 'button plain small', textContent: 'Disconnect', ariaLabel: `Disconnect ${a.name}` });
  off.addEventListener('click', () => act(async () => { await api('DELETE', `/v1/agents/${a.id}`); await load(); }));
  return el('li', {}, el('span', {}, el('strong', { textContent: a.name }), el('span', { textContent: a.lastUsed ? `Last used ${when(a.lastUsed)}` : 'Not used yet' })), level, off);
}
function sessionRow(s) {
  const off = el('button', { type: 'button', className: 'button plain small', textContent: 'Sign out' });
  off.addEventListener('click', () => act(async () => { await api('DELETE', `/v1/sessions/${s.id}`); await load(); }));
  return el('li', {}, el('span', {}, el('strong', { textContent: s.label || 'A browser' }), el('span', { textContent: `Last used ${when(s.lastUsed)}` })), off);
}
const fill = (id, rows, empty) => $(id).replaceChildren(...(rows.length ? rows : [el('li', { className: 'empty', textContent: empty })]));

let prompt = '';      // the starting message for an agent connected as an app
let keyPrompt = '';   // the same for one with a new key, with that key in it

async function load() {
  const a = await api('GET', '/v1/account');
  $('who').textContent = `Signed in as ${a.user.email}`;
  fill('agents', a.agents.map(agentRow), 'No agents yet. Connect one below.');
  fill('sessions', a.sessions.map(sessionRow), 'No browsers yet. Sign in from the Golden Hour extension.');
  $('morning').checked = a.emails.morning;
  $('weekly').checked = a.emails.weekly;
  $('analytics').checked = a.analytics;
  $('mcp-url').textContent = a.mcpUrl;
  prompt = a.prompt;
  $('parts').hidden = false;
  $('account').removeAttribute('aria-busy');
}

for (const id of ['morning', 'weekly']) $(id).addEventListener('change', (e) => act(() => api('PATCH', '/v1/account', { emails: { [id]: e.target.checked } })));
$('analytics').addEventListener('change', (e) => act(() => api('PATCH', '/v1/account', { analytics: e.target.checked })));
$('key-form').addEventListener('submit', (e) => {
  e.preventDefault();
  act(async () => {
    const made = await api('POST', '/v1/agents', { name: $('key-name').value, level: $('key-level').value });
    $('key-value').textContent = made.key;
    keyPrompt = made.prompt || '';
    $('key-prompt').hidden = !keyPrompt;
    $('new-key').hidden = false;
    $('key-form').reset();
    await load();
  });
});
async function copy(button, words) {
  const was = button.textContent;
  if (was === 'Copied') return;
  await navigator.clipboard.writeText(words);
  button.textContent = 'Copied';
  setTimeout(() => { button.textContent = was; }, 1600);
}
document.addEventListener('click', (e) => { const from = e.target.dataset?.copy; if (from) copy(e.target, $(from).textContent); });
$('copy-prompt').addEventListener('click', (e) => copy(e.target, prompt));
$('copy-key-prompt').addEventListener('click', (e) => copy(e.target, keyPrompt));
$('export').addEventListener('click', () => act(async () => {
  const blob = new Blob([JSON.stringify(await api('GET', '/v1/account/export'), null, 2)], { type: 'application/json' });
  const link = el('a', { href: URL.createObjectURL(blob), download: 'golden-hour.json' });
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
}));
$('sign-out').addEventListener('click', () => act(async () => { await api('POST', '/connect/sign-out', {}); location.assign('/'); }));
$('delete').addEventListener('click', () => { $('confirm').returnValue = ''; $('confirm').showModal(); });
$('confirm').addEventListener('close', () => {
  if ($('confirm').returnValue === 'delete') act(async () => { await api('DELETE', '/v1/account', { confirm: 'delete' }); location.assign('/'); });
});
act(load);
