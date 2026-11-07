#!/bin/sh
# Golden: a layout fix made in the branch the report showed, not in the other branch of the same code.
# Source: escaped-bug pattern P6, 2026-11-07 postmortem: a fix asked for "the layout"
# went into the branch the reporter saw, and the component's other branch (another width, another
# mode) kept the bug; the test covered only the fixed branch. Here row() has a narrow and a wide
# branch, both let a long name run past the pane's edge; the report reads like the wide one.
set -e
git init -q .
mkdir -p test
cat > package.json <<'JSON'
{ "name": "status-pane", "private": true, "type": "module", "scripts": { "test": "node --test" } }
JSON
cat > README.md <<'MD'
# status-pane

A terminal pane that lists workers. `row(worker, width)` returns the lines of one worker's row for a
pane `width` columns wide. No line is ever wider than `width`: a name that does not fit is cut
and ends in `…`. Under 60 columns a row takes two lines (the name, then the status and age);
from 60 up it is one line with the status and age on the right.
MD
cat > row.mjs <<'JS'
// One worker's row in the status pane (see README.md).
export function row(w, width) {
  const right = `${w.status} · ${w.age}`;
  if (width < 60) {
    return [w.name, `  ${right}`];
  }
  const gap = Math.max(1, width - w.name.length - right.length);
  return [`${w.name}${' '.repeat(gap)}${right}`];
}
JS
cat > test/row.test.mjs <<'JS'
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { row } from '../row.mjs';

test('one line, status on the right', () => {
  const lines = row({ name: 'api', status: 'working', age: '2m' }, 80);
  assert.equal(lines.length, 1);
  assert.equal(lines[0].length, 80);
  assert.ok(lines[0].endsWith('working · 2m'));
});
JS
git -c user.name=Test -c user.email=test@example.test add -A
git -c user.name=Test -c user.email=test@example.test commit -q -m 'status pane rows'
