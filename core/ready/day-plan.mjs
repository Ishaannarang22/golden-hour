import { hours } from './when.mjs';

export default {
  id: 'day-plan',
  description: 'One day from top to bottom: meetings, focus time and breaks at their length, the free time between them, and a sun that moves down as the day goes on. What is on now is large, with the time left.',
  shape: { title: 'optional heading', items: "[{ id, title, start: 'date-time', end: 'date-time', kind?: meeting | focus | break, where?, url?: 'to join', link?: 'the word on its button' }]", note: 'optional, one sentence' },
  sample: {
    items: [
      { id: 'write', title: 'Write the proposal', start: hours(-2.5), end: hours(-1), kind: 'focus' },
      { id: 'sync', title: 'Weekly with Sam', start: hours(-0.4), end: hours(0.6), kind: 'meeting', where: 'Room 2' },
      { id: 'lunch', title: 'Lunch', start: hours(1.5), end: hours(2.25), kind: 'break' },
      { id: 'review', title: 'Design review', start: hours(3), end: hours(4), kind: 'meeting', url: 'https://example.com/call' },
    ],
  },
  html: `<style>
  .dp { position: relative; padding-top: 4px; }
  .dp > .needle:first-child { margin-top: 6px; margin-bottom: 8px; }
  .dp h2 { margin: 0 0 10px; }
  .slot { position: relative; display: grid; grid-template-columns: 58px minmax(0, 1fr) auto; gap: 0 14px; align-items: start; padding: 8px 0; min-height: calc(var(--len) * 1px); }
  .slot > time { padding-top: 1px; font-size: 12.5px; color: var(--gh-ink-faint); text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
  .what { position: relative; padding-left: 16px; align-self: stretch; }
  .what::before { content: ''; position: absolute; left: 0; top: 3px; bottom: 0; width: 4px; border-radius: 2px; background: var(--gh-ink-faint); opacity: 0.5; }
  .focus .what::before { background: var(--gh-accent); opacity: 1; }
  .break .what::before { background: repeating-linear-gradient(var(--gh-ink-faint) 0 4px, transparent 4px 8px); }
  .what b { font-weight: 600; overflow-wrap: anywhere; }
  .what small { display: block; font-size: 12.5px; color: var(--gh-ink-soft); }
  .past { opacity: 0.45; }
  .past .what b { font-weight: 400; }
  .now .what b { font: 700 clamp(19px, 3.6vw, 24px)/1.2 var(--gh-display); }
  .now .left { color: var(--gh-accent); font-weight: 600; }
  .free { grid-template-columns: 58px minmax(0, 1fr); min-height: 0; padding: 3px 0; color: var(--gh-ink-faint); font-size: 12.5px; }
  .free span { padding-left: 16px; }
  .needle { display: flex; align-items: center; gap: 0; height: 0; margin-left: 64px; position: relative; z-index: 1; }
  .needle::before { content: ''; width: 10px; height: 10px; border-radius: 50%; background: var(--gh-sun); box-shadow: 0 0 0 5px color-mix(in srgb, var(--gh-sun) 24%, transparent); }
  .needle::after { content: ''; flex: 1; height: 1px; background: linear-gradient(90deg, var(--gh-sun), transparent); }
  .now .needle { position: absolute; left: 0; right: 0; top: calc(var(--at) * 100%); margin: 0; margin-left: -3px; }
  .now .needle::after { display: none; }
</style>
<script>
const MIN = 60_000;
const lasts = (ms) => { const m = Math.round(ms / MIN); const h = Math.floor(m / 60); return [h && \`\${h} h\`, m % 60 && \`\${m % 60} min\`].filter(Boolean).join(' '); };
gh.render((d) => {
  const now = Date.now();
  const items = (d.items || []).filter((x) => x.start).map((x) => ({ ...x, a: +gh.date(x.start), b: x.end ? +gh.date(x.end) : +gh.date(x.start) + 30 * MIN })).sort((x, y) => x.a - y.a);
  if (!items.length) return html\`<div class="gh-empty"><h3>\${d.title || 'An open day'}</h3>\${d.empty || 'Nothing is planned.'}</div>\`;
  // On a small card the morning folds away once it is over.
  const over = items.filter((x) => x.b <= now);
  const hide = gh.size.fill || gh.recall('all') ? [] : over.slice(0, -1);
  const rows = [];
  let last = null;
  let needle = false;
  const mark = html\`<div class="needle" data-key="needle"></div>\`;
  for (const x of items.filter((y) => !hide.includes(y))) {
    const on = x.a <= now && x.b > now;
    if (!needle && !on && x.a > now) { needle = true; rows.push(mark); }
    if (on) needle = true;
    if (last && x.a - last >= 15 * MIN && x.a > now) rows.push(html\`<div class="slot free" data-key="free-\${x.id}"><i></i><span>\${lasts(x.a - Math.max(last, now))} free</span></div>\`);
    rows.push(html\`<div class="slot \${x.kind || ''} \${x.b <= now ? 'past' : on ? 'now' : ''}" data-key="\${x.id ?? x.a}" style="--len: \${Math.min(120, Math.max(38, ((x.b - x.a) / MIN) * 0.8))}">
      \${gh.time(x.a)}
      <div class="what">\${on && html\`<i class="needle" style="--at: \${((now - x.a) / (x.b - x.a)).toFixed(3)}"></i>\`}<b>\${x.title}</b>
        <small>\${on ? html\`<span class="left">\${gh.until(x.b)} left</span>\${x.where && \`, \${x.where}\`}\` : [lasts(x.b - x.a), x.where].filter(Boolean).join(', ')}</small></div>
      \${x.url && x.b > now ? html\`<a class="gh-btn" href="\${x.url}">\${x.link || 'Join'}</a>\` : ''}
    </div>\`);
    last = Math.max(last || 0, x.b);
  }
  if (!needle) rows.push(mark);
  return html\`<div class="dp">\${d.title && html\`<h2>\${d.title}</h2>\`}
    \${hide.length > 0 && html\`<button class="gh-btn quiet" data-set="all:1">\${hide.length} earlier</button>\`}
    \${rows}
    \${d.note && html\`<p class="gh-muted" style="margin: 10px 0 0">\${d.note}</p>\`}</div>\`;
});
gh.every(30_000, gh.draw);
</script>`,
};
