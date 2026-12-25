export default {
  id: 'steps',
  description: 'One step at a time in large type, with a timer where a step needs one: a recipe, a workout, a checklist before a call. It remembers where the person is. You get an action event "finished". Best as an overlay or a full view.',
  shape: { title: 'optional', steps: "[{ id, text: 'the step, short', detail?: 'more about it', minutes?: 'number, shows a timer' }]", end: 'optional last words' },
  sample: {
    title: 'Focaccia',
    steps: [
      { id: 's1', text: 'Mix the flour, water, yeast and salt', detail: '500 g flour, 400 g water, 7 g yeast, 10 g salt. It should look too wet.' },
      { id: 's2', text: 'Let it rest', minutes: 30 },
      { id: 's3', text: 'Fold it over itself four times' },
      { id: 's4', text: 'Bake until golden', detail: 'At 230 degrees, on the middle rack.', minutes: 22 },
    ],
    end: 'Let it cool for ten minutes, if you can.',
  },
  html: `<style>
  .st { display: flex; flex-direction: column; gap: 14px; min-height: 100%; }
  .st > header { display: flex; align-items: baseline; justify-content: space-between; gap: 12px; color: var(--gh-ink-soft); }
  .dots { display: flex; gap: 4px; }
  .dots i { flex: 1; max-width: 42px; height: 4px; border-radius: 2px; background: var(--gh-fill-strong); transition: background 300ms; }
  .dots .past { background: color-mix(in srgb, var(--gh-accent) 55%, transparent); } .dots .on { background: var(--gh-accent); }
  .big { font: 700 clamp(22px, 4.6vw, 40px)/1.2 var(--gh-display); overflow-wrap: anywhere; text-wrap: pretty; }
  .detail { margin-top: 8px; color: var(--gh-ink-soft); font-size: clamp(14px, 2vw, 17px); white-space: pre-line; }
  .clock { display: flex; align-items: center; gap: 14px; }
  .clock time, .clock b { font: 800 clamp(34px, 7vw, 60px)/1 var(--gh-display); font-variant-numeric: lining-nums tabular-nums; color: var(--gh-accent); }
  .st footer { display: flex; align-items: center; gap: 8px; margin-top: auto; }
  .st footer span { margin-left: auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--gh-ink-faint); font-size: 13px; }
</style>
<script>
// One step at a time, in type you can read from across the room. Where you are is remembered on this computer.
gh.render((d) => {
  const steps = d.steps || [];
  if (!steps.length) return html\`<p class="gh-empty">No steps yet.</p>\`;
  const i = Math.max(0, Math.min(steps.length, Number(gh.recall('at', 0))));
  if (i === steps.length) return html\`<div class="st"><div class="big">\${d.end || 'All done.'}</div><footer><button class="gh-btn" data-set="at:0">Start again</button></footer></div>\`;
  const s = steps[i];
  const ends = gh.recall(\`ends-\${i}\`);
  return html\`<div class="st">
    <header><span>\${d.title}</span><span style="white-space: nowrap">\${i + 1} of \${steps.length}</span></header>
    <div class="dots">\${steps.map((_, n) => html\`<i class="\${n < i ? 'past' : n === i ? 'on' : ''}"></i>\`)}</div>
    <div data-key="step-\${i}"><div class="big">\${s.text}</div>\${s.detail && html\`<div class="detail">\${s.detail}</div>\`}</div>
    \${s.minutes && html\`<div class="clock">\${ends ? html\`\${gh.countdown(ends)}<button class="gh-btn" data-stop="\${i}">Reset</button>\` : html\`<b>\${s.minutes}:00</b><button class="gh-btn" data-start="\${i}">Start timer</button>\`}</div>\`}
    <footer>
      \${i > 0 && html\`<button class="gh-btn" data-set="at:\${i - 1}">Back</button>\`}
      <button class="gh-btn primary" data-next="\${i + 1}">\${i + 1 === steps.length ? 'Finish' : 'Next'}</button>
      \${steps[i + 1] && html\`<span>Then: \${steps[i + 1].text}</span>\`}
    </footer>
  </div>\`;
});
gh.on('click', '[data-next]', (el) => {
  gh.remember('at', Number(el.dataset.next));
  if (Number(el.dataset.next) === gh.data.steps.length) gh.send('finished', { steps: gh.data.steps.length });
});
gh.on('click', '[data-start]', (el) => gh.remember(\`ends-\${el.dataset.start}\`, Date.now() + gh.data.steps[el.dataset.start].minutes * 60_000));
gh.on('click', '[data-stop]', (el) => gh.remember(\`ends-\${el.dataset.stop}\`, null));
</script>`,
};
