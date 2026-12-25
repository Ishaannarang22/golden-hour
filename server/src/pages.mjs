// The pages this server draws itself: sign-in, consent, account and small notices. The rest of the site is static, in
// public/. Everything that came from outside (an agent's name, an address) is escaped.
import { LEVELS } from './permissions.mjs';
import { escapeHtml as esc } from './util.mjs';

const COMMONS = 'https://thumb.wikimedia.org/wikipedia/commons/thumb';
const PHOTO = { base: `${COMMONS}/9/98/Fallen_Leaf_Lake%2C_United_States_%28Unsplash%29.jpg`, file: 'Fallen_Leaf_Lake%2C_United_States_%28Unsplash%29.jpg', credit: 'Fallen Leaf Lake at dusk, by Levi Bare' };
const at = (w) => `${PHOTO.base}/${w}px-${PHOTO.file}`;

export function shell({ title, body, script = '', wide = false }) {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${esc(title)}</title>
<link rel="icon" href="/icon.png">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Playfair+Display:wght@600;800&amp;family=Inter:wght@400;500;600&amp;display=swap">
<link rel="stylesheet" href="/site.css">
</head>
<body class="over-photo">
<img class="photo" src="${at(1920)}" srcset="${at(960)} 960w, ${at(1920)} 1920w, ${at(3840)} 3840w" sizes="100vw" alt="">
<header class="bar"><a class="brand" href="/">Golden Hour</a></header>
<main class="glass${wide ? ' wide' : ''}">
${body}
</main>
<footer class="bar foot"><span class="credit">${PHOTO.credit}</span><nav aria-label="Site"><a href="/privacy">Privacy</a><a href="/terms">Terms</a><a href="/support">Support</a></nav></footer>
${script ? `<script type="module" src="${script}"></script>` : ''}
</body>
</html>`;
}

export const noticePage = ({ title, text, link }) => shell({ title, body: `<h1>${esc(title)}</h1>\n<p>${esc(text)}</p>${link ? `\n<p><a class="button" href="${esc(link.href)}">${esc(link.label)}</a></p>` : ''}` });

const data = (attrs) => Object.entries(attrs).map(([k, v]) => ` data-${k}="${esc(v)}"`).join('');

// flow: extension, agent or account. It decides what happens after signing in.
export function signInPage({ flow, error = '' }) {
  const why = {
    extension: 'Your dashboard will follow you to every browser you sign in to.',
    agent: 'Then you choose how much your agent may do.',
    account: 'See your agents, browsers and emails, or take your data with you.',
  }[flow];
  return shell({
    title: 'Sign in to Golden Hour', script: '/connect.js',
    body: `<div id="connect"${data({ step: 'sign-in', flow })}>
<h1>Sign in to Golden Hour</h1>
<p>${why}</p>
<p class="error" role="alert"${error ? '' : ' hidden'}>${esc(error)}</p>
<form id="email-form">
<label for="email">Email</label>
<input id="email" name="email" type="email" autocomplete="email" required maxlength="320" placeholder="sam@example.com" autofocus>
<button class="button" type="submit">Email me a code</button>
</form>
<form id="code-form" hidden>
<label for="code">The six-digit code we sent to <strong id="sent-to"></strong></label>
<input id="code" name="code" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9 ]{6,8}" maxlength="8" required>
<button class="button" type="submit">Sign in</button>
<p class="quiet"><button class="link" type="button" id="again">Send a new code</button> <button class="link" type="button" id="other">Use another address</button></p>
</form>
<div id="google-part"><p class="or">or</p><button class="button plain" type="button" id="google">Continue with Google</button></div>
<p class="quiet">By signing in you agree to the <a href="/terms">terms</a> and the <a href="/privacy">privacy policy</a>.</p>
<noscript><p class="error">Signing in needs JavaScript. Turn it on for this page and reload.</p></noscript>
</div>`,
  });
}

export const extensionPage = ({ email }) => shell({
  title: 'Connect this browser', script: '/connect.js',
  body: `<div id="connect"${data({ step: 'extension', flow: 'extension' })}>
<h1>Connect this browser</h1>
<p>Golden Hour in this browser will sync with the account of <strong>${esc(email)}</strong>.</p>
<p class="error" role="alert" hidden></p>
<p class="actions"><button class="button" type="button" id="go">Connect</button><button class="button plain" type="button" id="switch">Use another account</button></p>
</div>`,
});

// Signed in, with an agent's request waiting: the script resumes it, and Neon answers with where to go next.
export const resumePage = () => shell({
  title: 'Connecting your agent', script: '/connect.js',
  body: `<div id="connect"${data({ step: 'resume', flow: 'agent' })}>
<h1>Connecting your agent</h1>
<p>One moment.</p>
<p class="error" role="alert" hidden></p>
</div>`,
});

export function consentPage({ email, name, site, returnsTo, local }) {
  const choices = Object.entries(LEVELS).map(([id, l]) => `<label class="choice"><input type="radio" name="level" value="${id}"${id === 'show' ? ' checked' : ''}><span><strong>${esc(l.label)}</strong><span>${esc(l.about)}</span></span></label>`).join('\n');
  return shell({
    title: `Connect ${name}?`, script: '/connect.js',
    body: `<div id="connect"${data({ step: 'consent', flow: 'agent' })}>
