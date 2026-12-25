// Settings from the environment, and the limits, all in one place.

export const LIMITS = {
  state: 2_000_000,          // characters of JSON one dashboard may hold
  body: 1_000_000,           // most requests with content: ops, tool calls
  importBody: 2_500_000,
  ops: 200,                  // ops in one request
  opDays: 60,                // how long a replayed op is recognized
  calendarEvents: 200,
  commandSeconds: 120,
  sessionDays: 60,           // a browser stays signed in this long after it was last used
  sessions: 20,
  agents: 20,
};

// Requests per window. Counted in the database, so every instance agrees.
export const RATES = {
  signInIp: [20, 600],       // codes and sign-in attempts from one address in 10 minutes
  signInEmail: [5, 600],     // codes sent to one email address in 10 minutes
  exchange: [30, 600],
  tools: [120, 60],          // tool calls per person a minute, all agents together
  writes: [240, 60],         // op batches and account changes per person a minute
  export: [10, 3600],
  events: [60, 60],
  calendar: [60, 600],       // calendar links read for one person in 10 minutes
};

const list = (v) => String(v || '').split(',').map((s) => s.trim()).filter(Boolean);

export function readConfig(env = process.env) {
  const origin = new URL(env.PUBLIC_ORIGIN || 'http://localhost:8787').origin;
  return {
    origin,
    mcpUrl: `${origin}/mcp`,
    authUrl: String(env.NEON_AUTH_BASE_URL || '').replace(/\/+$/, ''),
    extensionIds: list(env.EXTENSION_IDS).filter((id) => /^[a-p]{32}$/.test(id)),
    resendKey: env.RESEND_API_KEY || '',
    emailFrom: env.EMAIL_FROM || '',
    posthogKey: env.POSTHOG_KEY || '',
    posthogHost: String(env.POSTHOG_HOST || 'https://us.i.posthog.com').replace(/\/+$/, ''),
    cronSecret: env.CRON_SECRET || '',
    // How often a visible tab asks for changes: normally, and for two minutes after an agent did something.
    pollMs: Math.max(5000, Number(env.POLL_MS) || 15_000),
    pollFastMs: Math.max(1000, Number(env.POLL_FAST_MS) || 3000),
  };
}
