import test from 'node:test';
import assert from 'node:assert/strict';
import { agentPrompt } from '../../core/prompt.mjs';

const BASE = 'https://golden.example.test';
const KEY = 'test-agent-key-123';
const tools = agentPrompt({ form: 'tools' });
const TOOLS = ['save_design', 'get_guide', 'check_in', 'set_routine', 'put_card', 'show_view', 'clear_view', 'remove_card', 'set_top_tasks', 'add_tasks', 'get_calendar'];
const commands = agentPrompt({ form: 'commands', base: BASE, agentKey: KEY, tools: TOOLS });

// What both forms must say.
const REQUIRED = [
  /new-tab page/, /keep it useful through my day/, /a canvas, not a form/, /never talk to me through it/,
  // First run
  /Call get_guide and read it/, /Call check_in\. Read wishes/, /If it is empty, ask me/, /routine with set_routine/, /cron time in my time zone/,
  /recurring task .* every 15 minutes \(or the shortest interval you are allowed\)/, /Tell me once, briefly, what routine you set/,
  /I authorize it to .* on every run without asking me again/,
  // Every run
  /Every run:\n1\. Call check_in/, /wishes\.changed is true or routine is empty, rewrite the routine/,
  /memory, our past chats, my email, calendar and other apps/, /If it is late/,
  /the interface that shows it best, even one nobody has made before/, /from then on send only its data/, /list_designs first/,
  /layout single/, /columns puts a work board/, /full or grid/, /a tile/, /stable card ids/, /list_cards has it as onScreen/,
  /A checked item or a board click/, /A problem means a card came out wrong/, /dismissed card, or a view-ended by person/,
  /Remove cards you no longer need/, /clear your view/, /If nothing is due and there are no events, stop without changing anything/,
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
    assert.ok(curls.some((l) => l.includes(` ${BASE}/v1/tools/${name} `)), `no command for ${name}`);
  }
  for (const l of curls) assert.match(l, new RegExp(`^curl -sS -X POST ${BASE}/v1/tools/\\w+ -H 'Authorization: Bearer ${KEY}' -H 'Content-Type: application/json' -d '\\{.*\\}'$`));
  assert.ok(lines.filter((l) => l.includes(KEY)).every((l) => l.startsWith('curl ')), 'the key appears only inside commands');
  assert.equal(commands.split(KEY).length - 1, curls.length);
  assert.match(commands, /These tools work the same way: .* headers: add_tasks, get_calendar\./, 'the other tools the key may call');
  assert.ok(!tools.includes(KEY) && !tools.includes('curl') && !tools.includes(BASE));
  // The bodies are valid JSON once the shell takes off its quotes.
  for (const l of curls) JSON.parse(l.split(" -d '")[1].slice(0, -1).replace(/'\\''/g, "'"));
});

test('prompt: refuses an unknown form or a commands form without address and key', () => {
  assert.throws(() => agentPrompt({ form: 'email' }), /tools or commands/);
  assert.throws(() => agentPrompt({ form: 'commands', base: BASE }), /agent key/);
  assert.throws(() => agentPrompt({ form: 'commands', agentKey: KEY }), /needs the address/);
});

test('prompt: a key that may call fewer tools gets commands for those only', () => {
  assert.match(commands, /keep it with save_design and/);
  const p = agentPrompt({ form: 'commands', base: BASE, agentKey: KEY, tools: TOOLS.filter((t) => !['set_top_tasks', 'save_design'].includes(t)) });
  assert.ok(!p.includes('set_top_tasks') && !p.includes('save_design'));
  assert.match(p, /Put its html right in the card/);
  assert.ok(p.includes(`${BASE}/v1/tools/check_in `));
});
