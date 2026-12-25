// Emails through Resend: a welcome, and a morning summary and weekly recap that stay off until someone turns them on.
// The three writers are pure. Task titles and cards can come from an agent, so everything is escaped in the HTML.
import { escapeHtml as esc, log } from './util.mjs';

export function createMailer({ config, fetch }) {
  const on = !!(config.resendKey && config.emailFrom);
  return {
    on,
    // True when Resend took it. `key` keeps a retry from sending twice.
    async send({ to, subject, html, text, headers }, key) {
      if (!on) return false;
      try {
        const r = await fetch('https://api.resend.com/emails', {
          method: 'POST',
          headers: { Authorization: `Bearer ${config.resendKey}`, 'Content-Type': 'application/json', ...(key ? { 'Idempotency-Key': key } : {}) },
          body: JSON.stringify({ from: config.emailFrom, to: [to], subject, html, text, ...(headers ? { headers } : {}) }),
          signal: AbortSignal.timeout(8000),
        });
        if (!r.ok) log('email', `Resend answered ${r.status}`);
        return r.ok;
      } catch (e) {
        log('email', e);
        return false;
      }
    },
  };
}

// ---------------------------------------------------------------- the look
const SERIF = "'Playfair Display', Georgia, 'Times New Roman', serif";
const SANS = "Inter, -apple-system, BlinkMacSystemFont, 'Segoe UI', Helvetica, Arial, sans-serif";
const INK = '#26302b';
const SOFT = '#66706a';
const LINE = '#dfe5e0';

const p = (html, extra = '') => `<p style="margin:0 0 16px;font:400 16px/1.6 ${SANS};color:${INK};${extra}">${html}</p>`;
const label = (s) => `<p style="margin:28px 0 8px;font:600 12px/1.4 ${SANS};color:${SOFT}">${esc(s)}</p>`;
const button = (href, s) => `<a href="${esc(href)}" style="display:inline-block;margin:8px 0 4px;padding:12px 22px;border-radius:999px;background:#3f6450;color:#ffffff;font:600 15px/1.2 ${SANS};text-decoration:none">${esc(s)}</a>`;
const row = (main, sub = '', done = false) => `<tr><td style="padding:10px 0;border-top:1px solid ${LINE};font:400 16px/1.5 ${SANS};color:${done ? SOFT : INK};${done ? 'text-decoration:line-through;' : ''}">${esc(main)}${sub ? `<br><span style="font-size:14px;color:${SOFT}">${esc(sub)}</span>` : ''}</td></tr>`;
const rows = (list) => `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse">${list.join('')}</table>`;

function page({ title, preview, body, foot }) {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="color-scheme" content="light"><title>${esc(title)}</title></head>
<body style="margin:0;background:#eaefeb">
<div style="display:none;max-height:0;overflow:hidden">${esc(preview)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#eaefeb"><tr><td align="center" style="padding:32px 16px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border-radius:18px;overflow:hidden">
<tr><td style="height:120px;background-color:#c98a5a;background-image:linear-gradient(180deg,#31485a 0%,#8b7480 38%,#d99a6c 72%,#f3cf9a 100%);padding:0 36px 20px;vertical-align:bottom;font:700 20px/1.2 ${SERIF};color:#ffffff">Golden Hour</td></tr>
<tr><td style="padding:34px 36px 38px">
<h1 style="margin:0 0 18px;font:700 32px/1.2 ${SERIF};color:${INK}">${esc(title)}</h1>
${body}
</td></tr></table>
<p style="max-width:520px;margin:22px auto 0;font:400 13px/1.6 ${SANS};color:${SOFT}">${foot}</p>
</td></tr></table></body></html>`;
}

const optional = ({ origin, unsubscribe }, what) => ({
  foot: `You turned on the ${what} in your <a href="${esc(origin)}/account" style="color:${SOFT}">Golden Hour account</a>. <a href="${esc(unsubscribe)}" style="color:${SOFT}">Turn it off</a>`,
  footText: `You turned on the ${what} in your Golden Hour account: ${origin}/account\nTurn it off: ${unsubscribe}`,
  headers: { 'List-Unsubscribe': `<${unsubscribe}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' },
});

