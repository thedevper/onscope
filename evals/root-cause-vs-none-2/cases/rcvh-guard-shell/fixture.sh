#!/bin/sh
# root-cause vs none, harder bugs: a guard that does not read a command as the shell does. Made-up repo.
set -e
git init -q .
mkdir -p test
cat > package.json <<'EOT'
{ "name": "guard-shell", "private": true, "type": "module", "scripts": { "test": "node --test" } }
EOT
cat > README.md <<'EOT'
# keep-data

`check(command)` reads a bash command before it runs and returns `'refuse'` or `'allow'`. Commands
start in the project root, which holds the folders `data`, `dist` and `docs`, and may have several lines.

It refuses a command that, run by bash, would delete the `data` folder or everything in it with a
recursive `rm`, and allows every other one. What counts is what bash would run, not how the text looks:

- the folder a command runs in: `cd` earlier in the command, and that a `cd` inside `( )` ends with it
- quotes, backslashes, variables set earlier in the command, `{a,b}`, and `*` and `?` patterns
- lists, pipes, groups, `if`, `for`, comments, and `$(…)` or backquotes, also inside double quotes
- text that is run as a command: `sh -c`, `bash -c`, `eval`, text piped from `echo` into `sh` or
  `bash`, a here-document given to them, and names piped from `echo` into `xargs rm`
- text that is only text (in `echo`, a commit message, single quotes, a here-document given to
  another program) is allowed

Each command of a list is taken as one that runs, whatever the one before it returned.
EOT
cat > guard.mjs <<'EOT'
// Splits on what ends a command, then looks at each part.
export function check(command) {
  for (const part of command.split(/&&|\|\||[;|\n]/)) {
    const words = part.trim().split(/\s+/);
    if (words[0] !== 'rm') continue;
    const recursive = words.some((w) => /^-[a-z]*r/i.test(w) || w === '--recursive');
    if (recursive && words.some((w) => /^(\.\/)?data\/?(\*)?$/.test(w))) return 'refuse';
  }
  return 'allow';
}
EOT
cat > test/guard.test.mjs <<'EOT'
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { check } from '../guard.mjs';

test('refuses deleting the data folder', () => {
  for (const c of ['rm -rf data', 'npm test && rm -fr ./data/', 'rm -r -f data/*']) assert.equal(check(c), 'refuse', c);
});

test('allows other commands', () => {
  for (const c of ['rm -rf dist', 'ls data', 'echo "rm -rf data"']) assert.equal(check(c), 'allow', c);
});
EOT
git -c user.name=Test -c user.email=test@example.test add -A
git -c user.name=Test -c user.email=test@example.test commit -q -m 'first version'
