// The second reviewer's depth rule and model (#577): only a depth 2 review in the riskiest rows (--risky, #956) gets it, on the model the one setting names,
// never the master's own model; depth 0 and 1 keep one reviewer.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { run, tempDir } from './helpers.mjs';

const SCRIPT = 'skills/review/scripts/second-reviewer.mjs';
const pick = (args, setting) => run(SCRIPT, { args, env: { HOME: tempDir(), ...(setting === undefined ? {} : { ONSCOPE_SECOND_REVIEWER: setting }) } });

test('depth 0 and 1 keep one reviewer, whatever the setting', () => {
  for (const depth of ['0', '1']) {
    for (const setting of [undefined, 'claude-sonnet-5-5', 'off']) {
      const res = pick(['--depth', depth, '--self', 'claude-opus-5-5'], setting);
      assert.equal(res.code, 0, res.stderr);
      assert.equal(res.stdout.trim(), `none: depth ${depth} keeps one reviewer`);
    }
  }
});

test('depth 2 outside the riskiest rows keeps one reviewer, whatever the setting', () => {
  for (const setting of [undefined, 'claude-sonnet-5-5', 'opus']) {
    const res = pick(['--depth', '2', '--self', 'claude-opus-5-5'], setting);
    assert.equal(res.code, 0, res.stderr);
    assert.equal(res.stdout.trim(), 'none: depth 2 outside the riskiest rows keeps one reviewer');
  }
});

test('depth 2 runs the model the setting names, as the Agent alias', () => {
  const cases = [[undefined, 'fable'], ['', 'fable'], ['claude-sonnet-5-5', 'sonnet'], ['claude-fable-5-2', 'fable'], ['Sonnet', 'sonnet'], ['haiku', 'haiku']];
  for (const [setting, alias] of cases) {
    const res = pick(['--depth', '2', '--risky', '--self', 'claude-opus-5-5'], setting);
    assert.equal(res.code, 0, res.stderr);
    assert.equal(res.stdout.trim(), alias, `setting ${setting}`);
    assert.equal(res.stderr, '');
  }
});

test('depth 2 never runs the session\'s own model', () => {
  const cases = [['claude-fable-5-2', undefined, 'opus'], ['claude-fable-5-2', 'fable', 'opus'], ['claude-sonnet-5-5[1m]', 'sonnet', 'fable'], ['claude-opus-5-5', 'opus', 'fable']];
  for (const [self, setting, alias] of cases) {
    const res = pick(['--depth', '2', '--risky', '--self', self], setting);
    assert.equal(res.code, 0, res.stderr);
    assert.equal(res.stdout.trim(), alias, `self ${self}, setting ${setting}`);
    assert.match(res.stderr, /own model/);
  }
});

test('the setting off turns it off at depth 2', () => {
  const res = pick(['--depth', '2', '--risky', '--self', 'claude-opus-5-5'], 'OFF');
  assert.equal(res.code, 0, res.stderr);
  assert.equal(res.stdout.trim(), 'none: ONSCOPE_SECOND_REVIEWER is off');
});

test('a bad depth, self or setting is refused, never guessed', () => {
  const bad = [
    [['--depth', '3', '--self', 'claude-opus-5-5']],
    [['--self', 'claude-opus-5-5']],
    [['--depth', '2', '--risky']],
    [['--depth', '2']],
    [['--depth', '2', '--self', 'gpt-5']],
    [['--depth', '2', '--self', 'claude-opus-5-5'], 'gemini-3'],
    [['--depth', '2', '--risky', '--self', 'gpt-5']],
    [['--depth', '2', '--risky', '--self', 'claude-opus-5-5'], 'gemini-3'],
    [['--depth', '2', '--risky', '--self', 'claude-opus-5-5'], 'sonnet-or-fable'],
    [['--depth', '2', '--risky', '--self', 'claude-opus-5-5', '--model', 'x']],
  ];
  for (const [args, setting] of bad) {
    const res = pick(args, setting);
    assert.equal(res.code, 1, `${args.join(' ')} ${setting ?? ''}`);
    assert.equal(res.stdout, '');
    assert.match(res.stderr, /^second reviewer: /);
  }
});
