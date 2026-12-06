// Worker entry. The OAuth provider serves discovery, /token and /register, checks the bearer token
// on /mcp, and hands every other request to auth.mjs's handleDefault.
//
// The provider's options depend on env (resourceMetadata names PUBLIC_ORIGIN + '/mcp'), so it is
// built on the first request and kept per PUBLIC_ORIGIN.
import { OAuthProvider } from '@cloudflare/workers-oauth-provider';
import { handleDefault, handleMcp } from './auth.mjs';

export { UserDash } from './user-dash.mjs';

const providers = new Map();

function providerFor(env) {
  const origin = new URL(env.PUBLIC_ORIGIN).origin;
  let provider = providers.get(origin);
  if (!provider) {
    provider = new OAuthProvider({
      apiRoute: '/mcp',
      apiHandler: { fetch: handleMcp },
      defaultHandler: { fetch: handleDefault },
      authorizeEndpoint: '/authorize',
      tokenEndpoint: '/token',
      clientRegistrationEndpoint: '/register',
      scopesSupported: ['dashboard'],
      resourceMetadata: { resource: `${origin}/mcp`, resource_name: 'Golden Hour' },
      refreshTokenTTL: 60 * 60 * 24 * 90,
    });
    providers.set(origin, provider);
  }
  return provider;
}

export default {
  fetch(request, env, ctx) {
    return providerFor(env).fetch(request, env, ctx);
  },
};
