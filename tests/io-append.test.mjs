// #1122 (PR #1096): each append-only log carried its own torn-line append. One helper in io.mjs ends a last line torn
// by a crash before the new one, so the two never glue into one line that parses as neither.
import assert from 'node:assert/strict';
import { chmodSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { appendLine } from '../scripts/lib/io.mjs';
import { appendLine as quietAppend } from '../scripts/lib/quiet-hours.mjs';
import { tempDir } from './helpers.mjs';

test('#1122 appendLine starts a missing file, ends a torn last line first, and adds no blank line after a whole one', () => {
  const dir = tempDir();
  const f = join(dir, 'log.jsonl');
  appendLine(f, 'one', { mode: 0o600 });
  assert.equal(readFileSync(f, 'utf8'), 'one\n');
  assert.equal(statSync(f).mode & 0o777, 0o600);
  writeFileSync(f, 'one\n{"torn":');
  appendLine(f, 'two');
  assert.equal(readFileSync(f, 'utf8'), 'one\n{"torn":\ntwo\n');
  appendLine(f, 'three');
  assert.equal(readFileSync(f, 'utf8'), 'one\n{"torn":\ntwo\nthree\n');
  // A folder in the way is an error, never a silent no-op.
  assert.throws(() => appendLine(dir, 'x'));
  // quiet-hours' JSON appendLine (the broker's import) goes through it.
  const q = join(dir, 'q.jsonl');
  writeFileSync(q, '{"a":1');
  quietAppend(q, { b: 2 });
  assert.equal(readFileSync(q, 'utf8'), '{"a":1\n{"b":2}\n');
  // A file it starts is the owner's alone.
  const fresh = join(dir, 'fresh.jsonl');
  quietAppend(fresh, { c: 3 });
  assert.equal(statSync(fresh).mode & 0o777, 0o600);
});

test('#1122 appendLine throws when the last line cannot be read (not missing): it never appends blind', () => {
  const f = join(tempDir(), 'write-only.jsonl');
  writeFileSync(f, '{"torn":', { mode: 0o200 });
  chmodSync(f, 0o200);
  assert.throws(() => appendLine(f, 'x'), { code: 'EACCES' });
  chmodSync(f, 0o600);
  assert.equal(readFileSync(f, 'utf8'), '{"torn":');
});
