// MCP over JSON-RPC, without a transport and without the tools: the host lists and calls those itself, by what each
// agent may do. Everything else a client asks is answered here.

const INSTRUCTIONS = "Golden Hour is the person's new-tab page, and part of it is yours to shape: any interface you can write, anywhere on the screen, from one line to all of it. Think about what they need to see at a glance, then invent what shows it best, or use a plain card when plain is right. Call get_guide once before you start: it explains how to write an interface, keep it fresh with data, and learn how it came out. Call get_dashboard to see what is there now. Keep it calm: few things, short words, and clean up what you add.";

const RESOURCES = [
  { uri: 'golden-hour://guide', name: 'Agent guide', mimeType: 'text/markdown', description: 'How to design for the screen, keep it fresh and hear back from the person' },
  { uri: 'golden-hour://design-kit.css', name: 'Design kit', mimeType: 'text/css', description: 'The colors, type and classes loaded in every design' },
];

// Answers one message, or null for a notification. context: { guide, kit, version }.
export function answer({ id, method, params = {} }, { guide, kit, version }) {
  const reply = (result) => ({ jsonrpc: '2.0', id, result });
  const fail = (code, message) => ({ jsonrpc: '2.0', id, error: { code, message } });
  if (String(method).startsWith('notifications/')) return null;
  switch (method) {
    case 'initialize': return reply({
      protocolVersion: params.protocolVersion || '2025-06-18',
      capabilities: { tools: { listChanged: false }, resources: {} },
      serverInfo: { name: 'golden-hour', title: 'Golden Hour', version },
      instructions: INSTRUCTIONS,
    });
    case 'ping': return reply({});
    case 'resources/list': return reply({ resources: RESOURCES });
    case 'resources/read': {
      const body = { 'golden-hour://guide': guide, 'golden-hour://design-kit.css': kit }[params.uri];
      if (!body) return fail(-32602, `Unknown resource ${params.uri}`);
      return reply({ contents: [{ uri: params.uri, mimeType: RESOURCES.find((r) => r.uri === params.uri).mimeType, text: body }] });
    }
    case 'prompts/list': return reply({ prompts: [] });
    default: return fail(-32601, `Method not found: ${method}`);
  }
}
