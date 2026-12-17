// A whole day with a cloud agent, against a real bridge: the dashboard saves the person's wishes, the agent writes
// its routine, time passes (a restart with the saved times moved back), items come due, the agent shows a view,
// the person closes it, and the agent hears so. Then one round over MCP. The person's zone is fixed and the
// routine times are worked out from now, so it passes in any zone and at any time of day.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { startBridge, stopBridge, tempHome, freePort, readConfig } from './bridge-harness.mjs';

const ZONE = 'Asia/Kolkata';   // no daylight saving, a half-hour offset
const OFFSET = 5.5 * 3_600_000;
const MIN = 60_000;
const HOME = tempHome('gh-day-');
let PORT;
let BASE;
let bridge;
const json = { 'Content-Type': 'application/json' };

// The cloud agent: the agent key as a Bearer header, through a proxy, with no name of its own.
async function agent(name, body = {}) {
  const r = await fetch(`${BASE}/api/tools/${name}`, { method: 'POST', headers: { ...json, Authorization: `Bearer ${readConfig(HOME).agentKey}`, 'X-Forwarded-For': '203.0.113.7' }, body: JSON.stringify(body) });
  const out = await r.json();
  assert.equal(r.status, 200, `${name}: ${out.error}`);
  return out.result;
}
const checkIn = async () => JSON.parse(await agent('check_in'));
// The dashboard the bridge serves, on this computer.
const dashboard = (p, body) => fetch(BASE + p, { method: 'POST', headers: { ...json, Origin: BASE }, body: JSON.stringify(body) });
const op = (o) => dashboard('/api/ops', { op: o });
// A daily cron for the minute the person's wall clock showed at `ms`.
const dailyAt = (ms) => { const w = new Date(ms + OFFSET); return `${w.getUTCMinutes()} ${w.getUTCHours()} * * *`; };

// The dashboard's live stream: every state it receives, and a wait for one that matches.
function openStream() {
  const ctrl = new AbortController();
  const states = [];
  let wake = () => {};
  const done = fetch(`${BASE}/api/stream`, { signal: ctrl.signal }).then(async (res) => {
    let buf = '';
    for await (const chunk of res.body) {
      buf += Buffer.from(chunk).toString('utf8');
      let i;
      while ((i = buf.indexOf('\n\n')) >= 0) {
        const msg = buf.slice(0, i);
        buf = buf.slice(i + 2);
        const m = msg.match(/^event: state\ndata: (.*)$/s);
        if (m) { states.push(JSON.parse(m[1])); wake(); }
      }
    }
  }).catch(() => {});
  return {
    async until(pred) {
      for (let t = Date.now(); Date.now() - t < 5000;) {
        const hit = states.find(pred);
        if (hit) return hit;
        await new Promise((r) => { wake = r; setTimeout(r, 100); });
      }
      throw new Error('the dashboard never received that state');
    },
    close: () => { ctrl.abort(); return done; },
  };
}

before(async () => {
  PORT = await freePort();
  BASE = `http://127.0.0.1:${PORT}`;
  bridge = await startBridge(PORT, HOME);
});
after(async () => { await stopBridge(bridge); fs.rmSync(HOME, { recursive: true, force: true }); });

