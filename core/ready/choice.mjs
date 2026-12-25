export default {
  id: 'choice',
  description: 'Helps the person decide. You score the options; they drag what matters to them and the ranking follows. You get an action event "chosen" with { id, weights }.',
  shape: { question: 'what to decide', note: 'optional', criteria: "[{ id, name, weight: 0 to 4 }]", options: "[{ id, name, note?: 'the one thing to know', scores: { criterion id: 0 to 10 } }]", chosen: 'set when they pick' },
  sample: {
    question: 'Which flat should we take?',
    criteria: [{ id: 'light', name: 'Light', weight: 3 }, { id: 'price', name: 'Price', weight: 3 }, { id: 'commute', name: 'Short commute', weight: 2 }],
    options: [
      { id: 'top', name: 'Top floor on Mill Street', note: 'Sun all day, no lift', scores: { light: 9, price: 5, commute: 7 } },
      { id: 'garden', name: 'Garden flat', note: 'Cheapest, and a little dark', scores: { light: 4, price: 9, commute: 6 } },
      { id: 'new', name: 'New build by the station', scores: { light: 7, price: 3, commute: 10 } },
    ],
  },
  html: `<style>
  .ch h2 { margin: 0 0 4px; text-wrap: balance; }
  .in { display: grid; gap: 22px 36px; margin-top: 16px; }
  .opts { display: flex; flex-direction: column; gap: 4px; position: relative; }
  .opt { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 1px 12px; padding: 9px 12px; border-radius: 12px; }
  .opt b { overflow-wrap: anywhere; }
  .opt .n { font-variant-numeric: tabular-nums; color: var(--gh-ink-soft); }
  .opt small { grid-column: 1 / -1; font-size: 13px; color: var(--gh-ink-faint); overflow-wrap: anywhere; }
  .opt .gh-bar { grid-column: 1 / -1; height: 3px; margin-top: 6px; }
  .opt .gh-bar > span { background: var(--gh-ink-faint); transition: width 420ms var(--gh-ease); }
  .best { background: color-mix(in srgb, var(--gh-accent) 16%, transparent); padding: 14px 16px; }
  .best b { font: 700 24px/1.15 var(--gh-display); }
  .best .gh-bar > span { background: var(--gh-accent); }
  .best small { color: var(--gh-ink-soft); }
  .best .gh-btn { justify-self: start; margin-top: 10px; }
  .crit { display: grid; grid-template-columns: minmax(0, 1fr) 64px; gap: 2px 12px; padding: 5px 0; }
  .crit span:nth-child(2) { text-align: right; color: var(--gh-ink-faint); font-size: 12.5px; }
  .crit input { grid-column: 1 / -1; }
  @media (min-width: 620px) { .in { grid-template-columns: minmax(0, 3fr) minmax(190px, 2fr); } }
</style>
<script>
const WORDS = ['ignore', 'a little', 'some', 'a lot', 'most of all'];
const weight = (c) => Number(gh.recall(\`w-\${c.id}\`, Math.max(0, Math.min(4, c.weight ?? 2))));
gh.render((d) => {
  const criteria = d.criteria || [];
  const total = criteria.reduce((n, c) => n + weight(c), 0) || 1;
  const options = (d.options || []).map((o) => ({ ...o, fit: Math.round(criteria.reduce((n, c) => n + (Number(o.scores?.[c.id]) || 0) * weight(c), 0) / total * 10) })).sort((a, b) => b.fit - a.fit);
  if (!options.length) return html\`<p class="gh-empty">Nothing to decide right now.</p>\`;
  if (d.chosen) return html\`<div class="ch"><p class="gh-muted" style="margin: 0">\${d.question}</p><h2>\${options.find((o) => o.id === d.chosen)?.name || d.chosen}</h2></div>\`;
  return html\`<div class="ch"><h2>\${d.question}</h2>\${d.note && html\`<p class="gh-muted">\${d.note}</p>\`}
    <div class="in">
      <div class="opts">\${options.map((o, i) => html\`<div class="opt \${i ? '' : 'best'}" data-key="\${o.id}">
        <b>\${o.name || o.id}</b>\${criteria.length > 0 && html\`<span class="n"><span data-count>\${o.fit}</span>%</span>\`}\${o.note && html\`<small>\${o.note}</small>\`}
        \${criteria.length > 0 && html\`<div class="gh-bar"><span style="width: \${o.fit}%"></span></div>\`}
        \${i ? '' : html\`<button class="gh-btn primary" data-pick="\${o.id}">Go with this</button>\`}
      </div>\`)}</div>
      \${criteria.length > 0 && html\`<div>
        <p class="gh-muted" style="margin: 0 0 6px">What matters to you</p>
        \${criteria.map((c) => html\`<label class="crit" data-key="c-\${c.id}"><span>\${c.name}</span><span>\${WORDS[weight(c)]}</span><input class="gh-range" type="range" min="0" max="4" value="\${weight(c)}" data-w="\${c.id}"></label>\`)}
      </div>\`}
    </div></div>\`;
});
gh.on('input', '[data-w]', (el) => gh.remember(\`w-\${el.dataset.w}\`, Number(el.value)));
gh.on('click', '[data-pick]', (el) => {
  const weights = Object.fromEntries((gh.data.criteria || []).map((c) => [c.id, weight(c)]));
  gh.send('chosen', { id: el.dataset.pick, weights });
  gh.change({ chosen: el.dataset.pick });
});
</script>`,
};
