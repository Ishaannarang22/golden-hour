// One person's dashboard in the database: syncing it with their tabs, and running tools on it for their agents.
// Every change is one transaction that locks that person's row, so tabs and agents take turns and nothing is lost.
import * as core from './adapter.mjs';
import { LIMITS } from './config.mjs';
import { isReadOnly } from './permissions.mjs';
import { cleanPresence } from './shapes.mjs';
import { HttpError, isObject, text, toJson } from './util.mjs';

const OPEN = "interval '60 seconds'";       // a tab that asked within this time is open
const TAB_ID = /^[\w-]{1,64}$/;
const FULL = 'Your dashboard is full (2 MB). Remove some notes, finished tasks or cards first.';

const cleanEvent = (e) => {
  const start = Number(e?.start), end = Number(e?.end);
  if (!isObject(e) || !Number.isFinite(start) || !Number.isFinite(end)) return [];
  const link = text(e.link, 500);
  return [{ title: text(e.title, 300), start, end, allDay: !!e.allDay, location: text(e.location, 300), link: /^https:\/\//.test(link) ? link : '', calendar: text(e.calendar, 100) }];
};

export function createDashboards({ db, config, stops }) {
  // What core asks of its host, for one person. `now.dirty` notes a change; the caller stores it once at the end.
  function host(q, userId, state, now) {
    let tabs;
    const tabsOpen = () => (tabs ??= q.query(`select count(*)::int as n from tabs where user_id = $1 and seen_at > now() - ${OPEN}`, [userId]).then((r) => r.rows[0].n));
    return {
      ...core.context, state,
      commit() { now.dirty = true; },
      tabsOpen,
      async command(cmd) {
        const n = await tabsOpen();
        if (n) {
          await q.query(
            `with next as (update dashboards set cmd_seq = cmd_seq + 1 where user_id = $1 returning cmd_seq)
             insert into commands (user_id, seq, cmd, expires_at) select $1, cmd_seq, $2::jsonb, now() + interval '${LIMITS.commandSeconds} seconds' from next`,
            [userId, toJson(cmd)],
          );
        }
        return n;
      },
      async presence() {
        const { rows: [r] } = await q.query(
          `select (select jsonb_build_object('presence', presence, 'at', extract(epoch from seen_at) * 1000) from tabs where user_id = $1 and presence is not null order by seen_at desc limit 1) as tab, layout, layout_at from snapshots where user_id = $1`,
          [userId],
        );
        const layout = r?.layout ? { values: r.layout, at: new Date(r.layout_at).getTime() } : null;
        return r?.tab ? { ...r.tab.presence, at: r.tab.at, layout } : layout && { at: 0, layout };
      },
      async calendar(days) {
        const { rows: [r] } = await q.query('select calendar from snapshots where user_id = $1', [userId]);
        const until = Date.now() + Math.min(Math.max(Number(days) || 7, 1), 60) * 86_400_000;
        return r?.calendar ? r.calendar.filter((e) => e.start < until) : null;
      },
    };
  }

  // Locks the dashboard, does what is due, then `work(ctx, now, q)`, then stores it all if anything changed.
  // `grows`: refuse a change that makes a full dashboard larger. Timed work is always kept, or it would run again forever.
  async function change(userId, work, { grows = true } = {}) {
    return db.tx(async (q) => {
      const { rows: [row] } = await q.query('select state, rev from dashboards where user_id = $1 for update', [userId]);
      if (!row) throw new HttpError(401, 'This account no longer exists.');
      const state = core.ensure(row.state);
      const now = { dirty: false };
      const ctx = host(q, userId, state, now);
      await core.runDue(ctx);
      const before = grows ? Buffer.byteLength(JSON.stringify(state)) : 0;
      const out = await work?.(ctx, now, q);
      let { rev } = row;
      const next = core.nextDue(state);
      if (now.dirty) {
        const saved = toJson(state);
        const size = Buffer.byteLength(saved);
        if (grows && size > LIMITS.state && size > before) throw new HttpError(413, FULL, 'dashboard_full');
        ({ rows: [{ rev }] } = await q.query('update dashboards set state = $2::jsonb, rev = rev + 1, next_run = $3, updated_at = now() where user_id = $1 returning rev', [userId, saved, next]));
      } else {
        await q.query('update dashboards set next_run = $2 where user_id = $1 and next_run is distinct from $2::timestamptz', [userId, next]);
      }
      return { out, rev, state };
    });
  }

  async function commandsAfter(userId, seq) {
    const { rows } = await db.query('select seq, cmd from commands where user_id = $1 and seq > $2 and expires_at > now() order by seq', [userId, seq]);
    return rows.map((r) => ({ seq: r.seq, ...r.cmd }));
  }

  // Notes that a tab is open. Its time zone counts when the tab is new or has moved, so the last one opened wins.
  async function seeTab(q, userId, tab, { timeZone = '', presence }) {
    await q.query(
      `insert into tabs (user_id, tab_id, time_zone, presence) values ($1, $2, $3, $4::jsonb)
       on conflict (user_id, tab_id) do update set seen_at = now(), time_zone = case when excluded.time_zone = '' then tabs.time_zone else excluded.time_zone end, presence = coalesce(excluded.presence, tabs.presence)`,
      [userId, tab, timeZone, presence ? toJson(presence) : null],
    );
  }
  async function useZone(userId, timeZone) {
    await change(userId, async (ctx, now, q) => {
      if (core.setTimeZone(ctx.state, timeZone)) now.dirty = true;
      await q.query('update users set time_zone = $2 where id = $1 and time_zone <> $2', [userId, timeZone]);
    }, { grows: false });
  }

  const tabOf = (v) => { if (v && !TAB_ID.test(v)) throw new HttpError(400, 'tab must be up to 64 letters, digits, - or _'); return v || ''; };
  const zoneOf = (v) => (v && core.isTimeZone(v) ? v : '');

  // The answer every tab gets: what changed since `rev`, commands since `seq`, and when to ask again.
  // Without a seq (a tab that just opened) old commands are skipped, not run late.
  async function answer(userId, { rev, seq, tab }) {
    const { rows: [d] } = await db.query(
      `select d.rev, d.cmd_seq, d.next_run <= now() as due, d.agent_at > now() - interval '2 minutes' as busy,
         case when d.rev is distinct from $2::int then d.state end as state,
         t.time_zone as tab_zone, t.seen_at < now() - interval '25 seconds' as tab_stale
       from dashboards d left join tabs t on t.user_id = d.user_id and t.tab_id = $3 where d.user_id = $1`,
      [userId, rev, tab],
    );
    if (!d) throw new HttpError(401, 'This account no longer exists.');
    return d;
  }
  async function reply(userId, d, { rev, seq }) {
    const changed = d.rev !== rev;
    return {
      changed, rev: d.rev, seq: d.cmd_seq,
      ...(changed ? core.forTabs(core.ensure(d.state)) : {}),
      commands: seq != null && seq < d.cmd_seq ? await commandsAfter(userId, seq) : [],
      poll: { visible: d.busy ? config.pollFastMs : config.pollMs, hidden: 0 },
      time: Date.now(),
    };
  }

  return {
    async sync(userId, input) {
      const at = { rev: input.rev, seq: input.seq, tab: tabOf(input.tab) };
      const zone = zoneOf(input.timeZone);
      let d = await answer(userId, at);
      const moved = !!zone && !!at.tab && d.tab_zone !== zone;
      if (at.tab && (d.tab_zone == null || d.tab_stale || moved)) await seeTab(db, userId, at.tab, { timeZone: zone });
      if (moved) await useZone(userId, zone);
      else if (d.due) await change(userId, null, { grows: false });
      if (moved || d.due) d = await answer(userId, at);
      return reply(userId, d, at);
    },

    // Applies a tab's changes once each, however often they are sent, and answers like sync.
    async applyOps(userId, input) {
      const at = { rev: input.rev, seq: input.seq, tab: tabOf(input.tab) };
      const list = input.ops ?? [];
      if (!Array.isArray(list) || list.length > LIMITS.ops) throw new HttpError(400, `ops must be an array of up to ${LIMITS.ops}`);
      for (const o of list) if (!isObject(o) || !TAB_ID.test(o.opId || '')) throw new HttpError(400, 'Every op needs an opId of up to 64 letters, digits, - or _');
      const zone = zoneOf(input.timeZone);
      const before = await answer(userId, { ...at, rev: null });
      let presence = null;
      if (input.presence != null) try { presence = cleanPresence(input.presence); } catch (e) { throw new HttpError(400, e.message); }
      if (at.tab) await seeTab(db, userId, at.tab, { timeZone: zone, presence });
      if (zone && at.tab && before.tab_zone !== zone) await useZone(userId, zone);
      await this.snapshot(userId, input);

      const results = [];
      if (list.length) {
        await change(userId, async (ctx, now, q) => {
          const oldest = Date.now() - LIMITS.opDays * 86_400_000;
          const { rows } = await q.query(
            'insert into applied_ops (user_id, op_id) select $1, x from unnest($2::text[]) as x on conflict do nothing returning op_id',
            [userId, [...new Set(list.map((o) => o.opId))]],
          );
          const fresh = new Set(rows.map((r) => r.op_id));
          let applied = 0;
          for (const { opId, at: made, op } of list) {
            if (!fresh.delete(opId)) { results.push({ opId, status: 'duplicate' }); continue; }
            try {
              if (Number(made) < oldest) throw new Error(`This change is over ${LIMITS.opDays} days old`);
              core.applyOp(ctx.state, op);
              applied += 1;
              results.push({ opId, status: 'applied' });
            } catch (e) { results.push({ opId, status: 'rejected', error: e.message }); }
          }
          if (applied) await core.commitOps(ctx);
        });
      }
      return { ...await reply(userId, await answer(userId, at), at), results };
    },

    // The calendar and layout a tab sees, kept for agents to read. Only the newest of each is stored.
    async snapshot(userId, { calendar, layout }) {
      if (calendar !== undefined) {
        if (calendar !== null && !Array.isArray(calendar?.events)) throw new HttpError(400, 'calendar must be { events: [] }, or null when none is connected');
        const events = calendar && calendar.events.slice(0, LIMITS.calendarEvents).flatMap(cleanEvent).sort((a, b) => a.start - b.start);
        await db.query('update snapshots set calendar = $2::jsonb, calendar_at = now() where user_id = $1', [userId, events && toJson(events)]);
      }
      if (layout !== undefined) {
        if (!isObject(layout) || toJson(layout).length > 20_000) throw new HttpError(400, 'layout must be an object of setting names and values');
        await db.query('update snapshots set layout = $2::jsonb, layout_at = now() where user_id = $1', [userId, toJson(layout)]);
      }
    },

    async importData(userId, { mode, data }) {
      await change(userId, async (ctx) => { core.importData(ctx.state, mode, data); await core.commitOps(ctx); });
      return reply(userId, await answer(userId, { rev: null, seq: null, tab: '' }), { rev: null, seq: null });
    },

    // Runs one tool for an agent. Reading takes no lock, unless something is due first. Only reading gets ctx.stops, which
    // asks an agency's own server, so that never happens with a row locked or a connection held.
    async callTool(agent, name, args) {
      const tool = core.allowedTool(name, args, { level: agent.level, origin: config.origin });
      const who = { agent: agent.agent_name, source: core.sourceFor(agent.agent_name) };
      const { rows: [d] } = await db.query(`select next_run <= now() as due, agent_at is null or agent_at < now() - interval '30 seconds' as quiet from dashboards where user_id = $1`, [agent.id]);
      if (d?.quiet) await db.query('update dashboards set agent_at = now() where user_id = $1', [agent.id]);
      if (!isReadOnly(tool)) return (await change(agent.id, (ctx) => core.callTool(name, args, { ...ctx, ...who }))).out;
      if (d?.due) await change(agent.id, null, { grows: false });
      const { rows: [row] } = await db.query('select state from dashboards where user_id = $1', [agent.id]);
      if (!row) throw new HttpError(401, 'This account no longer exists.');
      return core.callTool(name, args, { ...host(db, agent.id, core.ensure(row.state), {}), stops, ...who });
    },
  };
}
