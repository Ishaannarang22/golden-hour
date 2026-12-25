import { day, hours } from './when.mjs';

export default {
  id: 'work-board',
  description: 'Work with a status: not started, in progress, done. The person moves items by clicking the ring, dragging or with the arrow keys, and you get a change event. Good as an update, a free panel or part of a view.',
  shape: { title: 'optional heading', items: "[{ id, text, status: todo | doing | done, sub?: 'who or what, short', due?: 'date', doneAt?: 'date-time' }]" },
  sample: {
    items: [
      { id: 'notes', text: 'Write the release notes', status: 'doing', sub: 'Half drafted', due: day(1) },
      { id: 'pricing', text: 'Check the pricing page on a phone', status: 'todo', due: day(2) },
      { id: 'invite', text: 'Invite the first ten testers', status: 'todo', sub: 'List is ready' },
      { id: 'signup', text: 'Fix sign up on slow networks', status: 'done', doneAt: hours(-3) },
    ],
  },
  html: `<style>
  .wb { display: flex; flex-direction: column; gap: 16px; height: 100%; }
  .wb h2 { margin: 0; }
  .cols { display: grid; gap: 18px; min-height: 0; flex: 1; }
  .col { display: flex; flex-direction: column; min-width: 0; min-height: 0; border-radius: 14px; }
  .col header { display: flex; align-items: baseline; gap: 8px; margin-bottom: 8px; font-weight: 600; }
  .col header span { color: var(--gh-ink-faint); font-weight: 400; font-variant-numeric: tabular-nums; }
  .col ul { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 6px; position: relative; }
  .item { position: relative; display: flex; gap: 10px; padding: 9px 11px; border-radius: 12px; background: var(--gh-fill); touch-action: pan-y; }
  .item:hover { background: var(--gh-fill-strong); }
  .item:focus-visible { outline: 2px solid var(--gh-accent); outline-offset: 1px; }
  .item > div { min-width: 0; overflow-wrap: anywhere; }
  .item small { display: block; font-size: 12.5px; color: var(--gh-ink-faint); }
  .late { color: var(--gh-rose); }
  .doing .item { background: color-mix(in srgb, var(--gh-accent) 15%, transparent); }
  .done .item { background: none; padding-block: 5px; color: var(--gh-ink-faint); }
  .done .item > div > span { text-decoration: line-through; text-decoration-color: var(--gh-line); }
  .ring { flex: none; width: 20px; height: 20px; padding: 0; border: 0; background: none; color: var(--gh-accent); cursor: pointer; }
  .ring circle { fill: none; stroke: currentColor; stroke-width: 2; }
  .ring .edge { opacity: 0.35; }
  .ring .fill { stroke-width: 6; stroke-dasharray: 0 19; transform: rotate(-90deg); transform-origin: center; transition: stroke-dasharray 420ms var(--gh-ease); }
  .doing .ring .fill { stroke-dasharray: 9.5 19; }
  .done .ring .fill { stroke-dasharray: 19 19; }
  .ring path { fill: none; stroke: #18201b; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; opacity: 0; transition: opacity 200ms 200ms; }
  .gh-light .ring path { stroke: #fff; }
  .done .ring path { opacity: 1; }
  .more { align-self: flex-start; margin-top: 6px; padding: 4px 0; border: 0; background: none; color: var(--gh-ink-soft); font: inherit; font-size: 12.5px; cursor: pointer; }
  .over { background: var(--gh-fill); }
  .drag { z-index: 5; cursor: grabbing; box-shadow: 0 14px 34px rgba(0, 0, 0, 0.35); background: var(--gh-panel) !important; }
  @media (min-width: 560px) {
    .cols { grid-template-columns: repeat(3, minmax(0, 1fr)); grid-template-rows: minmax(0, 1fr); }
    .item { cursor: grab; }
    .gh-fill .col ul { overflow: auto; scrollbar-width: none; padding-bottom: 28px; mask-image: linear-gradient(to top, transparent, #000 28px); }
    .col.doing { order: 0; }
  }
  @media (max-width: 559px) { .col.doing { order: -1; } .col.empty { display: none; } }
</style>
<script>
const STEPS = [['todo', 'Not started'], ['doing', 'In progress'], ['done', 'Done']];
const stepOf = (it) => (STEPS.some(([s]) => s === it.status) ? it.status : 'todo');
const move = (id, status) => gh.change({ [\`items.\${id}.status\`]: status, [\`items.\${id}.doneAt\`]: status === 'done' ? new Date().toISOString() : null });

function item(it) {
  const late = it.due && stepOf(it) !== 'done' && gh.date(it.due) < new Date(new Date().setHours(0, 0, 0, 0));
  return html\`<li class="item" data-key="\${it.id}" tabindex="0">
    <button class="ring" title="\${stepOf(it) === 'todo' ? 'Start' : stepOf(it) === 'doing' ? 'Mark done' : 'Put back'}">
      <svg viewBox="0 0 20 20"><circle class="edge" cx="10" cy="10" r="8.5"/><circle class="fill" cx="10" cy="10" r="3"/><path d="M6.8 10.3l2.2 2.2 4.3-4.8"/></svg>
    </button>
    <div><span>\${it.text}</span>\${it.sub || it.due ? html\`<small>\${it.sub}\${it.sub && it.due ? ', ' : ''}\${it.due && html\`<span class="\${late ? 'late' : ''}">\${late ? 'was due ' : 'due '}\${gh.day(it.due)}</span>\`}</small>\` : ''}</div>
  </li>\`;
}

gh.render((d) => {
  const items = d.items || [];
  if (!items.length) return html\`<p class="gh-empty">Nothing on the board. New work shows up here.</p>\`;
  const wide = gh.size.width >= 560;
  return html\`<div class="wb">\${d.title && html\`<h2>\${d.title}</h2>\`}<div class="cols">\${STEPS.map(([step, name]) => {
    const list = items.filter((it) => stepOf(it) === step).sort((a, b) => (step === 'done' ? String(b.doneAt || '').localeCompare(String(a.doneAt || '')) : 0));
    const most = gh.recall(\`all-\${step}\`) ? 99 : step === 'done' ? (wide ? 6 : 2) : gh.size.fill ? 30 : 6;
    return html\`<section class="col \${step} \${list.length ? '' : 'empty'}" data-step="\${step}">
      <header>\${name} <span data-count>\${list.length}</span></header>
      <ul>\${list.slice(0, most).map(item)}</ul>
      \${list.length > most && html\`<button class="more" data-set="all-\${step}:1">\${list.length - most} more</button>\`}
    </section>\`;
  })}</div></div>\`;
});

// The ring takes an item one step on; a finished one goes back. Arrow keys and dragging move it anywhere.
const next = { todo: 'doing', doing: 'done', done: 'todo' };
const at = (el) => el.closest('.col').dataset.step;
gh.on('click', '.ring', (el) => { const li = el.closest('.item'); move(li.dataset.key, next[at(li)]); });
gh.on('keydown', '.item', (el, e) => {
  const i = STEPS.findIndex(([s]) => s === at(el)) + { ArrowRight: 1, ArrowLeft: -1 }[e.key];
  if (STEPS[i]) move(el.dataset.key, STEPS[i][0]);
});
gh.on('pointerdown', '.item', (el, e) => {
  if (e.target.closest('.ring') || gh.size.width < 560 || e.button) return;
  let over = null;
  const drag = (ev) => {
    const [x, y] = [ev.clientX - e.clientX, ev.clientY - e.clientY];
    if (Math.hypot(x, y) < 5 && !el.classList.contains('drag')) return;
    el.classList.add('drag');
    el.style.transform = \`translate(\${x}px, \${y}px)\`;
    over?.classList.remove('over');
    over = [...document.querySelectorAll('.col')].find((c) => { const r = c.getBoundingClientRect(); return ev.clientX >= r.left && ev.clientX <= r.right; });
    over?.classList.add('over');
  };
  const drop = () => {
    removeEventListener('pointermove', drag);
    el.classList.remove('drag');
    el.style.transform = '';
    over?.classList.remove('over');
    if (over && over.dataset.step !== at(el)) move(el.dataset.key, over.dataset.step);
  };
  el.setPointerCapture(e.pointerId);
  addEventListener('pointermove', drag);
  addEventListener('pointerup', drop, { once: true });
});
</script>`,
};
