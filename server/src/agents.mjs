// How agents reach a dashboard: POST /v1/tools/<name> with an agent key, and /mcp with a key or an OAuth token.
import * as accounts from './accounts.mjs';
import * as core from './adapter.mjs';
import { LIMITS } from './config.mjs';
import { limit } from './limits.mjs';
import { levelFor } from './permissions.mjs';
import { bearer, HttpError, json, readJson, readText } from './util.mjs';

export function createAgents({ db, auth, config, dashboards, analytics }) {
  const metadataUrl = `${config.origin}/.well-known/oauth-protected-resource/mcp`;

  async function arrive(agent) {
    await limit(db, 'tools', agent.id, 'Too many calls in a minute. Wait a little, then go on with fewer, larger calls.');
    if (agent.first_use && agent.kind === 'key') analytics.track(agent, 'agent_connected', { kind: 'key', level: agent.level });
    await accounts.agentUsed(db, agent.agent_id);
    return agent;
  }
  // Whoever this token belongs to, or null.
  async function agentOf(token, { oauth }) {
    if (accounts.isAgentKey(token)) return accounts.agentForKey(db, token);
    if (!oauth || token.split('.').length !== 3) return null;
    const who = await auth.verifyAccessToken(token);
    return who && accounts.agentForClient(db, who.userId, who.clientId);
  }
  async function call(agent, name, args) {
    const out = await dashboards.callTool(agent, name, args);
    analytics.track(agent, 'tool_called', { tool: name });   // after the call, so only names of real tools are counted
    return out;
  }

  async function withKey(request) {
    const agent = await agentOf(bearer(request), { oauth: false });
    if (!agent) throw new HttpError(401, `This agent key does not work: it is missing, mistyped or was removed. Don't try again: the person can make a new one at ${config.origin}/account.`);
    return arrive(agent);
  }

  return {
    async tool(request, name) {
      const agent = await withKey(request);
      const args = await readJson(request, LIMITS.body);
      try {
        return json({ result: await call(agent, name, args) });
      } catch (e) {
        throw e instanceof HttpError || e?.code ? e : new HttpError(400, e.message);   // what core says is written for agents
      }
    },
    async list(request) {
      const agent = await withKey(request);
      return json({ agent: agent.agent_name, level: agent.level, tools: core.toolsFor(agent.level).map((t) => ({ name: t.name, description: t.description, inputSchema: t.inputSchema, needs: levelFor(t) })) });
    },

    // MCP over streamable HTTP without sessions: every POST stands alone and is answered with JSON.
    async mcp(request) {
      const token = bearer(request);
      const agent = token && await agentOf(token, { oauth: true });
      if (!agent) {
        throw new HttpError(401, token ? 'This sign-in is no longer valid. Connect Golden Hour again.' : 'Sign in to Golden Hour to use these tools.', 'not_signed_in',
          { 'WWW-Authenticate': `Bearer resource_metadata="${metadataUrl}"${token ? ', error="invalid_token"' : ''}` });
      }
      if (request.method !== 'POST') throw new HttpError(405, 'This MCP server answers POST only: it keeps no sessions and opens no streams.', undefined, { Allow: 'POST' });
      await arrive(agent);
      const problem = (code, message) => json({ jsonrpc: '2.0', id: null, error: { code, message } }, 400);
      let body;
      try { body = JSON.parse(await readText(request, LIMITS.body)); } catch (e) { if (e instanceof HttpError) throw e; return problem(-32700, 'The body is not valid JSON'); }
      if (Array.isArray(body) && (!body.length || body.length > 20)) return problem(-32600, 'A batch may hold 1 to 20 messages');
      const answer = await core.answerMcp(body, { level: agent.level, call: (name, args) => call(agent, name, args) });
      return answer ? json(answer) : new Response(null, { status: 202 });
    },

    // Where MCP clients learn which sign-in server to use.
    resource: () => json({
      resource: config.mcpUrl, authorization_servers: [config.authUrl], scopes_supported: ['openid', 'offline_access'],
      bearer_methods_supported: ['header'], resource_name: 'Golden Hour', resource_documentation: `${config.origin}/support`,
    }, 200, { 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'public, max-age=300' }),
    authServer: async () => json(await auth.metadata(), 200, { 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'public, max-age=300' }),
  };
}
