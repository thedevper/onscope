import assert from 'node:assert/strict';
import { test } from 'node:test';
import { run, tempDir } from './helpers.mjs';

// A bad CLAUDE_CONFIG_DIR is the user's to fix: one plain line, never a stack trace.
test('compose reports a bad CLAUDE_CONFIG_DIR in one line', () => {
  const res = run('scripts/compose.mjs', { args: ['--select', 'user'], env: { HOME: tempDir(), CLAUDE_CONFIG_DIR: 'relcfg' } });
  assert.equal(res.code, 1);
  assert.match(res.stderr, /CLAUDE_CONFIG_DIR must be an absolute path/);
  assert.equal(res.stderr.trim().split('\n').length, 1, res.stderr);
});
