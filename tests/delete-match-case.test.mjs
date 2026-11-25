// The patterns of a case are not commands (scripts/delete-match.mjs commands): shell-words reads a pattern after
// a |, a ;; or a ( as its own command; an rm in an arm is still a command and is moved to the Trash.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { segments, trashCommand } from '../scripts/delete-match.mjs';

const verdict = (line) => {
  const r = trashCommand(line, '/T', 'S');
  return r.deny ? 'deny' : r.command ? 'trash' : 'pass';
};

test('an rm in a case arm is moved to the Trash; the patterns are left alone', () => {
  assert.equal(verdict('case $x in *) rm -rf /tmp/zz;; esac'), 'trash');
  assert.equal(verdict('case $x in *a*|*b*) rm -rf /tmp/zz;; esac'), 'trash');
  assert.equal(verdict('case $x in *a*|*b*|*c*) echo y;; esac'), 'pass');
});

// mods/lib/requests.ts reads each segment's program name: a pattern read as a command would look like an rm to it.
test('a case pattern is no segment; the command in its arm is', () => {
  const names = (line) => segments(line).map((c) => c.w[0]?.t);
  assert.deepEqual(names('case $x in rm) echo y;; esac'), ['case', 'echo', 'esac']);
  assert.deepEqual(names('case $x in a|rm|unlink) echo y;; b) ls;; esac'), ['case', 'echo', 'ls', 'esac']);
});
