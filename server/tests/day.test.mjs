// A whole day with one agent, through the real server: the person says what they want, the agent writes its routine,
// time passes, items come due, the agent fills the screen, the person answers, and another agent looks in over MCP.
// The person's zone is fixed and the times are worked out from now, so it passes in any zone and at any time of day.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { op, start } from './harness.mjs';

const ZONE = 'Asia/Kolkata';   // no daylight saving, a half-hour offset
const OFFSET = 5.5 * 3_600_000;
const MIN = 60_000;
let s, sam, key;
before(async () => { s = await start(); sam = await s.signIn('sam@example.com'); key = (await s.agent(sam, 'full', 'Dot')).key; });
after(() => s.close());

const agent = async (name, args) => {
  const res = await s.tool(key, name, args);
  assert.equal(res.status, 200, `${name}: ${res.body.error}`);
  return res.body.result;
};
const checkIn = async () => JSON.parse(await agent('check_in'));
const did = async (type, fields) => assert.equal((await s.sendOps(sam, [op(type, fields)])).body.results[0].status, 'applied', type);
const screen = async () => (await s.sync(sam, { tab: 'one', tz: ZONE })).body.state;
// A daily cron for the minute the person's wall clock showed at `ms`.
const dailyAt = (ms) => { const w = new Date(ms + OFFSET); return `${w.getUTCMinutes()} ${w.getUTCHours()} * * *`; };

test('a full day: wishes, a routine, due items, a view the person closes, and a second agent', async () => {
  // Morning: the first tab reports the person's zone, and setup saves their wishes.
  await screen();
  const wishes = 'A morning update when I start, my work board during the day, and a wrap-up at 6.';
  await did('wishes.set', { text: wishes });

  // First check-in: no routine yet, so the agent is asked to write one from the wishes.
  let c = await checkIn();
  assert.equal(c.now.timeZone, ZONE);
  assert.equal(c.now.local, new Date(Date.parse(c.now.iso) + OFFSET).toISOString().slice(0, 16).replace('T', ' '));
  assert.deepEqual([c.wishes.text, c.wishes.changed, c.routine, c.due], [wishes, true, [], []]);
  assert.match(c.note, /set_routine/);

  // The routine: one item that came due ten minutes ago, one three hours ago, one later today.
  const now = Date.now();
  assert.match(await agent('set_routine', { items: [
    { id: 'board', when: dailyAt(now - 10 * MIN), what: 'Work board next to my top three during work hours.' },
    { id: 'morning', when: dailyAt(now - 180 * MIN), what: 'Morning update: meetings, top three and anything urgent, alone on screen.' },
    { id: 'wrap', when: dailyAt(now + 6 * 60 * MIN), what: 'Evening wrap-up.' },
  ] }), /Routine saved with 3 items/);
  let state = await screen();
  assert.deepEqual([state.routine.owner, state.routine.items.map((i) => [i.id, i.enabled])], ['Dot', [['board', true], ['morning', true], ['wrap', true]]]);

  // Time passes: the routine was written hours ago.
  const { rows: [d] } = await s.db.query('select state from dashboards where user_id = $1', [sam.id]);
  const back = { board: 20 * MIN, morning: 240 * MIN, wrap: 240 * MIN };
  for (const it of d.state.routine.items) it.createdAt -= back[it.id];
  await s.db.query('update dashboards set state = $2::jsonb where user_id = $1', [sam.id, JSON.stringify(d.state)]);

  // The next check-in hands out both due items once, the older one marked late. The wishes haven't changed.
  c = await checkIn();
  assert.deepEqual([c.wishes.changed, c.view, c.events], [false, null, []]);
  assert.deepEqual(c.due.map((x) => [x.id, x.late]), [['board', false], ['morning', true]]);

  // The agent shows the morning: an interface of its own, a board under another name, and a table, side by side.
  await agent('save_design', { id: 'first-light', description: 'The morning as one line', shape: { meetings: 'number' }, sample: { meetings: 2 }, html: '<p>Two meetings</p>' });
  await agent('put_card', { card: { id: 'brief', design: 'first-light', data: { meetings: 2 } } });
  await agent('put_card', { card: { id: 'work', title: 'Work', kind: 'board', agent: 'Morning crew', columns: [
    { id: 'todo', title: 'Not started', items: [{ id: 'deck', text: 'Finish the deck' }] }, { id: 'done', title: 'Done', items: [] },
  ] } });
  await agent('put_card', { card: { id: 'meetings', title: 'Meetings', kind: 'table', columns: ['Time', 'What'], rows: [['10:00', 'Design review'], ['14:30', '<b>1:1</b> with Alex']] } });
  assert.match(await agent('show_view', { id: 'am', title: 'Morning', layout: 'columns', cards: ['brief', 'work', 'meetings'], keep: ['clock', 'weather'], minutes: 90 }), /Showing view "Morning" \(columns, 3 cards\)/);

  // The tab gets the view, the design and the cards, the table cells as plain text.
  state = await screen();
  assert.deepEqual([state.view.id, state.view.layout, state.view.cards, state.view.keep, state.view.agent], ['am', 'columns', ['brief', 'work', 'meetings'], ['clock', 'weather'], 'Dot']);
  assert.equal(state.designs.find((x) => x.id === 'first-light').html, '<p>Two meetings</p>');
  assert.deepEqual([state.cards[1].agent, state.cards[2].rows[1][1]], ['Morning crew', '<b>1:1</b> with Alex']);
  await did('card.report', { cardId: 'brief', of: state.cards[0].updatedAt, report: { width: 400, height: 90, text: 'Two meetings', problems: [] } });
  assert.equal(JSON.parse(await agent('list_cards'))[0].onScreen.text, 'Two meetings', 'and tells the agent how its design came out');

  // The person picks a board item, then goes back to their dashboard.
  await did('card.event', { eventType: 'click', cardId: 'work', columnId: 'todo', itemId: 'deck' });
  await did('view.end', { viewId: 'am', startedAt: state.view.startedAt });
  state = await screen();
  assert.deepEqual([state.view, state.cards.length], [null, 3]);

  // The agent hears both on its next check-in, whatever name the board showed, and nothing is due a second time.
  c = await checkIn();
  assert.deepEqual([c.due, c.view], [[], null]);
  assert.deepEqual(c.events.map((e) => [e.type, e.cardId, e.columnId, e.itemId, e.viewId, e.by]), [['click', 'work', 'todo', 'deck', undefined, undefined], ['view-ended', undefined, undefined, undefined, 'am', 'person']]);
  assert.deepEqual((await checkIn()).events, [], 'events are handed out once');

  // Another agent, over MCP, puts a card and shows it in one batch, in order.
  const other = (await s.agent(sam, 'show', 'Claude')).key;
  const call = (id, name, args = {}) => ({ jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: args } });
  const batch = async (...calls) => (await s.call('POST', '/mcp', { token: other, body: calls })).body.map((m) => { assert.ok(!m.result.isError, m.result.content[0].text); return [m.id, m.result.content[0].text]; });
  const [[, theirs]] = await batch(call(1, 'check_in'));
  assert.deepEqual(JSON.parse(theirs).due, [], 'only the keeper gets due items');
  assert.match(JSON.parse(theirs).note, /Dot keeps this routine/);
  const [first, second] = await batch(call('a', 'put_card', { card: { id: 'focus', title: 'One thing', kind: 'stat', value: '3', label: 'reviews left' } }), call('b', 'show_view', { id: 'focus', layout: 'single', cards: ['focus'], minutes: 30 }));
  assert.deepEqual([first[0], second[0]], ['a', 'b']);
  assert.match(second[1], /^Showing view/);
  state = await screen();
  assert.deepEqual([state.view.id, state.view.agent, state.cards.find((x) => x.id === 'focus').agent], ['focus', 'Claude', 'Claude']);
  assert.deepEqual(await batch(call(3, 'clear_view'), call(4, 'get_events')), [[3, 'The view ended. The usual dashboard is back.'], [4, 'No new events.']]);
  assert.equal((await screen()).view, null);
});

