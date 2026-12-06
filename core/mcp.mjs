// MCP over JSON-RPC: the one handler the bridge and the cloud share. Transport-free: callers pass
// the parsed body, a per-connection `session` ({client}) and the ctx described in dashboard.mjs.
// This file uses its kit (the design kit CSS), version and defaultClient (names a caller with no
// clientInfo), and adds agent and source for each tool call.

import { TOOLS, callTool, displayAgent, sourceFor } from './dashboard.mjs';

export const SERVER_INSTRUCTIONS = "Golden Hour is the user's new-tab dashboard, and you can put anything they need on it: cards (text, lists, stats, charts, or your own HTML UI using its design kit), questions with buttons, tasks, a main goal and schedules. Call get_guide once to learn the formats and design system, and get_dashboard to see what's there. Keep it calm: few cards, short words, and clean up what you add.";

const RESOURCES = [
  { uri: 'golden-hour://guide', name: 'Agent guide', mimeType: 'text/markdown', description: 'How to use the dashboard, card formats, events, schedules' },
  { uri: 'golden-hour://design-kit.css', name: 'Design kit', mimeType: 'text/css', description: 'CSS tokens and classes for HTML cards' },
];

export async function handleRpc(msg, session, ctx) {
  const { id, method, params = {} } = msg;
  const reply = (result) => ({ jsonrpc: '2.0', id, result });
  const fail = (code, message) => ({ jsonrpc: '2.0', id, error: { code, message } });
  if (method?.startsWith('notifications/')) return null;
  try {
    switch (method) {
      case 'initialize': {
        session.client = params.clientInfo?.name || '';
        return reply({
          protocolVersion: params.protocolVersion || '2025-06-18',
          capabilities: { tools: { listChanged: false }, resources: {} },
          serverInfo: { name: 'golden-hour', title: 'Golden Hour dashboard', version: ctx.version },
          instructions: SERVER_INSTRUCTIONS,
        });
      }
      case 'ping': return reply({});
      case 'tools/list': return reply({ tools: TOOLS });
      case 'tools/call': {
        const client = session.client || ctx.defaultClient || '';
        try {
          const out = await callTool(params.name, params.arguments || {}, { ...ctx, agent: displayAgent(client), source: sourceFor(client) });
          return reply({ content: [{ type: 'text', text: out }] });
        } catch (e) {
          return reply({ content: [{ type: 'text', text: e.message }], isError: true });
        }
      }
      case 'resources/list': return reply({ resources: RESOURCES });
      case 'resources/read': {
        const body = { 'golden-hour://guide': ['text/markdown', ctx.guide], 'golden-hour://design-kit.css': ['text/css', ctx.kit] }[params.uri];
        if (!body) return fail(-32602, `Unknown resource ${params.uri}`);
        return reply({ contents: [{ uri: params.uri, mimeType: body[0], text: body[1] }] });
      }
      case 'prompts/list': return reply({ prompts: [] });
      default: return fail(-32601, `Method not found: ${method}`);
    }
  } catch (e) {
    return fail(-32603, e.message);
  }
}

export async function handleRpcBody(body, session, ctx) {
  if (Array.isArray(body)) {
    const out = (await Promise.all(body.map((m) => handleRpc(m, session, ctx)))).filter(Boolean);
    return out.length ? out : null;
  }
  return handleRpc(body, session, ctx);
}
