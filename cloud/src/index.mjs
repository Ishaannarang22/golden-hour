// Temporary Worker entry: exports the Durable Object and a dev-only router for the smoke test.
// The /__dev routes exist only when PUBLIC_ORIGIN is http://localhost (cloud/.dev.vars under
// `wrangler dev`); everywhere else every request is a 404. Task 8 replaces this file.
export { UserDash } from './user-dash.mjs';

const json = (body, status = 200, headers = {}) => new Response(body == null ? null : JSON.stringify(body), {
  status,
  headers: { 'Content-Type': 'application/json; charset=utf-8', ...headers },
});

export default {
  async fetch(request, env) {
    const notFound = () => json({ error: 'Not found' }, 404);
    if (!String(env.PUBLIC_ORIGIN || '').startsWith('http://localhost')) return notFound();
    const m = new URL(request.url).pathname.match(/^\/__dev\/([\w-]+)\/(sync|mcp|delete)$/);
    if (!m) return notFound();
    const [, name, route] = m;
    const stub = env.USER_DASH.getByName(`google:${name}`);

    if (route === 'sync' && request.method === 'GET') return stub.fetch(request);
    if (route === 'mcp' && request.method === 'POST') {
      let body;
      try { body = await request.json(); } catch { return json({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }, 400); }
      const out = await stub.mcp(body, { sessionId: request.headers.get('mcp-session-id') || '', clientName: 'smoke' });
      return json(out.json, out.status, { 'Mcp-Session-Id': out.sessionId });
    }
    if (route === 'delete' && request.method === 'POST') {
      await stub.deleteEverything();
      return new Response(null, { status: 204 });
    }
    return json({ error: 'Method not allowed' }, 405);
  },
};
