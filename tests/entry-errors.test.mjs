import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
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

test('a corrupt state file is one line; a real bug keeps its stack', () => {
  const home = tempDir();
  const config = join(home, 'c');
  mkdirSync(join(config, 'onscope'), { recursive: true });
  writeFileSync(join(config, 'onscope', 'recommend.json'), '{oops');
  const bad = run('scripts/recommend.mjs', { args: ['answer', 'context7', 'yes', '--global'], env: { HOME: home, CLAUDE_CONFIG_DIR: config } });
  assert.equal(bad.code, 1);
  assert.match(bad.stderr, /is not valid JSON/);
  assert.equal(bad.stderr.trim().split('\n').length, 1, bad.stderr);

  const root = join(home, 'plugin');
  mkdirSync(join(root, 'skills', 'recommend'), { recursive: true });
  writeFileSync(join(root, 'skills', 'recommend', 'catalog.json'), '{}');
  const bug = run('scripts/recommend.mjs', { args: ['list'], env: { HOME: home, CLAUDE_CONFIG_DIR: join(home, 'c2'), CLAUDE_PLUGIN_ROOT: root } });
  assert.equal(bug.code, 1);
  assert.match(bug.stderr, /^\s+at /m, 'the stack is kept');
});
