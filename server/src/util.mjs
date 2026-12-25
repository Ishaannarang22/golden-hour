// Small helpers: errors with a status, tokens and hashes, reading bodies, escaping, logging.
import crypto from 'node:crypto';

// An error whose message is safe and useful to show to whoever called.
export class HttpError extends Error {
  constructor(status, message, code, headers = {}) {
    super(message);
    this.status = status;
    this.code = code || { 400: 'bad_request', 401: 'not_signed_in', 403: 'forbidden', 404: 'not_found', 405: 'method_not_allowed', 409: 'conflict', 413: 'too_large', 429: 'rate_limited' }[status] || 'error';
    this.headers = headers;
  }
}

export const sha256 = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
export const randomToken = (bytes = 32) => crypto.randomBytes(bytes).toString('base64url');
export const challengeOf = (verifier) => crypto.createHash('sha256').update(String(verifier)).digest('base64url');
// Compares hashes of both sides, so neither the time taken nor a length check says anything.
export const safeEqual = (a, b) => crypto.timingSafeEqual(crypto.createHash('sha256').update(String(a)).digest(), crypto.createHash('sha256').update(String(b)).digest());

export const isObject = (v) => v != null && typeof v === 'object' && !Array.isArray(v);
export const text = (v, max) => (v == null ? '' : clean(String(v)).slice(0, max).toWellFormed());

// Postgres refuses NUL characters and half emoji in JSON, and agents do send them.
const clean = (s) => s.replaceAll('\0', '').toWellFormed();
const BAD_JSON = /\\u0000|\\u[dD][89a-fA-F]/;
function cleaned(v) {
  if (typeof v === 'string') return clean(v);
  if (Array.isArray(v)) return v.map(cleaned);
  if (isObject(v)) return Object.fromEntries(Object.entries(v).map(([k, x]) => [clean(k), cleaned(x)]));
  return v;
}
export function toJson(value) {
  const s = JSON.stringify(value);
  return BAD_JSON.test(s) ? JSON.stringify(cleaned(value)) : s;
}

export function json(body, status = 200, headers = {}) {
  return new Response(body == null ? null : JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', ...headers } });
}

export async function readText(request, max) {
  const tooLarge = () => new HttpError(413, `That is too large. The limit here is ${max >= 1e6 ? `${max / 1e6} MB` : `${Math.round(max / 1000)} KB`}.`);
  if (Number(request.headers.get('content-length') || 0) > max) throw tooLarge();
  if (!request.body) return '';
  const chunks = [];
  let size = 0;
  for await (const chunk of request.body) {
    size += chunk.length;
    if (size > max) throw tooLarge();
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}
// The body as a JSON object. Asking for the JSON type keeps plain forms on other sites out.
export async function readJson(request, max = 16_000) {
  const raw = await readText(request, max);
  if (!raw.trim()) return {};
  if (!/^application\/json\b/i.test(request.headers.get('content-type') || '')) throw new HttpError(415, 'Send JSON, with Content-Type: application/json', 'bad_request');
  let body;
  try { body = JSON.parse(raw); } catch { throw new HttpError(400, 'The body is not valid JSON'); }
  if (!isObject(body)) throw new HttpError(400, 'The body must be a JSON object');
  return body;
}

const ENTITIES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const escapeHtml = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ENTITIES[c]);

export const bearer = (request) => /^Bearer\s+(\S+)$/i.exec(request.headers.get('authorization') || '')?.[1] || '';
export const ipOf = (request) => (request.headers.get('x-forwarded-for') || '').split(',')[0].trim() || 'unknown';   // set by Vercel, never by the caller

// Problems go to the log as a place and a kind, never with addresses, bodies, tokens or a person's data.
// Database messages can quote values, so only their code is kept.
export const describeError = (e) => (/^[0-9A-Z]{5}$/.test(e?.code || '') ? `database ${e.code}` : `${e?.name || 'Error'}: ${String(e?.message || '').slice(0, 200)}`);
export const log = (where, e) => { if (!process.env.NODE_TEST_CONTEXT) console.error(`[${where}] ${typeof e === 'string' ? e : describeError(e)}`); };
