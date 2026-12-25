// Signing in and connecting. The page says which step it is on; the query it was opened with is passed on untouched.
const root = document.getElementById('connect');
const $ = (id) => document.getElementById(id);
const query = location.search.slice(1);
const { step, flow } = root.dataset;

const problem = root.querySelector('.error');
function say(message) { problem.textContent = message; problem.hidden = !message; }

async function post(path, body) {
  const r = await fetch(`/connect/${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
    .catch(() => { throw new Error('Golden Hour is not answering. Check your connection and try again.'); });
  const out = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(out.error || 'Something went wrong. Try again.');
  return out;
}
// Runs one step at a time, with its button resting meanwhile.
async function run(button, work) {
  if (button?.disabled) return;
  say('');
  if (button) button.disabled = true;
  try { await work(); } catch (e) { say(e.message); } finally { if (button) button.disabled = false; }
}
const go = async (path, body) => location.assign((await post(path, body)).url);

const connectBrowser = () => go('extension', { query });
const next = () => (flow === 'extension' ? connectBrowser() : flow === 'agent' ? go('resume', { query }) : location.assign('/account'));

if (step === 'sign-in') {
  let email = '';
  const show = (code) => {
    $('email-form').hidden = code;
    $('google-part').hidden = code;
    $('code-form').hidden = !code;
    $('sent-to').textContent = email;
    $(code ? 'code' : 'email').focus();
  };
  $('email-form').addEventListener('submit', (e) => {
    e.preventDefault();
    run(e.submitter, async () => { email = $('email').value.trim(); await post('code', { email }); show(true); });
  });
  $('code-form').addEventListener('submit', (e) => {
    e.preventDefault();
    run(e.submitter, async () => { await post('verify', { email, code: $('code').value }); await next(); });
  });
  $('again').addEventListener('click', (e) => run(e.target, async () => { await post('code', { email }); $('code').value = ''; $('code').focus(); }));
  $('other').addEventListener('click', () => { say(''); show(false); });
  $('google').addEventListener('click', (e) => run(e.target, () => go('google', { query })));
}
if (step === 'extension') {
  $('go').addEventListener('click', (e) => run(e.target, connectBrowser));
  $('switch').addEventListener('click', (e) => run(e.target, async () => { await post('sign-out', {}); location.reload(); }));
}
if (step === 'resume') run(null, next);
if (step === 'consent') {
  $('consent-form').addEventListener('submit', (e) => {
    e.preventDefault();
    run(e.submitter, () => go('consent', { query, accept: true, level: new FormData(e.target).get('level') }));
  });
  $('deny').addEventListener('click', (e) => run(e.target, () => go('consent', { query, accept: false })));
}
