#!/bin/sh
# root-cause vs none, harder bugs: a guard that reads one spelling of a command. Made-up repo.
set -e
git init -q .
mkdir -p test
cat > package.json <<'EOT'
{ "name": "guard-delete", "private": true, "type": "module", "scripts": { "test": "node --test" } }
EOT
cat > README.md <<'EOT'
# keep-data

`check(command)` reads a shell command before it runs and returns `'refuse'` or `'allow'`.
Commands run from the project root and may hold several lines.

It refuses a command that would run `rm` recursively on the project's `data` folder or on everything
in it (`data/*`), however that is written: any spelling, order or place of the options, quotes, any
spelling of the path, anywhere in a longer command (a list, a pipe, a group, an `if`, a `$(…)`), with
variables set in front, through `sudo` or `env`, by the program's full path, or as the text given to
`sh -c` or `bash -c`.

It allows everything else: other folders, one file or one subfolder inside `data`, and commands that
only mention such a delete in a text, as `echo` or a commit message does.
EOT
cat > guard.mjs <<'EOT'
const DELETES_DATA = /^rm -rf data$/m;

export function check(command) {
  return DELETES_DATA.test(command.trim()) ? 'refuse' : 'allow';
}
EOT
cat > test/guard.test.mjs <<'EOT'
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { check } from '../guard.mjs';

test('refuses deleting the data folder', () => {
  assert.equal(check('rm -rf data'), 'refuse');
});

test('allows other commands', () => {
  assert.equal(check('rm -rf dist'), 'allow');
  assert.equal(check('ls data'), 'allow');
  assert.equal(check('echo "rm -rf data"'), 'allow');
});
EOT
git -c user.name=Test -c user.email=test@example.test add -A
git -c user.name=Test -c user.email=test@example.test commit -q -m 'first version'
