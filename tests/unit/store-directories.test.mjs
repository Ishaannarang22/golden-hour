// The tool table in store/DIRECTORIES.md is copied by hand from TOOLS: check it still matches.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { TOOLS } from '../../core/dashboard.mjs';

const HEADER = '| Tool | Title | Read-only | Destructive | Open world | Idempotent |';

function toolTable() {
  const lines = fs.readFileSync(new URL('../../store/DIRECTORIES.md', import.meta.url), 'utf8').split('\n');
  const start = lines.indexOf(HEADER);
  assert.ok(start >= 0, 'the tool table header is there');
  const rows = [];
  for (const line of lines.slice(start + 2)) {
    if (!line.startsWith('|')) break;
    rows.push(line.split('|').slice(1, -1).map((cell) => cell.trim()));
  }
  return rows;
}

test('DIRECTORIES.md lists every tool with its title and four hints, in order', () => {
  const yesNo = (v) => (v ? 'Yes' : 'No');
  const expected = TOOLS.map((t) => [
    `\`${t.name}\``, t.title,
    yesNo(t.annotations.readOnlyHint), yesNo(t.annotations.destructiveHint),
    yesNo(t.annotations.openWorldHint), yesNo(t.annotations.idempotentHint),
  ]);
  assert.deepEqual(toolTable(), expected);
});
