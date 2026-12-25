// MCP over JSON-RPC, without a transport: the host reads the body, keeps the session and sends the answer.

import { TOOLS, callTool, caller } from './tools.mjs';

const INSTRUCTIONS = "Golden Hour is the user's new-tab dashboard, and what it shows is up to them and you: any interface you can write, anywhere on the screen, from one line to the whole of it. Invent what shows best what they asked for (save_design keeps it, put_card fills it with data), or use a plain card, a question with buttons, tasks, a main goal. Call get_guide once: it explains how to write one and how you hear whether it came out right. Call get_dashboard to see what's there. Keep it calm: few things, short words, and clean up what you add.";

const RESOURCES = [
  { uri: 'golden-hour://guide', name: 'Agent guide', mimeType: 'text/markdown', description: 'How to design for the dashboard, cards, events, schedules' },
  { uri: 'golden-hour://design-kit.css', name: 'Design kit', mimeType: 'text/css', description: 'CSS names and classes loaded in every design' },
];

async function handleRpc(msg, session, ctx) {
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
          instructions: INSTRUCTIONS,
        });
      }
      case 'ping': return reply({});
      case 'tools/list': return reply({ tools: TOOLS });
      case 'tools/call': {
        try {
          const out = await callTool(params.name, params.arguments, { ...ctx, ...caller(session.client) });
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

// Answers one message or a batch; null when there is nothing to send back (notifications). `session` is this
// connection's { client }: initialize fills in the client's name and later calls read it, so keep it between requests.
// `ctx` is described in dashboard.mjs. A batch runs in order, so its calls never save over each other.
export async function handleMcp(body, session, ctx) {
  if (!Array.isArray(body)) return handleRpc(body, session, ctx);
  const out = [];
  for (const m of body) out.push(await handleRpc(m, session, ctx));
  const replies = out.filter(Boolean);
  return replies.length ? replies : null;
}
