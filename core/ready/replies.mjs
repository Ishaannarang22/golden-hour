import { hours } from './when.mjs';

export default {
  id: 'replies',
  description: 'People waiting for an answer, longest first. One opens at a time, with your draft ready to edit and send. You get an action event "reply" with { id, text }: send it for them, then drop the person from the data.',
  shape: { title: 'optional heading; an empty string hides it', people: "[{ id, who, about?: 'subject', text: 'what they wrote', since: 'date-time', draft?: 'your suggested answer', url?: 'the message', answered? }]" },
  sample: {
    people: [
      { id: 'sam', who: 'Sam', about: 'Thursday', text: 'Can we move our call to Thursday afternoon? Mornings are hard this week.', since: hours(-52), draft: 'Thursday works. Is 3 pm good for you?' },
      { id: 'team', who: 'Design team', about: 'Logo', text: 'Which of the two marks should we take further?', since: hours(-5) },
    ],
  },
  html: `<style>
  .rp { display: flex; flex-direction: column; position: relative; }
  .rp h2 { margin: 0 0 6px; }
  .one { padding: 12px 0; border-top: 1px solid var(--gh-line); }
  .rp h2 + .one, .one:first-child { border-top: 0; }
  .who { display: flex; align-items: baseline; gap: 10px; width: 100%; padding: 0; border: 0; background: none; color: inherit; font: inherit; text-align: left; cursor: pointer; }
  .who b { font: 600 17px/1.25 var(--gh-display); min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .who .about { flex: 1; min-width: 0; color: var(--gh-ink-faint); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .who time { flex: none; font-size: 12.5px; color: var(--gh-ink-faint); }
  .long time { color: var(--gh-accent); font-weight: 600; }
  .text { margin: 3px 0 0; color: var(--gh-ink-soft); overflow-wrap: anywhere; }
  .one:not(.open) .text { display: -webkit-box; -webkit-line-clamp: 1; -webkit-box-orient: vertical; overflow: hidden; }
  form { margin-top: 10px; display: flex; flex-direction: column; gap: 8px; }
  textarea { resize: none; field-sizing: content; min-height: 62px; max-height: 180px; line-height: 1.45; }
  .foot { display: flex; align-items: center; gap: 8px; }
  .foot a { margin-left: auto; font-size: 13px; }
  .sent { display: flex; gap: 8px; margin-top: 6px; color: var(--gh-ink-faint); }
  .sent .gh-icon { color: var(--gh-accent); flex: none; }
  .sent span:last-child { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  @media (max-width: 380px) { .who .about { display: none; } .who b { flex: 1; } }
</style>
<script>
const DAY = 86_400_000;
gh.render((d) => {
  const all = [...(d.people || [])].sort((a, b) => (a.answered ? 1 : 0) - (b.answered ? 1 : 0) || gh.date(a.since || Date.now()) - gh.date(b.since || Date.now()));
  const waiting = all.filter((p) => !p.answered);
  const open = gh.recall('open', waiting[0]?.id);
  if (!all.length) return html\`<div class="gh-empty"><h3>Nobody is waiting on you</h3>\${d.empty || 'Messages that need an answer show up here.'}</div>\`;
  return html\`<div class="rp">
    \${d.title !== '' && html\`<h2>\${d.title || (waiting.length ? \`\${waiting.length === 1 ? 'One person is' : \`\${waiting.length} people are\`} waiting\` : 'All answered')}</h2>\`}
    \${all.slice(0, gh.size.fill ? 20 : 6).map((p) => {
      const on = String(p.id) === String(open) && !p.answered;
      return html\`<section class="one \${on ? 'open' : ''} \${p.since && Date.now() - gh.date(p.since) > 2 * DAY ? 'long' : ''}" data-key="\${p.id}">
        <button class="who" aria-expanded="\${on}" data-set="open:\${on ? '' : p.id}"><b>\${p.who}</b><span class="about">\${p.about}</span>\${p.since && gh.ago(p.since)}</button>
        \${p.answered ? html\`<div class="sent">\${gh.icon('check')}<span>\${p.answered}</span></div>\` : html\`<p class="text">\${p.text}</p>\`}
        \${on && html\`<form data-to="\${p.id}">
          <textarea class="gh-input" name="text" data-keep required aria-label="Reply to \${p.who}" placeholder="Write back to \${p.who}">\${p.draft}</textarea>
          <div class="foot"><button class="gh-btn primary" type="submit">Send reply</button>\${p.url && html\`<a href="\${p.url}">Open the message</a>\`}</div>
        </form>\`}
      </section>\`;
    })}
    \${all.length > 6 && !gh.size.fill && html\`<p class="gh-faint" style="margin: 0">and \${all.length - 6} more</p>\`}
  </div>\`;
});
// The agent sends it: it gets { id, text }, and the row keeps what was said until the next update.
gh.on('submit', 'form', (el, e) => {
  e.preventDefault();
  const text = new FormData(el).get('text').trim();
  gh.send('reply', { id: el.dataset.to, text });
  gh.change({ [\`people.\${el.dataset.to}.answered\`]: text });
  gh.remember('open', gh.data.people.find((p) => !p.answered && String(p.id) !== el.dataset.to)?.id ?? '');
});
</script>`,
};
