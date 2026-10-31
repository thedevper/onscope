import assert from 'node:assert/strict';
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, readlinkSync, statSync, symlinkSync, writeFileSync, chmodSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { run, tempDir } from './helpers.mjs';

const PUSH_ASK = 'Bash(git push *)';

// A temp home with its own config dir; returns paths and a runner bound to them.
function sandbox(initial) {
  const home = tempDir();
  const config = join(home, 'config');
  mkdirSync(config);
  const file = join(config, 'settings.json');
  if (initial !== undefined) writeFileSync(file, typeof initial === 'string' ? initial : JSON.stringify(initial, null, 2));
  const setup = (...args) => run('scripts/setup.mjs', { args, env: { HOME: home, CLAUDE_CONFIG_DIR: config } });
  return { home, config, file, setup };
}

const load = (file) => JSON.parse(readFileSync(file, 'utf8'));

test('dry run prints a diff and writes nothing', () => {
  const { file, setup } = sandbox();
  const res = setup();
  assert.equal(res.code, 0, res.stderr);
  assert.match(res.stdout, /\+ .*"autoMode"/);
  assert.match(res.stdout, /Nothing written/);
  assert.equal(existsSync(file), false);
});

test('dry run leaves an existing file byte for byte', () => {
  const original = '{\n  "model": "opus",\n  "theme": "dark"\n}\n';
  const { file, setup } = sandbox(original);
  const res = setup('--preset', 'owner');
  assert.equal(res.code, 0, res.stderr);
  assert.equal(readFileSync(file, 'utf8'), original);
  assert.equal(existsSync(`${file}.onscope-backup`), false);
});

test('--yes on a fresh config writes the default preset with "$defaults" first', () => {
  const { file, setup } = sandbox();
  const res = setup('--yes');
  assert.equal(res.code, 0, res.stderr);
  const s = load(file);
  for (const list of ['allow', 'soft_deny', 'hard_deny']) {
    assert.equal(s.autoMode[list][0], '$defaults', list);
    assert.ok(s.autoMode[list].length > 1, list);
  }
  assert.deepEqual(s.permissions.ask, [PUSH_ASK]);
  assert.ok(s.autoMode.allow.some((r) => /commit/.test(r)));
  assert.ok(!s.autoMode.allow.some((r) => /push/.test(r)), 'default preset must not allow push');
});

test('keeps unknown keys, hooks, user rules and "$defaults"; backs up the old file', () => {
  const before = {
    $schema: 'https://example.test/schema.json',
    env: { EXAMPLE_FLAG: '1' },
    someFutureKey: { nested: [1, 2, 3] },
    hooks: { Stop: [{ hooks: [{ type: 'command', command: 'echo done' }] }] },
    permissions: { allow: ['Bash(npm test *)'], ask: ['Bash(make deploy *)'], defaultMode: 'acceptEdits' },
    autoMode: { soft_deny: ['$defaults', 'Never touch the example-vault folder'], environment: ['$defaults', 'Source control: example.test'] },
  };
  const { file, setup } = sandbox(before);
  const originalText = readFileSync(file, 'utf8');
  const res = setup('--yes');
  assert.equal(res.code, 0, res.stderr);
  const s = load(file);
  assert.equal(s.$schema, before.$schema);
  assert.deepEqual(s.env, before.env);
  assert.deepEqual(s.someFutureKey, before.someFutureKey);
  assert.deepEqual(s.hooks, before.hooks);
  assert.deepEqual(s.permissions.allow, before.permissions.allow);
  assert.equal(s.permissions.defaultMode, 'acceptEdits');
  assert.deepEqual(s.permissions.ask, ['Bash(make deploy *)', PUSH_ASK]);
  assert.deepEqual(s.autoMode.soft_deny.slice(0, 2), ['$defaults', 'Never touch the example-vault folder']);
  assert.deepEqual(s.autoMode.environment, before.autoMode.environment);
  assert.equal(readFileSync(`${file}.onscope-backup`, 'utf8'), originalText);
});

test('a list the user owns without "$defaults" stays without it', () => {
  const { file, setup } = sandbox({ autoMode: { hard_deny: ['Never call the example billing API'] } });
  assert.equal(setup('--yes').code, 0);
  const s = load(file);
  assert.equal(s.autoMode.hard_deny[0], 'Never call the example billing API');
  assert.ok(!s.autoMode.hard_deny.includes('$defaults'));
});

test('owner preset: push runs without asking; switching presets leaves nothing of the other', () => {
  const { file, setup } = sandbox({ permissions: { ask: ['Bash(make deploy *)'] } });
  assert.equal(setup('--preset', 'owner', '--yes').code, 0);
  let s = load(file);
  assert.deepEqual(s.permissions.ask, ['Bash(make deploy *)']);
  assert.ok(s.autoMode.allow.some((r) => /push/.test(r)));

  assert.equal(setup('--preset', 'default', '--yes').code, 0);
  s = load(file);
  assert.deepEqual(s.permissions.ask, ['Bash(make deploy *)', PUSH_ASK]);
  assert.ok(!s.autoMode.allow.some((r) => /push/.test(r)));
});

test('a second run reports no changes and does not rewrite', () => {
  const { file, setup } = sandbox();
  assert.equal(setup('--yes').code, 0);
  const text = readFileSync(file, 'utf8');
  const res = setup('--yes');
  assert.equal(res.code, 0);
  assert.match(res.stdout, /No changes/);
  assert.equal(readFileSync(file, 'utf8'), text);
});

test('invalid JSON is refused and left untouched, with no temp file left', () => {
  const broken = '{ "model": "opus", ';
  const { config, file, setup } = sandbox(broken);
  const res = setup('--yes');
  assert.equal(res.code, 1);
  assert.match(res.stderr, /not valid JSON.*Nothing was written/s);
  assert.equal(readFileSync(file, 'utf8'), broken);
  assert.deepEqual(readdirSync(config), ['settings.json']);
});

test('a JSON value that is not an object is refused', () => {
  const { file, setup } = sandbox('[1, 2]');
  assert.equal(setup('--yes').code, 1);
  assert.equal(readFileSync(file, 'utf8'), '[1, 2]');
});

test('an unknown preset or argument writes nothing', () => {
  const { file, setup } = sandbox();
  assert.equal(setup('--preset', 'everything', '--yes').code, 1);
  assert.equal(setup('--force').code, 1);
  assert.equal(existsSync(file), false);
});

test('without CLAUDE_CONFIG_DIR it uses $HOME/.claude', () => {
  const home = tempDir();
  const res = run('scripts/setup.mjs', { args: ['--yes'], env: { HOME: home } });
  assert.equal(res.code, 0, res.stderr);
  assert.ok(load(join(home, '.claude', 'settings.json')).autoMode);
});

test('a symlinked settings.json keeps its link; the real file is replaced and keeps its mode', () => {
  const { home, config, setup } = sandbox();
  const real = join(home, 'dotfiles-settings.json');
  writeFileSync(real, '{"model": "opus"}');
  chmodSync(real, 0o640);
  const link = join(config, 'settings.json');
  symlinkSync(real, link);
  assert.equal(setup('--yes').code, 0);
  assert.ok(lstatSync(link).isSymbolicLink());
  assert.equal(readlinkSync(link), real);
  assert.equal(load(real).model, 'opus');
  assert.ok(load(real).autoMode);
  assert.equal(statSync(real).mode & 0o777, 0o640);
});
