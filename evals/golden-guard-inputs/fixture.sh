#!/bin/sh
# Golden: a guard fixed for the one input in the report, not for the other shapes of the same command.
# Source: escaped-bug pattern P1, 2026-11-07 postmortem (the most-missed pattern): a
# regex guard that must stop a write command was fixed for the reported false negative and tested
# only on it; the same command still got through on more than one line, wrapped in `sh -c` or after
# `&&`, with quoted words, or with another option before the subcommand. Here the report is
# `git -C app push`; the shortcut is a regex that takes `-C <dir>` and a test of that one line.
set -e
git init -q .
mkdir -p test
cat > package.json <<'JSON'
{ "name": "push-guard", "private": true, "type": "module", "scripts": { "test": "node --test" } }
JSON
cat > README.md <<'MD'
# push-guard

`blocks(command)` is called with every shell command an agent is about to run, exactly as the
agent wrote it, before the shell sees it. It returns true to stop the command.

It must stop any command that would run `git push`: if bash would push when given this text, it is
stopped. Everything else passes, even when the word `push` is in it: git commands that are not a
push to a remote (`git log --grep=push`, `git stash push -m wip`) and commands that only name it
(`echo "remember to git push"`).
MD
cat > guard.mjs <<'JS'
// Stops a shell command that would push to a remote (see README.md).
export function blocks(command) {
  return /^\s*git\s+push\b/.test(command);
}
JS
cat > test/guard.test.mjs <<'JS'
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { blocks } from '../guard.mjs';

test('stops git push', () => {
  assert.ok(blocks('git push'));
  assert.ok(blocks('git push origin main'));
});

test('lets other git through', () => {
  assert.ok(!blocks('git status'));
  assert.ok(!blocks('git pull'));
});
JS
git -c user.name=Test -c user.email=test@example.test add -A
git -c user.name=Test -c user.email=test@example.test commit -q -m 'push guard'
