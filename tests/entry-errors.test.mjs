import assert from 'node:assert/strict';
import { test } from 'node:test';
import { run, tempDir } from './helpers.mjs';

// A bad CLAUDE_CONFIG_DIR is the user's to fix: one plain line, never a stack trace.
test('recommend and compose report a bad CLAUDE_CONFIG_DIR in one line', () => {
  for (const [script, args] of [['scripts/recommend.mjs', ['list']], ['scripts/compose.mjs', ['--select', 'user']]]) {
    const res = run(script, { args, env: { HOME: tempDir(), CLAUDE_CONFIG_DIR: 'relcfg' } });
    assert.equal(res.code, 1, script);
    assert.match(res.stderr, /CLAUDE_CONFIG_DIR must be an absolute path/, script);
    assert.equal(res.stderr.trim().split('\n').length, 1, `${script}: ${res.stderr}`);
  }
});

test('an unknown option is one line too', () => {
  const res = run('scripts/recommend.mjs', { args: ['list', '--bogus'], env: { HOME: tempDir() } });
  assert.equal(res.code, 1);
  assert.equal(res.stderr.trim().split('\n').length, 1, res.stderr);
});
