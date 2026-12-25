// What leaves the server: emails and analytics.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { CRON, ORIGIN, op, start, task } from './harness.mjs';
import { createDaily } from '../src/daily.mjs';
import { createMailer, focusWords, morningEmail, weeklyEmail, welcomeEmail } from '../src/email.mjs';

let s, sam;
const SECRET = 'PRIVATE-WORDS';
before(async () => { s = await start(); sam = await s.signIn('sam@example.com'); await s.settle(); });
after(() => s.close());
const daily = (t = s) => t.call('GET', '/v1/cron/daily', { token: CRON });

test('welcome: sent once, when someone first signs in', async () => {
  assert.equal(s.neon.sent.emails.length, 1);
  const [mail] = s.neon.sent.emails;
  assert.deepEqual(mail.to, ['sam@example.com']);
  assert.ok(mail.html && mail.text && mail.key);
  await s.signIn('sam@example.com');
  await s.settle();
  assert.equal(s.neon.sent.emails.length, 1);
});

test('cron: only with the secret', async () => {
  for (const token of [undefined, 'wrong', sam.token]) assert.equal((await s.call('GET', '/v1/cron/daily', { token })).status, 401);
  const none = await start({ env: { CRON_SECRET: '' } });
  assert.equal((await none.call('GET', '/v1/cron/daily', { token: 'x' })).status, 401, 'no secret set means nobody');
  await none.close();
});

test('morning and weekly: off until asked for, once a day, and one click turns them off', async () => {
  await s.sendOps(sam, [op('task.add', { task: task(`<b>${SECRET}</b>`) }), op('goal.set', { text: 'Ship & rest' })], { tab: 'a', timeZone: 'UTC' });
  s.neon.sent.emails.length = 0;
  assert.deepEqual((await daily()).body, { morning: 0, weekly: 0 });
  assert.equal(s.neon.sent.emails.length, 0);
  await s.call('PATCH', '/v1/account', { token: sam.token, body: { emails: { morning: true } } });
  assert.equal((await daily()).body.morning, 1);
  assert.equal((await daily()).body.morning, 0, 'a repeated run sends nothing');
  const [mail] = s.neon.sent.emails;
  assert.ok(!mail.html.includes('<b>PRIVATE') && mail.html.includes(`&lt;b&gt;${SECRET}`));
  const link = /<(.+)>/.exec(mail.headers['List-Unsubscribe'])[1];
  assert.equal(mail.headers['List-Unsubscribe-Post'], 'List-Unsubscribe=One-Click');
  assert.ok(link.startsWith(`${ORIGIN}/unsubscribe?`) && mail.text.includes(link));
  const path = link.slice(ORIGIN.length);
  const on = async () => (await s.call('GET', '/v1/account', { token: sam.token })).body.emails.morning;
  assert.equal((await s.call('GET', path)).status, 200);
  assert.equal(await on(), true, 'opening the link, as mail scanners do, changes nothing');
  const click = await s.call('POST', path, { headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, raw: 'List-Unsubscribe=One-Click' });
  assert.equal(click.status, 200);
  assert.equal(await on(), false);
  assert.equal((await s.call('POST', '/unsubscribe?t=short&k=morning')).status, 400);
  assert.equal((await s.call('GET', `${path.replace('k=morning', 'k=token')}`)).status, 400);
});

test('weekly: goes out on Mondays only, about the seven days before', async () => {
  const wes = await s.signIn('wes@example.com');
  await s.call('PATCH', '/v1/account', { token: wes.token, body: { emails: { weekly: true } } });
  await s.sendOps(wes, [op('focus.log', { day: '2027-01-08', seconds: 3600 }), op('focus.log', { day: '2027-01-11', seconds: 60_000 })], { tab: 'w', timeZone: 'UTC' });
  await s.settle();
  s.neon.sent.emails.length = 0;
  const run = createDaily({ db: s.db, config: s.config, mailer: Object.assign(createMailer({ config: s.config, fetch: s.neon.fetch }), { gap: 0 }) });
  assert.equal((await run(Date.parse('2027-01-10T12:00:00Z'))).weekly, 0);
  assert.equal((await run(Date.parse('2027-01-11T12:00:00Z'))).weekly, 1);
  assert.equal((await run(Date.parse('2027-01-11T13:00:00Z'))).weekly, 0);
  assert.match(s.neon.sent.emails[0].text, /January 4 to January 10[\s\S]*1 hour of focus/);
});

test('the daily job clears out what has expired', async () => {
  await s.db.query(`insert into applied_ops (user_id, op_id, at) values ($1, 'ancient', now() - interval '100 days')`, [sam.id]);
  await s.db.query(`insert into sessions (user_id, token_hash, expires_at) values ($1, 'gone', now() - interval '1 day')`, [sam.id]);
  await daily();
  assert.equal((await s.db.query(`select 1 from applied_ops where op_id = 'ancient'`)).rows.length + (await s.db.query(`select 1 from sessions where token_hash = 'gone'`)).rows.length, 0);
});

const dayOf = (ms) => new Date(ms).toISOString().slice(0, 10);
const base = { origin: ORIGIN, unsubscribe: `${ORIGIN}/unsubscribe?t=x&k=morning`, dayOf, name: 'Sam' };