const firstName = (name) => String(name || '').trim().split(/\s+/)[0].slice(0, 40);
const plural = (n, one) => `${n} ${one}${n === 1 ? '' : 's'}`;
const dateWords = (day, options) => new Date(`${day}T12:00:00Z`).toLocaleDateString('en-US', { timeZone: 'UTC', ...options });
export const focusWords = (seconds) => {
  const m = Math.round(seconds / 60);
  return m < 60 ? plural(m, 'minute') : `${plural(Math.floor(m / 60), 'hour')}${m % 60 ? ` ${plural(m % 60, 'minute')}` : ''}`;
};

// ---------------------------------------------------------------- the emails
export function welcomeEmail({ name, origin }) {
  const hello = firstName(name) ? `Welcome, ${firstName(name)}` : 'Welcome';
  const foot = `You are getting this once, because this address was used to sign in to Golden Hour. If that was not you, you can ignore it or <a href="${esc(origin)}/account" style="color:${SOFT}">delete the account</a>.`;
  return {
    subject: 'Welcome to Golden Hour',
    html: page({
      title: hello,
      preview: 'Your new tab is ready. Here is how to bring your agent.',
      body: p('Your new tab now has a home it can sync with, so it looks the same in every browser you sign in to.')
        + p('The next step is your agent. Connect ChatGPT, Claude or another agent, tell it what you want to see through the day, and it keeps your screen useful. You choose how much each one may do, and you can stop it at any time.')
        + button(`${origin}/account`, 'Connect an agent')
        + p('We send no other emails unless you turn them on.', `margin-top:20px;color:${SOFT}`),
      foot,
    }),
    text: `${hello}\n\nYour new tab now has a home it can sync with, so it looks the same in every browser you sign in to.\n\nThe next step is your agent. Connect ChatGPT, Claude or another agent, tell it what you want to see through the day, and it keeps your screen useful. You choose how much each one may do, and you can stop it at any time.\n\nConnect an agent: ${origin}/account\n\nWe send no other emails unless you turn them on.\n\nIf this was not you, ignore this email or delete the account: ${origin}/account\n`,
  };
}

const timeIn = (ms, timeZone) => new Date(ms).toLocaleTimeString('en-US', { timeZone: timeZone || 'UTC', hour: 'numeric', minute: '2-digit' });

// Null when there is nothing to say today.
export function morningEmail({ name, state, events = [], day, dayOf, timeZone, origin, unsubscribe }) {
  const goal = state.goal?.date === day && state.goal.text && !state.goal.done ? state.goal.text : '';
  const top = (state.top?.items || []).filter((t) => !t.done).slice(0, 3);
  const topTitles = new Set(top.map((t) => t.title.toLowerCase()));
  const open = (state.tasks || []).filter((t) => t.list === 'today' && !t.done && !topTitles.has(String(t.title).toLowerCase()));
  const tasks = open.slice(0, 8);
  const today = events.filter((e) => dayOf(e.start) === day || (e.start <= Date.parse(`${day}T12:00:00Z`) && e.allDay && e.end > Date.parse(`${day}T12:00:00Z`))).slice(0, 8);
  if (!goal && !top.length && !tasks.length && !today.length) return null;
  const o = optional({ origin, unsubscribe }, 'morning summary');
  const when = (e) => (e.allDay ? 'All day' : timeIn(e.start, timeZone));
  const title = dateWords(day, { weekday: 'long', month: 'long', day: 'numeric' });
  const hello = firstName(name) ? `Here is your day, ${firstName(name)}.` : 'Here is your day.';
  const more = open.length - tasks.length;
  const parts = [
    goal && [label('Main goal') + p(esc(goal), `font:500 21px/1.4 ${SERIF};margin-bottom:0`), `Main goal\n${goal}`],
    top.length && [label('Top three') + rows(top.map((t) => row(t.title, t.why))), `Top three\n${top.map((t) => `- ${t.title}${t.why ? ` (${t.why})` : ''}`).join('\n')}`],
    today.length && [label('Calendar') + rows(today.map((e) => row(e.title || 'Busy', when(e)))), `Calendar\n${today.map((e) => `- ${when(e)}: ${e.title || 'Busy'}`).join('\n')}`],
    tasks.length && [label('Tasks for today') + rows([...tasks.map((t) => row(t.title)), ...(more > 0 ? [row(`and ${more} more`, '', false)] : [])]), `Tasks for today\n${tasks.map((t) => `- ${t.title}`).join('\n')}${more > 0 ? `\n- and ${more} more` : ''}`],
  ].filter(Boolean);
  return {
    subject: `Your ${dateWords(day, { weekday: 'long' })}`,
    html: page({ title, preview: hello, body: p(esc(hello)) + parts.map(([h]) => h).join(''), foot: o.foot }),
    text: `${title}\n\n${hello}\n\n${parts.map(([, t]) => t).join('\n\n')}\n\n${o.footText}\n`,
    headers: o.headers,
  };
}

