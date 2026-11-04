import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { splitCommand } from '../scripts/lib/caller.mjs';
import { tempDir } from './helpers.mjs';

test('a claude path with a space stays one word; its flags split on spaces', () => {
  const dir = join(tempDir(), 'My Apps', 'bin');
  mkdirSync(join(dir, 'claude', 'versions'), { recursive: true });
  writeFileSync(join(dir, 'claude', 'versions', '2.1.0'), '');
  const shim = join(tempDir(), 'a b', 'claude');
  mkdirSync(join(shim, '..'), { recursive: true });
  writeFileSync(shim, '');
  assert.deepEqual(splitCommand(`${shim} --permission-mode plan --name x`), [shim, '--permission-mode', 'plan', '--name', 'x']);
  assert.deepEqual(splitCommand(`${dir}/claude/versions/2.1.0 --dangerously-skip-permissions`), [`${dir}/claude/versions/2.1.0`, '--dangerously-skip-permissions']);
  assert.deepEqual(splitCommand('claude --model opus'), ['claude', '--model', 'opus']);
  assert.deepEqual(splitCommand(shim), [shim]);
});

test('a line whose program is not claude gives null, also when an argument names claude', () => {
  const isFile = (p) => p === '/usr/local/bin/claude';
  assert.equal(splitCommand('/bin/zsh -c /usr/local/bin/claude --x', isFile), null);
  assert.equal(splitCommand('node /x/claude-tools/run.mjs', isFile), null);
  assert.equal(splitCommand('/bin/zsh -c claude', isFile), null);
  // A folder named claude on the path is not the program.
  assert.equal(splitCommand('/opt/claude/bin/node x', () => false), null);
});

test('a program with no space is taken without a disk check; a disk error is no match, never a throw', () => {
  const never = () => assert.fail('no disk check for a word with no space');
  // An update removed the version file a long-running session started from; a relative ./claude.
  assert.deepEqual(splitCommand('/gone/claude/versions/2.1.0 --model opus', never), ['/gone/claude/versions/2.1.0', '--model', 'opus']);
  assert.deepEqual(splitCommand('./claude --x', never), ['./claude', '--x']);
  // A name too long for the file system (ENAMETOOLONG) under the default check.
  assert.equal(splitCommand(`/bin/zsh -c ${'x'.repeat(1100)} /usr/local/bin/claude --x`), null);
});