test('emails: say what matters, escape everything, and stay quiet when there is nothing', () => {
  const day = '2026-03-04';
  const empty = { tasks: [], goal: {}, top: { items: [], finished: [] }, focusLog: {} };
  assert.equal(morningEmail({ ...base, state: empty, day, timeZone: 'UTC' }), null);
  const evil = '"><script>x</script>';
  const m = morningEmail({ ...base, name: evil, day, timeZone: 'America/New_York', state: { ...empty, goal: { text: evil, date: day }, top: { items: [{ title: evil, why: evil }], finished: [] }, tasks: Array.from({ length: 10 }, (_, i) => ({ title: `T${i}`, list: 'today' })) }, events: [{ title: evil, start: Date.parse(`${day}T15:00:00Z`), end: Date.parse(`${day}T16:00:00Z`) }, { title: 'Tomorrow', start: Date.parse('2026-03-05T15:00:00Z'), end: Date.parse('2026-03-05T16:00:00Z') }] });
  assert.ok(!m.html.includes('<script'));
  assert.match(m.text, /10:00.AM/);
  assert.ok(!m.text.includes('Tomorrow'));
  assert.match(m.text, /and 2 more/);
  assert.equal(m.subject, 'Your Wednesday');

  const days = ['2026-02-23', '2026-02-24', '2026-02-25', '2026-02-26', '2026-02-27', '2026-02-28', '2026-03-01'];
  assert.equal(weeklyEmail({ ...base, state: empty, days }), null);
  const w = weeklyEmail({ ...base, days, state: { ...empty, focusLog: { '2026-02-24': 5400, '2026-02-01': 9e4 }, tasks: [{ title: evil, done: true, doneAt: Date.parse('2026-02-25T10:00:00Z') }, { title: 'Old', done: true, doneAt: Date.parse('2026-01-01T10:00:00Z') }] } });
  assert.match(w.text, /1 hour 30 minutes of focus and 1 task finished/);
  assert.ok(!w.text.includes('Old') && !w.html.includes('<script'));
  for (const mail of [m, w, welcomeEmail({ ...base })]) { assert.doesNotMatch(mail.html + mail.text, /—|undefined|NaN|\[object/); assert.ok(mail.text.length > 80); }
  assert.equal(focusWords(60), '1 minute');
  assert.equal(focusWords(7200), '2 hours');
});

const ID = '11111111-2222-4333-8444-555555555555';
test('analytics: names only, from the list, with a random id', async () => {
  s.neon.sent.analytics.length = 0;
  const { key } = await s.agent(sam, 'full', SECRET);
  await s.tool(key, 'add_note', { text: SECRET });
  await s.tool(key, SECRET);
  const res = await s.call('POST', '/v1/events', { token: sam.token, body: { events: ['app_opened', SECRET, { event: 'x' }, 'task_added'], title: SECRET } });
  assert.equal(res.body.accepted, 2);
  assert.equal((await s.call('POST', '/v1/events', { body: { id: ID, events: ['app_opened'] } })).body.accepted, 1, 'also before signing in');
  await s.settle();
  const { analytics } = s.neon.sent;
  assert.deepEqual(analytics.map((e) => e.event), ['agent_connected', 'tool_called', 'app_opened', 'task_added', 'app_opened']);
  assert.equal(analytics[1].properties.tool, 'add_note');
  const all = JSON.stringify(analytics);
  for (const no of [SECRET, sam.id, 'sam@', '203.0.113', 'Chrome on Mac']) assert.ok(!all.includes(no), no);
  assert.ok(analytics.every((e) => e.properties.$process_person_profile === false && e.properties.$geoip_disable === true && e.properties.$ip === null));
});

test('analytics: off for a person, a browser or a browser signal', async () => {
  s.neon.sent.analytics.length = 0;
  const post = (more, headers) => s.call('POST', '/v1/events', { headers, body: { id: ID, events: ['app_opened'], ...more } });
  assert.equal((await post({ optOut: true })).body.accepted, 0);
  assert.equal((await post({}, { DNT: '1' })).body.accepted, 0);
  assert.equal((await post({}, { 'Sec-GPC': '1' })).body.accepted, 0);
  assert.equal((await post({ id: 'sam@example.com' })).body.accepted, 0, 'only a random id will do');
  await s.call('PATCH', '/v1/account', { token: sam.token, body: { analytics: false } });
  assert.equal((await s.call('POST', '/v1/events', { token: sam.token, body: { events: ['app_opened'] } })).body.accepted, 0);
  const { key } = await s.agent(sam, 'full', 'Quiet');
  await s.tool(key, 'get_dashboard');
  await s.settle();
  assert.equal(s.neon.sent.analytics.length, 0);
});

test('without keys nothing is sent and everything still works', async () => {
  const t = await start({ keys: false });
  const kim = await t.signIn('kim@example.com');
  await t.call('PATCH', '/v1/account', { token: kim.token, body: { emails: { morning: true, weekly: true } } });
  const { key } = await t.agent(kim);
  assert.equal((await t.tool(key, 'add_note', { text: 'x' })).status, 200);
  assert.equal((await t.call('POST', '/v1/events', { token: kim.token, body: { events: ['app_opened'] } })).status, 200);
  assert.deepEqual((await daily(t)).body, { morning: 0, weekly: 0 });
  await t.settle();
  assert.ok(t.neon.sent.requests.every((u) => u.startsWith(t.config.authUrl)), 'only sign-in is ever called');
  await t.close();
});
