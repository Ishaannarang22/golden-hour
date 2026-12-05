// Pure helpers for sign-in and sessions. No bindings, no imports: Node tests load this directly.

export const SYNC_PROTOCOL = 'golden-hour';
// The Worker tells the user's Durable Object which session opened a /sync socket in this header,
// so signing out can close that session's sockets. Any copy a client sends is replaced.
export const SESSION_HEADER = 'X-Golden-Hour-Session';
const TOKEN_PREFIX = 'token.';
const EXTENSION_ID = /^[a-p]{32}$/; // Chrome extension IDs are 32 letters from a to p

// EXTENSION_IDS is a comma-separated list.
export function extensionIds(value) {
  return String(value || '').split(',').map((s) => s.trim()).filter(Boolean);
}

export function allowedExtension(id, list) {
  return typeof id === 'string' && EXTENSION_ID.test(id) && Array.isArray(list) && list.includes(id);
}

// The extension ID behind an Origin header, or null when it is not an allowed extension.
export function extensionFromOrigin(origin, list) {
  const m = /^chrome-extension:\/\/([a-p]{32})$/.exec(origin || '');
  return m && allowedExtension(m[1], list) ? m[1] : null;
}

// Sec-WebSocket-Protocol from the extension: "golden-hour, token.<session token>".
export function parseSyncProtocols(header) {
  const offered = String(header || '').split(',').map((s) => s.trim()).filter(Boolean);
  const tokens = offered.filter((p) => p.startsWith(TOKEN_PREFIX)).map((p) => p.slice(TOKEN_PREFIX.length));
  const ok = offered.includes(SYNC_PROTOCOL) && tokens.length === 1 && tokens[0] !== '';
  return ok ? { ok: true, token: tokens[0] } : { ok: false, token: null };
}

export function bearerToken(header) {
  const m = /^Bearer\s+(\S+)$/i.exec(header || '');
  return m ? m[1] : null;
}

export async function hashToken(token) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

// 32 random bytes, base64url without padding.
export function randomToken() {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function googleAuthUrl({ clientId, redirectUri, state }) {
  const q = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: 'openid email profile',
    state,
    prompt: 'select_account',
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${q}`;
}

// Where chrome.identity.launchWebAuthFlow ends. Everything rides in the fragment, which is
// never sent to a server or kept in logs.
export function extensionRedirect(ext, fields) {
  return `https://${ext}.chromiumapp.org/cloud#${new URLSearchParams(fields)}`;
}

export function userDashName(props) {
  if (!props?.sub) throw new Error('No Google account on this request');
  return `google:${props.sub}`;
}
