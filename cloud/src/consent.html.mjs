// The consent page an MCP client's user sees before Google sign-in. clientName comes from dynamic
// client registration, so an attacker chooses it: everything dynamic is escaped.

const ENTITIES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ENTITIES[c]);

const STYLE = `
  body { margin: 0; font: 16px/1.5 system-ui, -apple-system, "Segoe UI", sans-serif; color: #1d1d1f; background: #f5f5f4; }
  main { max-width: 26rem; margin: 12vh auto 0; padding: 2rem; background: #fff; border: 1px solid #ddd; border-radius: 12px; }
  h1 { font-size: 1.25rem; margin: 0 0 1rem; }
  p { margin: 0 0 1rem; }
  .muted { color: #5f5f5f; font-size: 0.9rem; }
  .actions { display: flex; gap: 0.75rem; margin-top: 1.5rem; }
  button { font: inherit; padding: 0.5rem 1.25rem; border-radius: 8px; border: 1px solid #999; background: #fff; color: inherit; cursor: pointer; }
  button[value="allow"] { background: #1d1d1f; border-color: #1d1d1f; color: #fff; }
  a { color: inherit; }
  @media (prefers-color-scheme: dark) {
    body { background: #1c1c1e; color: #f2f2f2; }
    main { background: #2c2c2e; border-color: #3a3a3c; }
    .muted { color: #b0b0b0; }
    button { background: #2c2c2e; border-color: #666; }
    button[value="allow"] { background: #f2f2f2; border-color: #f2f2f2; color: #1c1c1e; }
  }`;

export function consentPage({ clientName, state, redirectHost = '' }) {
  const name = escapeHtml(clientName);
  const where = redirectHost
    ? `<p class="muted">Access will be sent to <strong>${escapeHtml(redirectHost)}</strong>. Next you will choose a Google account.</p>`
    : '<p class="muted">Next you will choose a Google account.</p>';
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Allow ${name}?</title>
<style>${STYLE}</style>
</head>
<body>
<main>
<h1>Golden Hour</h1>
<p>${name} wants to read and change your Golden Hour tasks, goal, top three, notes, widgets, cards and schedules, and to read your calendar snapshot.</p>
${where}
<p class="muted"><a href="/privacy">How Golden Hour handles your data</a></p>
<form method="post" action="/authorize">
<input type="hidden" name="state" value="${escapeHtml(state)}">
<div class="actions">
<button type="submit" name="decision" value="allow">Allow</button>
<button type="submit" name="decision" value="cancel">Cancel</button>
</div>
</form>
</main>
</body>
</html>`;
}
