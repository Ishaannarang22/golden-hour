// Rate limits, counted per window in the database. Buckets are hashed: no address or email is kept.
import { RATES } from './config.mjs';
import { HttpError, sha256 } from './util.mjs';

export async function limit(db, kind, who, message = 'Too many requests. Wait a moment and try again.') {
  const [max, seconds] = RATES[kind];
  const { rows: [r] } = await db.query(
    `insert into rate_limits (bucket, count, resets_at) values ($1, 1, now() + $2 * interval '1 second')
     on conflict (bucket) do update set
       count = case when rate_limits.resets_at <= now() then 1 else rate_limits.count + 1 end,
       resets_at = case when rate_limits.resets_at <= now() then excluded.resets_at else rate_limits.resets_at end
     returning count, greatest(1, ceil(extract(epoch from resets_at - now())))::int as wait`,
    [sha256(`${kind}:${who}`), seconds],
  );
  if (r.count > max) throw new HttpError(429, message, 'rate_limited', { 'Retry-After': String(r.wait) });
}

// Every bucket that is about one person, so deleting an account can clear them too.
export const bucketsOf = ({ id, email }) => Object.keys(RATES).flatMap((kind) => [id, email.toLowerCase()].map((who) => sha256(`${kind}:${who}`)));

// A rough cap per address in this instance's memory, before any database work.
export function floodGate(perMinute = 900) {
  let start = 0;
  let counts = new Map();
  return (ip, now = Date.now()) => {
    if (now - start > 60_000) { start = now; counts = new Map(); }
    const n = (counts.get(ip) || 0) + 1;
    counts.set(ip, n);
    if (n > perMinute) throw new HttpError(429, 'Too many requests. Wait a minute and try again.', 'rate_limited', { 'Retry-After': '60' });
  };
}