<h1>Connect ${esc(name)}?</h1>
<p>It is asking to use the Golden Hour of <strong>${esc(email)}</strong>. How much may it do?</p>
<form id="consent-form">
<fieldset class="choices"><legend class="sr">What this agent may do</legend>
${choices}
</fieldset>
<p class="quiet">${site ? `It says it is from <strong>${esc(site)}</strong>. ` : ''}Access goes to <strong>${esc(returnsTo)}</strong>. Names are chosen by the agent, so go on only if you just started this yourself.</p>
${local ? '<p class="note">This agent runs on your own computer, and nothing here can prove which program it is.</p>' : ''}
<p class="error" role="alert" hidden></p>
<p class="actions"><button class="button" type="submit">Connect</button><button class="button plain" type="button" id="deny">Cancel</button></p>
</form>
<p class="quiet">You can change this or disconnect it at any time in your account.</p>
</div>`,
  });
}

export const accountPage = () => shell({
  title: 'Your account', script: '/account.js', wide: true,
  body: `<div id="account" aria-busy="true">
<h1>Your account</h1>
<p id="who">One moment.</p>
<p class="error" role="alert" hidden></p>
<div id="parts" hidden>
<section aria-labelledby="h-agents">
<h2 id="h-agents">Agents</h2>
<p>Agents you connect can see or change your screen, as far as you let them.</p>
<ul class="rows" id="agents"></ul>
<details id="add-mcp"><summary>Connect ChatGPT, Claude or another app</summary>
<p>Add Golden Hour as a connector in its settings with this address, then sign in when it asks.</p>
<p class="copy"><code id="mcp-url"></code><button class="button small" type="button" data-copy="mcp-url">Copy</button></p>
<p>Then send it the starting message, which explains the job. <button class="link" type="button" id="copy-prompt">Copy the starting message</button></p>
</details>
<details id="add-key"><summary>Make a key for an agent that runs commands</summary>
<form id="key-form">
<label for="key-name">Name</label>
<input id="key-name" required maxlength="40" placeholder="My agent" autocomplete="off">
<label for="key-level">What it may do</label>
<select id="key-level">${Object.entries(LEVELS).map(([id, l]) => `<option value="${id}"${id === 'show' ? ' selected' : ''}>${esc(l.label)}</option>`).join('')}</select>
<button class="button small" type="submit">Make a key</button>
</form>
<div id="new-key" hidden><p>Copy this now. It is shown only once.</p>
<p class="copy"><code id="key-value"></code><button class="button small" type="button" data-copy="key-value">Copy</button></p>
<p id="key-prompt" hidden>Or give your agent the starting message, which has the key in it. <button class="link" type="button" id="copy-key-prompt">Copy the starting message</button></p></div>
</details>
</section>
<section aria-labelledby="h-browsers">
<h2 id="h-browsers">Browsers</h2>
<ul class="rows" id="sessions"></ul>
</section>
<section aria-labelledby="h-emails">
<h2 id="h-emails">Emails</h2>
<label class="switch"><input type="checkbox" id="morning"><span><strong>Morning summary</strong><span>Your goal, top three, calendar and tasks for the day.</span></span></label>
<label class="switch"><input type="checkbox" id="weekly"><span><strong>Weekly recap</strong><span>On Mondays: how long you focused and what you finished.</span></span></label>
</section>
<section aria-labelledby="h-data">
<h2 id="h-data">Your data</h2>
<label class="switch"><input type="checkbox" id="analytics"><span><strong>Share anonymous usage</strong><span>Which features get used, never what you write. <a href="/privacy">What that means</a></span></span></label>
<p class="actions"><button class="button plain small" type="button" id="export">Download my data</button><button class="button plain small" type="button" id="sign-out">Sign out here</button><button class="button danger small" type="button" id="delete">Delete my account</button></p>
</section>
</div>
<dialog id="confirm" aria-labelledby="confirm-title"><form method="dialog">
<h2 id="confirm-title">Delete your account?</h2>
<p>This removes your dashboard, agents, browsers and email address from Golden Hour for good. It cannot be undone. What is saved in your own browser stays there.</p>
<p class="actions"><button class="button danger" value="delete">Delete everything</button><button class="button plain" value="cancel">Keep my account</button></p>
</form></dialog>
</div>`,
});

export const unsubscribePage = ({ what, token, kind }) => shell({
  title: `Turn off the ${what}?`,
  body: `<h1>Turn off the ${esc(what)}?</h1>
<p>You will not get it again unless you turn it back on in your account.</p>
<form method="post" action="/unsubscribe?${esc(new URLSearchParams({ t: token, k: kind }))}"><p class="actions"><button class="button" type="submit">Turn it off</button></p></form>`,
});
