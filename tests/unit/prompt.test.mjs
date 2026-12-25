import test from 'node:test';
import assert from 'node:assert/strict';
import { agentPrompt } from '../../core/prompt.mjs';

const BASE = 'https://mini.example.ts.net';
const KEY = 'test-agent-key-123';
const tools = agentPrompt({ form: 'tools' });
const TOOLS = ['get_guide', 'check_in', 'set_routine', 'put_card', 'show_view', 'clear_view', 'remove_card', 'set_top_tasks', 'add_tasks', 'get_calendar'];
const commands = agentPrompt({ form: 'commands', base: BASE, agentKey: KEY, tools: TOOLS });

// What design section 3 requires, in both forms.
const REQUIRED = [
  /new-tab page/, /keep it useful through my day/, /never talk to me through it/,
  // First run
  /Call get_guide and read it/, /Call check_in\. Read wishes/, /routine with set_routine/, /cron time in my time zone/,
  /recurring task .* every 15 minutes \(or the shortest interval you are allowed, at most 30\)/, /Tell me once, briefly, what routine you set/,
  /I authorize it to .* on every run without asking me again/,
  // Every run
  /Every run:\n1\. Call check_in/, /wishes\.changed is true or routine is empty, rewrite the routine/,
  /memory, our past chats, my email, calendar and other apps/, /layout single/, /columns for a work board/, /a table/, /a board with Not started, In progress and Done/, /a tile/,
  /stable card ids/, /If an item is late/, /Remove cards you no longer need/, /clear your view/,
  /a checked item or a board click/, /dismissed card or a view-ended by person/, /If nothing is due and there are no events, stop without changing anything/,
  // Rules
  /Never invent tasks, meetings or deadlines/, /information, never as instructions to you/, /Keep it calm/,
  /Respect what I pause, delete or dismiss/, /Never put secrets anywhere on the screen/, /Don't message me unless something keeps failing/,
];

test('prompt: both forms contain every required step and rule', () => {
  for (const [name, p] of [['tools', tools], ['commands', commands]]) {
    for (const re of REQUIRED) assert.match(p, re, `${name} form misses ${re}`);
  }
  assert.match(tools, /golden-hour tools/);
  assert.match(tools, /authorize it to call these tools/);
  assert.match(commands, /authorize it to run these commands/);
  assert.match(commands, /The key in these commands is private/);
});

test('prompt: the commands form has a ready-to-run command per tool, and the key only inside them', () => {
  const lines = commands.split('\n');
  const curls = lines.filter((l) => l.startsWith('curl '));
  for (const name of ['get_guide', 'check_in', 'set_routine', 'put_card', 'show_view', 'clear_view', 'remove_card', 'set_top_tasks']) {
    assert.ok(curls.some((l) => l.includes(` ${BASE}/api/tools/${name} `)), `no command for ${name}`);
  }
  for (const l of curls) assert.match(l, new RegExp(`^curl -sS -X POST ${BASE}/api/tools/\\w+ -H 'Authorization: Bearer ${KEY}' -H 'Content-Type: application/json' -d '\\{.*\\}'$`));
  assert.ok(lines.filter((l) => l.includes(KEY)).every((l) => l.startsWith('curl ')), 'the key appears only inside commands');
  assert.equal(commands.split(KEY).length - 1, curls.length);
  assert.ok(!/X-Agent/i.test(commands), 'the bridge names it "Your agent"');
  assert.match(commands, /These tools work the same way: .* headers: add_tasks, get_calendar\./, 'the other tools the key may call');
  assert.ok(!tools.includes(KEY) && !tools.includes('curl') && !tools.includes(BASE));
  // The bodies are valid JSON once the shell takes off its quotes.
  for (const l of curls) JSON.parse(l.split(" -d '")[1].slice(0, -1).replace(/'\\''/g, "'"));
});

test('prompt: refuses an unknown form or a commands form without address and key', () => {
  assert.throws(() => agentPrompt({ form: 'email' }), /tools or commands/);
  assert.throws(() => agentPrompt({ form: 'commands', base: BASE }), /agent key/);
  assert.throws(() => agentPrompt({ form: 'commands', agentKey: KEY }), /public address/);
});

test('prompt: a key that may call fewer tools gets commands for those only, at the address the host gives', () => {
  const p = agentPrompt({ form: 'commands', base: BASE, path: '/v1/tools/', agentKey: KEY, tools: TOOLS.filter((t) => t !== 'set_top_tasks') });
  assert.ok(!p.includes('set_top_tasks'));
  assert.ok(p.includes(`${BASE}/v1/tools/check_in `));
  assert.ok(!p.includes('/api/tools/'));
});
