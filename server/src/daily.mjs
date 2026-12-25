// The one daily job: emails people turned on, and clearing out what has expired. Vercel calls it with CRON_SECRET.
import * as core from './adapter.mjs';
import { LIMITS } from './config.mjs';
import { morningEmail, weeklyEmail } from './email.mjs';

const DAY = 86_400_000;
const BUDGET = 45_000;    // stop before the function's own limit
const GAP = 200;          // between emails, well under Resend's ten requests a second

export function createDaily({ db, mailer, config }) {
  const unsubscribe = (token, kind) => `${config.origin}/unsubscribe?${new URLSearchParams({ t: token, k: kind })}`;

  async function purge() {
    await db.query('delete from sessions where expires_at < now()');
    await db.query('delete from sign_in_codes where expires_at < now()');
    await db.query('delete from commands where expires_at < now()');
    await db.query('delete from rate_limits where resets_at < now()');
    await db.query(`delete from tabs where seen_at < now() - interval '2 days'`);
    await db.query(`delete from applied_ops where at < now() - interval '${LIMITS.opDays + 5} days'`);
    await db.query(`delete from agent_keys where revoked_at < now() - interval '30 days'`);
  }

  // One kind of email to everyone who asked for it and hasn't had today's. The claim comes first, so a repeated
  // or overlapping run never sends twice.
  async function send(kind, write, { now, until }) {
    let sent = 0;
    while (Date.now() < until) {
      const { rows: [p] } = await db.query(
        `with next as (select user_id from email_prefs where ${kind} and (${kind}_sent is null or ${kind}_sent < $1::date) order by ${kind}_sent nulls first limit 1 for update skip locked)
         update email_prefs e set ${kind}_sent = $1::date from next, users u, dashboards d, snapshots s
         where e.user_id = next.user_id and u.id = e.user_id and d.user_id = e.user_id and s.user_id = e.user_id
         returning u.id, u.email, u.name, e.token, d.state, s.calendar`,
        [new Date(now).toISOString().slice(0, 10)],
      );
      if (!p) break;
      const state = core.ensure(p.state);
      const email = write({ name: p.name, state, events: p.calendar || [], timeZone: state.timeZone || 'UTC', dayOf: (ms) => core.localDate(ms, state.timeZone || 'UTC'), origin: config.origin, unsubscribe: unsubscribe(p.token, kind) });
      if (!email) continue;
      if (await mailer.send({ to: p.email, ...email })) sent += 1;
      await new Promise((r) => { setTimeout(r, mailer.gap ?? GAP); });
    }
    return sent;
  }

  return async function daily(now = Date.now()) {
    await purge();
    if (!mailer.on) return { morning: 0, weekly: 0 };
    const until = Date.now() + BUDGET;
    // One run serves every time zone, so where it is already evening the summary is for tomorrow.
    const morning = await send('morning', (p) => morningEmail({ ...p, day: p.dayOf(now + 6 * 3_600_000) }), { now, until });
    const monday = new Date(now).getUTCDay() === 1;
    const weekly = monday ? await send('weekly', (p) => weeklyEmail({ ...p, days: [7, 6, 5, 4, 3, 2, 1].map((n) => new Date(Date.parse(p.dayOf(now)) - n * DAY).toISOString().slice(0, 10)) }), { now, until }) : 0;
    return { morning, weekly };
  };
}
