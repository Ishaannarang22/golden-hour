import { day, hours } from './when.mjs';

export default {
  id: 'project',
  description: 'One big project on a line from its start to its deadline: how far along it is, days left, milestones, what is next, new replies and what is done. Best wide: a full view, a large panel or a grid cell.',
  shape: { title: 'the project', start: 'date', deadline: 'date', note: 'optional, one sentence on how it is going', milestones: '[{ id, text, date, done? }]', next: '[{ id, text, by? }]', replies: '[{ id, who, text, at, url? }]', done: '[{ id, text, at }]' },
  sample: {
    title: 'Launch the new site',
    start: day(-24),
    deadline: day(12),
    note: 'On track. The only open question is the pricing page.',
    milestones: [{ id: 'design', text: 'Design', date: day(-14), done: true }, { id: 'beta', text: 'Beta', date: day(-3), done: true }, { id: 'press', text: 'Press', date: day(6) }],
    next: [{ id: 'copy', text: 'Agree the pricing copy', by: day(1) }, { id: 'dns', text: 'Move the domain over', by: day(4) }],
    replies: [{ id: 'r1', who: 'Sam', text: 'Looks great, two small notes on the header.', at: hours(-2) }],
    done: [{ id: 'd1', text: 'Load test at ten times the traffic', at: hours(-26) }, { id: 'd2', text: 'New photos', at: hours(-50) }],
  },
  html: `<style>
  .pj { display: flex; flex-direction: column; gap: 20px; }
  .top { display: flex; align-items: flex-end; justify-content: space-between; gap: 8px 28px; flex-wrap: wrap; }
  .top h2 { margin: 0; font-size: clamp(20px, 4.4vw, 34px); overflow-wrap: anywhere; min-width: 0; flex: 1 1 200px; text-wrap: balance; }
  .left { line-height: 1.05; white-space: nowrap; }
  .left b { font: 800 clamp(30px, 6vw, 56px)/1 var(--gh-display); color: var(--gh-accent); font-variant-numeric: lining-nums; }
  .left span { color: var(--gh-ink-soft); }
  .line { position: relative; height: 44px; margin: 2px 10px 0; }
  .line::before { content: ''; position: absolute; left: 0; right: 0; top: 6px; height: 2px; border-radius: 1px; background: var(--gh-line); }
  .gone { position: absolute; left: 0; top: 6px; height: 2px; border-radius: 1px; background: linear-gradient(90deg, transparent, var(--gh-accent)); transition: width 700ms var(--gh-ease); }
  .now { position: absolute; top: -3px; width: 20px; height: 20px; margin-left: -10px; border-radius: 50%; background: radial-gradient(circle, var(--gh-sun) 32%, color-mix(in srgb, var(--gh-sun) 28%, transparent) 36%, transparent 72%); transition: left 700ms var(--gh-ease); }
  .stop { position: absolute; top: 2px; width: 10px; height: 10px; margin-left: -5px; border-radius: 50%; border: 2px solid var(--gh-ink-faint); background: var(--gh-panel); }
  .stop.done { background: var(--gh-accent); border-color: var(--gh-accent); }
  .stop.late { border-color: var(--gh-rose); }
  .stop, .now { font-style: normal; }
  .stop span { position: absolute; top: 15px; left: 50%; translate: -50% 0; max-width: var(--room); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 12px; color: var(--gh-ink-soft); }
  .stop.first span { left: -10px; translate: none; } .stop.last span { left: auto; right: -10px; translate: none; }
  .parts { display: grid; gap: 18px 28px; grid-template-columns: repeat(auto-fit, minmax(min(210px, 100%), 1fr)); }
  .parts h3 { font: 600 14px var(--gh-sans); margin: 0 0 6px; }
  .parts h3 span { color: var(--gh-ink-faint); font-weight: 400; }
  .parts li { display: flex; gap: 10px; padding: 6px 0; border: 0; overflow-wrap: anywhere; }
  .parts li > div { min-width: 0; }
  .done-list li { color: var(--gh-ink-faint); }
  .done-list .gh-icon { color: var(--gh-accent); margin-top: 2px; }
  .said { display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; color: var(--gh-ink-soft); }
  .gh-check { margin-top: 1px; }
  /* A whole screen of it: larger type, and the room shared out */
  @media (min-width: 900px) and (min-height: 480px) {
    .pj { min-height: 100%; justify-content: space-evenly; gap: 28px; padding: 0 3vw; font-size: 16px; }
    .top h2 { font-size: clamp(38px, 4.2vw, 68px); }
    .left b { font-size: clamp(80px, 9vw, 150px); }
    .left span { font-size: 20px; }
    .stop span { font-size: 14px; }
    .pj > .gh-muted { font-size: 19px; }
    .parts h3 { font-size: 17px; }
  }
</style>
<script>
const day = 86_400_000;
const byDate = (key) => (a, b) => gh.date(a[key] || 0) - gh.date(b[key] || 0);

function timeline(d) {
  const start = +gh.date(d.start);
  const end = +gh.date(d.deadline);
  if (!(end > start)) return '';
  const at = (t) => Math.max(0, Math.min(100, ((t - start) / (end - start)) * 100));
  const now = at(Date.now());
  const stops = [...(d.milestones || [])].filter((m) => m.date).sort(byDate('date'));
  return html\`<div class="line">
    <i class="gone" style="width: \${now}%"></i>
    \${stops.map((m, i) => {
      const x = at(+gh.date(m.date));
      const near = Math.min(x - (i ? at(+gh.date(stops[i - 1].date)) : -20), (i < stops.length - 1 ? at(+gh.date(stops[i + 1].date)) : 120) - x);
      const late = !m.done && +gh.date(m.date) + day < Date.now();
      return html\`<i class="stop \${m.done ? 'done' : late ? 'late' : ''} \${x < 8 ? 'first' : x > 92 ? 'last' : ''}" data-key="m-\${m.id ?? i}" title="\${m.text}" style="left: \${x}%; --room: \${Math.round((near / 100) * gh.size.width) - 6}px">\${near * gh.size.width > 6400 && html\`<span>\${m.text}</span>\`}</i>\`;
    })}
    <i class="now" style="left: \${now}%" title="Today"></i>
  </div>\`;
}

function left(d) {
  if (!d.deadline) return '';
  const n = Math.round((new Date(gh.date(d.deadline)).setHours(0, 0, 0, 0) - new Date().setHours(0, 0, 0, 0)) / day);
  if (n === 0) return html\`<div class="left"><b>Today</b></div>\`;
  return html\`<div class="left"><b data-count>\${Math.abs(n)}</b> <span>\${Math.abs(n) === 1 ? 'day' : 'days'} \${n > 0 ? 'left' : 'over'}</span></div>\`;
}

gh.render((d) => {
  const part = (title, n, body) => html\`<section data-key="\${title}"><h3>\${title} <span>\${n || ''}</span></h3>\${body}</section>\`;
  const next = d.next || [];
  const done = [...(d.done || [])].sort(byDate('at')).reverse();
  const replies = [...(d.replies || [])].sort(byDate('at')).reverse();
  if (!d.title && !next.length && !done.length) return html\`<p class="gh-empty">No project yet. It will show how far along it is and what comes next.</p>\`;
  return html\`<div class="pj">
    <div class="top"><h2>\${d.title || 'Project'}</h2>\${left(d)}</div>
    \${timeline(d)}
    \${d.note && html\`<p class="gh-muted" style="margin: 0">\${d.note}</p>\`}
    <div class="parts">
      \${part('Next', next.length, next.length ? html\`<ul class="gh-list">\${next.slice(0, 4).map((t) => html\`<li data-key="n-\${t.id}"><button class="gh-check" title="Done" data-done="\${t.id}"></button><div>\${t.text}\${t.by && html\`<div class="gh-faint">by \${gh.day(t.by)}</div>\`}</div></li>\`)}</ul>\` : html\`<p class="gh-faint">Nothing planned after this.</p>\`)}
      \${replies.length > 0 && part('New replies', replies.length, html\`<ul class="gh-list">\${replies.slice(0, 3).map((r) => html\`<li data-key="r-\${r.id}"><div><b>\${r.who}</b> <span class="gh-faint">\${gh.ago(r.at)}</span>\${r.url ? html\`<a class="said gh-plain" href="\${r.url}">\${r.text}</a>\` : html\`<div class="said">\${r.text}</div>\`}</div></li>\`)}</ul>\`)}
      \${done.length > 0 && part('Done', done.length, html\`<ul class="gh-list done-list">\${done.slice(0, 4).map((t) => html\`<li data-key="d-\${t.id}">\${gh.icon('check')}<div>\${t.text}</div></li>\`)}</ul>\`)}
    </div>
  </div>\`;
});

// Checking what is next moves it to done, here and for the agent.
gh.on('click', '[data-done]', (el) => {
  const id = el.dataset.done;
  const t = gh.data.next.find((x) => String(x.id) === id);
  el.classList.add('on');
  setTimeout(() => gh.change({ [\`next.\${id}\`]: null, ...(gh.data.done ? { 'done.+': { id, text: t.text, at: new Date().toISOString() } } : { done: [{ id, text: t.text, at: new Date().toISOString() }] }) }), 260);
});
gh.on('size', gh.draw);
</script>`,
};