test('a full day: wishes, routine, due items, a view the person closes, then MCP', async () => {
  // Morning: the dashboard reports the person's zone and saves their wishes from onboarding.
  assert.equal((await dashboard('/api/presence', { timeZone: ZONE })).status, 204);
  const wishes = 'A morning update when I start, my work board during the day, and a wrap-up at 6.';
  assert.equal((await op({ type: 'wishes.set', text: wishes })).status, 200);

  // First check-in: no routine yet, so the agent is asked to write one from the wishes.
  let c = await checkIn();
  assert.equal(c.now.timeZone, ZONE);
  assert.equal(c.now.local, new Date(Date.parse(c.now.iso) + OFFSET).toISOString().slice(0, 16).replace('T', ' '));
  assert.deepEqual([c.wishes.text, c.wishes.changed], [wishes, true]);
  assert.deepEqual([c.routine, c.due], [[], []]);
  assert.match(c.note, /set_routine/);

  // The routine: one item that came due ten minutes ago, one three hours ago, one later today.
  const start = Date.now();
  const items = [
    { id: 'board', when: dailyAt(start - 10 * MIN), what: 'Work board next to my top three during work hours.' },
    { id: 'morning', when: dailyAt(start - 180 * MIN), what: 'Morning update: meetings, top three and anything urgent, alone on screen.' },
    { id: 'wrap', when: dailyAt(start + 6 * 60 * MIN), what: 'Evening wrap-up.' },
  ];
  assert.match(await agent('set_routine', { items }), /Routine saved with 3 items/);
  let state = await (await fetch(`${BASE}/api/state`)).json();
  assert.equal(state.routine.owner, 'Your agent');
  assert.deepEqual(state.routine.items.map((i) => [i.id, i.enabled]), [['board', true], ['morning', true], ['wrap', true]]);

  // Time passes: the bridge restarts with the routine written hours ago.
  await stopBridge(bridge);
  const file = path.join(HOME, 'state.json');
  const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
  const back = { board: 20 * MIN, morning: 240 * MIN, wrap: 240 * MIN };
  for (const it of saved.routine.items) it.createdAt -= back[it.id];
  fs.writeFileSync(file, JSON.stringify(saved));
  bridge = await startBridge(PORT, HOME);
  const stream = openStream();
  await stream.until((s) => s.routine.owner === 'Your agent');

  // The next check-in hands out both due items once, the older one marked late. The wishes haven't changed.
  c = await checkIn();
  assert.equal(c.wishes.changed, false);
  assert.deepEqual(c.due.map((d) => [d.id, d.late]), [['board', false], ['morning', true]]);
  assert.equal(c.view, null);
  assert.deepEqual(c.events, []);

  // The agent shows the morning: a note, a board and a table, side by side.
  await agent('put_card', { card: { id: 'brief', title: 'Good morning, Sam', kind: 'text', text: 'Two meetings, nothing urgent.' } });
  await agent('put_card', { card: { id: 'work', title: 'Work', kind: 'board', columns: [
    { id: 'todo', title: 'Not started', items: [{ id: 'deck', text: 'Finish the deck' }] },
    { id: 'doing', title: 'In progress', items: [{ id: 'review', text: 'Review the launch plan', sub: 'Due Friday' }] },
    { id: 'done', title: 'Done', items: [] },
  ] } });
  await agent('put_card', { card: { id: 'meetings', title: 'Meetings', kind: 'table', columns: ['Time', 'What'], rows: [['10:00', 'Design review'], ['14:30', '<b>1:1</b> with Alex']] } });
  assert.match(await agent('show_view', { id: 'am', title: 'Morning', layout: 'columns', cards: ['brief', 'work', 'meetings'], keep: ['clock', 'weather'], minutes: 90 }), /Showing view "Morning" \(columns, 3 cards\)/);

  // The dashboard receives the view and its cards, the table cells as plain text.
  const shown = await stream.until((s) => s.view?.id === 'am');
  assert.deepEqual([shown.view.layout, shown.view.cards, shown.view.keep, shown.view.agent], ['columns', ['brief', 'work', 'meetings'], ['clock', 'weather'], 'Your agent']);
  assert.deepEqual(shown.cards.map((x) => x.kind), ['text', 'board', 'table']);
  assert.equal(shown.cards[2].rows[1][1], '<b>1:1</b> with Alex');

  // The person picks a board item, then goes back to their dashboard.
  await op({ type: 'card.event', eventType: 'click', cardId: 'work', columnId: 'todo', itemId: 'deck' });
  await op({ type: 'view.end', viewId: 'am', startedAt: shown.view.startedAt });
  await stream.until((s) => s.view === null && s.cards.length === 3);

  // The agent hears both on its next check-in, and nothing is due a second time.
  c = await checkIn();
  assert.deepEqual(c.due, []);
  assert.equal(c.view, null);
  assert.deepEqual(c.events.map((e) => [e.type, e.cardId, e.columnId, e.itemId]), [['click', 'work', 'todo', 'deck'], ['view-ended', undefined, undefined, undefined]]);
  assert.deepEqual([c.events[1].viewId, c.events[1].by], ['am', 'person']);
  assert.deepEqual((await checkIn()).events, [], 'events are handed out once');
  await stream.close();

  // One round over MCP, as a connector does: the token in the path, through a proxy.
  const mcp = async (method, params, sid) => {
    const r = await fetch(`${BASE}/mcp/${readConfig(HOME).token}`, { method: 'POST', headers: { ...json, 'X-Forwarded-For': '203.0.113.8', ...(sid ? { 'Mcp-Session-Id': sid } : {}) }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
    assert.equal(r.status, 200);
    return { sid: r.headers.get('mcp-session-id'), result: (await r.json()).result };
  };
  const call = async (name, args, sid) => {
    const { result } = await mcp('tools/call', { name, arguments: args }, sid);
    assert.ok(!result.isError, result.content[0].text);
    return result.content[0].text;
  };
  const { sid } = await mcp('initialize', { protocolVersion: '2025-06-18', clientInfo: { name: 'claude-ai' }, capabilities: {} });
  const other = JSON.parse(await call('check_in', {}, sid));
  assert.deepEqual(other.due, [], 'only the keeper gets due items');
  assert.match(other.note, /Your agent keeps this routine/);
  await call('put_card', { card: { id: 'focus', title: 'One thing', kind: 'stat', value: '3', label: 'reviews left' } }, sid);
  assert.match(await call('show_view', { id: 'focus', layout: 'single', cards: ['focus'], minutes: 30 }, sid), /Showing view/);
  state = await (await fetch(`${BASE}/api/state`)).json();
  assert.deepEqual([state.view.id, state.view.agent, state.cards.find((x) => x.id === 'focus').agent], ['focus', 'Claude', 'Claude']);
  assert.equal(await call('clear_view', {}, sid), 'The view ended. The usual dashboard is back.');
  assert.equal((await (await fetch(`${BASE}/api/state`)).json()).view, null);
  assert.deepEqual(JSON.parse(await call('check_in', {}, sid)).events, [], 'ending your own view sends no event');
});