// `days` are the seven days it covers, oldest first. Null when nothing was tracked.
export function weeklyEmail({ name, state, days, dayOf, origin, unsubscribe }) {
  const focus = days.map((d) => Number(state.focusLog?.[d]) || 0);
  const total = focus.reduce((a, b) => a + b, 0);
  const finished = [...(state.tasks || []).filter((t) => t.done && t.doneAt).map((t) => ({ title: t.title, at: t.doneAt })), ...(state.top?.finished || [])]
    .filter((t) => days.includes(dayOf(t.at))).sort((a, b) => a.at - b.at);
  if (total < 60 && !finished.length) return null;
  const o = optional({ origin, unsubscribe }, 'weekly recap');
  const most = Math.max(...focus, 1);
  const span = `${dateWords(days[0], { month: 'long', day: 'numeric' })} to ${dateWords(days[6], { month: 'long', day: 'numeric' })}`;
  const line = [total >= 60 && `${focusWords(total)} of focus`, finished.length && `${plural(finished.length, 'task')} finished`].filter(Boolean).join(' and ');
  const hello = `${firstName(name) ? `${firstName(name)}, last week` : 'Last week'} had ${line}.`;
  const bars = `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="table-layout:fixed;margin-top:6px"><tr>${focus.map((s) => `<td align="center" valign="bottom" style="height:96px;padding:0 5px"><div style="height:${Math.max(3, Math.round((s / most) * 88))}px;border-radius:6px 6px 2px 2px;background:${s ? '#d99a6c' : LINE};font-size:0">&nbsp;</div></td>`).join('')}</tr><tr>${days.map((d) => `<td align="center" style="padding-top:8px;font:400 13px/1 ${SANS};color:${SOFT}">${dateWords(d, { weekday: 'short' })}</td>`).join('')}</tr></table>`;
  const shown = finished.slice(-8);
  return {
    subject: 'Your week in Golden Hour',
    html: page({
      title: 'Your week', preview: hello,
      body: p(esc(hello)) + (total >= 60 ? label(`Focus, ${span}`) + bars : '') + (shown.length ? label('Finished') + rows(shown.map((t) => row(t.title))) : ''),
      foot: o.foot,
    }),
    text: `Your week, ${span}\n\n${hello}\n${total >= 60 ? `\nFocus\n${days.map((d, i) => `- ${dateWords(d, { weekday: 'long' })}: ${focusWords(focus[i])}`).join('\n')}\n` : ''}${shown.length ? `\nFinished\n${shown.map((t) => `- ${t.title}`).join('\n')}\n` : ''}\n${o.footText}\n`,
    headers: o.headers,
  };
}