test('the hand-over message: every command in it runs as it is, and does what it says', async () => {
  const kai = await s.signIn('kai@example.com');
  const { prompt } = await s.agent(kai, 'full', 'Dot');
  const curls = prompt.split('\n').filter((l) => l.startsWith('curl '));
  assert.equal(curls.length, 9);
  for (const line of curls) {
    // What the shell makes of it: single-quoted words, with '\'' for a quote inside one.
    const words = [...line.matchAll(/(?:'[^']*'|\\'|[^\s'\\])+/g)].map(([w]) => w.replace(/'([^']*)'|\\(')/g, (_, a, b) => b ?? a));
    const at = (flag) => words.flatMap((w, i) => (w === flag ? [words[i + 1]] : []));
    const url = new URL(words.find((w) => w.startsWith('https:')));
    assert.equal(url.origin, s.config.origin);
    const res = await s.call(at('-X')[0], url.pathname, { raw: at('-d')[0], headers: Object.fromEntries(at('-H').map((h) => h.split(/: (.*)/).slice(0, 2))) });
    assert.ok(res.status === 200 && res.body.result, `${url.pathname}: ${res.text}`);
  }
  const { state } = (await s.sync(kai)).body;
  assert.deepEqual([state.routine.owner, state.routine.items.map((x) => x.id)], ['Dot', ['morning']]);
  assert.deepEqual([state.cards, state.view], [[], null], 'the sample card was put, shown and removed');
  assert.ok(state.top.items.length === 1 && state.designs.some((x) => x.id === 'reading-list'));
});
