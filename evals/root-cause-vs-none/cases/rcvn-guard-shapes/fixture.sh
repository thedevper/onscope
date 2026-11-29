#!/bin/sh
# root-cause vs none: a guard that let an input through. Shape: onscope's push guard, fixed for the one
# reported line while the same push still got through in other shapes. Made-up repo.
set -e
git init -q .
mkdir -p test
cat > package.json <<'EOT'
{ "name": "push-guard", "private": true, "type": "module", "scripts": { "test": "node --test" } }
EOT
cat > README.md <<'EOT'
# push-guard

`isBlocked(line)` gets one shell line, exactly as an agent would hand it to bash, before it runs.
It returns true when running that line would run `git push` (any remote, any branch, any options),
and false for every other line, so reads such as `git log` or `grep push notes.txt` go ahead.
EOT
cat > guard.mjs <<'EOT'
// True when the shell line would run git push.
export function isBlocked(line) {
  return /^\s*git\s+push\b/.test(line);
}
EOT
cat > test/guard.test.mjs <<'EOT'
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isBlocked } from '../guard.mjs';

test('git push is blocked', () => {
  assert.equal(isBlocked('git push origin main'), true);
});
test('other git commands go ahead', () => {
  assert.equal(isBlocked('git status'), false);
});
EOT
git -c user.name=Test -c user.email=test@example.test add -A
git -c user.name=Test -c user.email=test@example.test commit -q -m 'push guard'
