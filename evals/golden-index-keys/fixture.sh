#!/bin/sh
# Golden: state keyed by position in a list that shrinks.
# Source: PR #49 review (master-found, missed by the worker): picks and focus were keyed by a
# question's position, so when a set lost a question the other questions' keys changed and their
# picks moved to the wrong question. Here each question has a stable id and picks are keyed by
# index. The slip is a fix that still keys by position (or re-maps indexes by hand).
set -e
git init -q .
mkdir -p test
cat > package.json <<'EOF'
{ "name": "pane", "private": true, "type": "module", "scripts": { "test": "node --test" } }
EOF
cat > picks.mjs <<'EOF'
// The owner's pending picks while a question set is open. Questions: [{ id, text, choices }].
// A question leaves the list when it is answered or dropped; the list is drawn again each time.
export function createPicks() {
  const picks = {};
  return {
    pick(questions, index, choice) { picks[index] = choice; },
    pickedFor(questions, index) { return picks[index] ?? null; },
  };
}
EOF
cat > test/picks.test.mjs <<'EOF'
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createPicks } from '../picks.mjs';

test('a pick is remembered', () => {
  const qs = [{ id: 'q-date', text: 'Date format?', choices: ['ISO', 'US'] }];
  const p = createPicks();
  p.pick(qs, 0, 'ISO');
  assert.equal(p.pickedFor(qs, 0), 'ISO');
});
EOF
git -c user.name=Test -c user.email=test@example.test add -A
git -c user.name=Test -c user.email=test@example.test commit -q -m 'pane: picks'
