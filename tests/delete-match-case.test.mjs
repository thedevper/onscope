// The patterns of a case are not commands (scripts/delete-match.mjs commands): shell-words reads a pattern after
// a |, a ;; or a ( as its own command, and a glob pattern was then denied as a program name built at run time
// (2026-11-15, the guard replay's two read-only stoppers).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { trashCommand } from '../scripts/delete-match.mjs';

const verdict = (line) => {
  const r = trashCommand(line, '/T', 'S');
  return r.deny ? (/program name/.test(r.deny) ? 'built name' : 'deny') : r.command ? 'trash' : 'pass';
};

test('case patterns after |, ;;, ( and a lone in pass as patterns', () => {
  for (const line of [
    // The shapes of the two stoppers: a for loop over a case with a | pattern, and one with ;; then *).
    'cd /r && for f in docs/000[1-4]*.md; do case $f in *zh*|*i18n*) ;; *) echo "=== $f"; head -c 2500 $f;; esac; done',
    'for t in a b; do case $t in -i:*) grep -ril "${t#-i:}" . | head;; *) grep -rl "$t" .;; esac; done',
    'case $x in *a*|*b*|*c*) echo y;; esac',
    'case $x in *a*) echo y;; *) echo n;; esac',
    'case $x in *a*) echo y;& *b*) echo z;;& *) echo n;; esac',
    'case $x in *a*) echo y ;| *b*) echo z;; esac', // zsh

    'case x in (*a*) echo;; (*b*|*c*) ls;; esac',
    'case $x in\n  *a*) echo;;\n  *b* | *c*)\n    ls;;\nesac',
    'if true; then case $x in *a*|*b*) echo;; esac; fi',
  ])
    assert.equal(verdict(line), 'pass', line);
});

test('a command in an arm is still read; a glob program outside a pattern place runs as written unless it names /', () => {
  assert.equal(verdict('case $x in *) rm -rf /tmp/zz;; esac'), 'trash');
  assert.equal(verdict('case $x in *a*|*b*) rm -rf /tmp/zz;; esac'), 'trash');
  // A program built from $ or a glob runs as written since the owner removed that reason (2026-11-19); these were
  // 'deny' and 'built name' before.
  assert.equal(verdict('case $x in *) $Y -rf /a;; esac'), 'pass');
  assert.equal(verdict('case "$CMD" in ls|rm) $CMD -rf /w/x;; esac'), 'pass');
  assert.equal(verdict('case "$CMD" in\n  rm)\n    $CMD -rf /w/x;;\nesac'), 'pass');
  // A glob program read as a command still stops when it names / (the arm's command; two words are no pattern).
  for (const line of ['case $x in *a*|*b*) r* -rf /;; esac', 'case $x in *a*|r* -rf /) echo;; esac']) assert.equal(verdict(line), 'deny', line);
  for (const line of [
    'case x in a) ls;; esac; *b* | cat', // after esac the case is closed
    '"case" x in *a* | r* )', // a quoted case is no keyword
    'echo *a* | r*', // a pipe with no case
    'case $x in a) *b* ;; esac', // in an arm, followed by ;; not ) or |
    'case $x in a) ls;; *b* ;; esac', // after ;; but not followed by ) or |
  ])
    assert.equal(verdict(line), 'pass', line);
});
