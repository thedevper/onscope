import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, lstatSync, rmSync, mkdirSync, readdirSync, readFileSync, readlinkSync, realpathSync, statSync, symlinkSync, writeFileSync, chmodSync } from 'node:fs';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { test } from 'node:test';
import { ROOT, run, tempDir } from './helpers.mjs';

const PUSH_ASK = 'Bash(git push *)';
const INSTALL_ASK = ['Bash(claude plugin install *)', 'Bash(claude plugin marketplace add *)', 'Bash(git clone -q -- *)'];
// A safety switch changes only after the owner allows it in the permission prompt (auto mode too).
const SAFETY_ASK = 'Bash(node *safety.mjs* set *)';
const ALWAYS_ASK = [...INSTALL_ASK, SAFETY_ASK];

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
  assert.deepEqual(s.permissions.ask, [PUSH_ASK, ...ALWAYS_ASK]);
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
  assert.equal(s.permissions.defaultMode, 'auto', 'owner decision 2026-11-01: setup turns auto mode on');
  assert.deepEqual(s.permissions.ask, ['Bash(make deploy *)', PUSH_ASK, ...ALWAYS_ASK]);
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
  assert.deepEqual(s.permissions.ask, ['Bash(make deploy *)', ...ALWAYS_ASK]);
  assert.ok(s.autoMode.allow.some((r) => /push/.test(r)));

  assert.equal(setup('--preset', 'default', '--yes').code, 0);
  s = load(file);
  assert.deepEqual(s.permissions.ask, ['Bash(make deploy *)', ...ALWAYS_ASK, PUSH_ASK], 'entries added later go last');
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

const STATE = (config) => join(config, 'onscope', 'setup-state.json');

test('both presets turn auto mode on', () => {
  for (const preset of ['default', 'owner']) {
    const { file, setup } = sandbox();
    assert.equal(setup('--preset', preset, '--yes').code, 0);
    assert.equal(load(file).permissions.defaultMode, 'auto', preset);
  }
});

test('a different defaultMode is shown in the diff and changes only with --yes', () => {
  const { file, setup } = sandbox({ permissions: { defaultMode: 'plan' } });
  const res = setup();
  assert.equal(res.code, 0, res.stderr);
  assert.match(res.stdout, /^- .*"defaultMode": "plan"/m);
  assert.match(res.stdout, /^\+ .*"defaultMode": "auto"/m);
  assert.match(res.stdout, /defaultMode.*plan.*auto/i, 'a plain-words note names the change');
  assert.equal(load(file).permissions.defaultMode, 'plan');
  assert.equal(setup('--yes').code, 0);
  assert.equal(load(file).permissions.defaultMode, 'auto');
});

test('the FULL CONTROL line is soft_deny so user intent can clear it; money stays hard_deny', () => {
  const { file, setup } = sandbox();
  assert.equal(setup('--yes').code, 0);
  const s = load(file);
  assert.ok(s.autoMode.soft_deny.some((r) => /FULL CONTROL/.test(r)));
  assert.ok(!s.autoMode.hard_deny.some((r) => /FULL CONTROL|production/i.test(r)));
  assert.ok(s.autoMode.hard_deny.some((r) => /money/i.test(r)));
});

test('a push ask rule the user had before onscope survives a preset switch', () => {
  const { config, file, setup } = sandbox({ permissions: { ask: [PUSH_ASK] } });
  const first = setup('--yes');
  assert.equal(first.code, 0, first.stderr);
  assert.doesNotMatch(first.stdout, /^Note: kept/m, 'the default preset wants the entry anyway: no note');
  assert.ok(existsSync(STATE(config)), 'onscope records what it added');
  const again = setup('--yes');
  assert.match(again.stdout, /No changes/);
  assert.doesNotMatch(again.stdout, /^Note: kept/m, 'no note on a run that would not remove it');
  const owner = setup('--preset', 'owner', '--yes');
  assert.equal(owner.code, 0, owner.stderr);
  assert.match(owner.stdout, /^Note: kept.*Bash\(git push \*\).*before onscope/im, 'note only where it would otherwise be removed');
  assert.deepEqual(load(file).permissions.ask, [PUSH_ASK, ...ALWAYS_ASK]);
});

test('the state file stays in the config dir whether or not CLAUDE_PLUGIN_DATA is set', () => {
  const home = tempDir();
  const config = join(home, 'c');
  const data = join(home, 'plugin-data');
  const res = run('scripts/setup.mjs', { args: ['--preset', 'owner', '--yes'], env: { HOME: home, CLAUDE_CONFIG_DIR: config, CLAUDE_PLUGIN_DATA: data } });
  assert.equal(res.code, 0, res.stderr);
  assert.ok(load(STATE(config)).added['autoMode.allow'].some((r) => /push/.test(r)));
  assert.equal(existsSync(join(data, 'setup-state.json')), false);
  const next = run('scripts/setup.mjs', { args: ['--preset', 'default', '--yes'], env: { HOME: home, CLAUDE_CONFIG_DIR: config } });
  assert.equal(next.code, 0, next.stderr);
  assert.ok(!load(join(config, 'settings.json')).autoMode.allow.some((r) => /push/.test(r)), 'the push allow onscope added is removed');
  assert.doesNotMatch(next.stdout, /^Note: kept/m);
});

test('no settings.json before onscope: no backup is ever made or claimed', () => {
  const { config, file, setup } = sandbox();
  const first = setup('--yes');
  assert.equal(first.code, 0, first.stderr);
  assert.equal(load(STATE(config)).original, 'none');
  const second = setup('--preset', 'owner', '--yes');
  assert.equal(second.code, 0, second.stderr);
  assert.equal(existsSync(`${file}.onscope-backup`), false);
  assert.doesNotMatch(second.stdout, /as it was before onscope/);
  assert.match(second.stdout, /no settings\.json before onscope/);
});

test('a backup deleted after the first run is not recreated from onscope\'s own file', () => {
  const { file, setup } = sandbox({ model: 'opus' });
  assert.equal(setup('--yes').code, 0);
  rmSync(`${file}.onscope-backup`);
  const res = setup('--preset', 'owner', '--yes');
  assert.equal(res.code, 0, res.stderr);
  assert.equal(existsSync(`${file}.onscope-backup`), false);
  assert.doesNotMatch(res.stdout, /as it was before onscope/);
});

test('a dangling settings.json symlink is refused, dry run and --yes', () => {
  const { home, config, setup } = sandbox();
  const link = join(config, 'settings.json');
  symlinkSync(join(home, 'gone', 'settings.json'), link);
  for (const args of [[], ['--yes']]) {
    const res = setup(...args);
    assert.equal(res.code, 1, args.join(' '));
    assert.match(res.stderr, /dangling/);
    assert.ok(lstatSync(link).isSymbolicLink());
    assert.equal(existsSync(link), false);
  }
});

test('the first backup is kept, never overwritten, and sits in the config dir', () => {
  const { home, config, setup } = sandbox();
  const real = join(home, 'dotfiles-settings.json');
  writeFileSync(real, '{"model": "opus"}');
  symlinkSync(real, join(config, 'settings.json'));
  assert.equal(setup('--yes').code, 0);
  assert.equal(setup('--preset', 'owner', '--yes').code, 0);
  assert.equal(readFileSync(join(config, 'settings.json.onscope-backup'), 'utf8'), '{"model": "opus"}');
  assert.equal(existsSync(`${real}.onscope-backup`), false);
});

test('a note says when the file formatting will change', () => {
  const compact = sandbox('{"model":"opus"}');
  assert.match(compact.setup().stdout, /formatting/i);
  const pretty = sandbox(JSON.stringify({ model: 'opus' }, null, 2) + '\n');
  assert.doesNotMatch(pretty.setup().stdout, /formatting/i);
});

test('a managed key that is not an array is refused, not overwritten', () => {
  const text = '{"permissions": {"ask": "Bash(make deploy *)"}}';
  const { file, setup } = sandbox(text);
  const res = setup('--yes');
  assert.equal(res.code, 1);
  assert.match(res.stderr, /permissions\.ask.*array/);
  assert.equal(readFileSync(file, 'utf8'), text);
});

test('a failed record write never leads to a backup of onscope\'s own file', () => {
  const { file, setup, home, config } = sandbox();
  const preload = join(import.meta.dirname, 'fixtures', 'fail-state-rename.mjs');
  const failed = run('scripts/setup.mjs', { args: ['--yes'], env: { HOME: home, CLAUDE_CONFIG_DIR: config, NODE_OPTIONS: `--import=${preload}` } });
  assert.notEqual(failed.code, 0, 'the record write failure is reported');
  const again = setup('--yes');
  assert.equal(again.code, 0, again.stderr);
  assert.equal(existsSync(`${file}.onscope-backup`), false, 'no backup made from onscope\'s own output');
  assert.doesNotMatch(again.stdout, /as it was before onscope is kept/);
  assert.match(again.stdout, /no settings\.json before onscope/);
});

test('a failed settings write leaves the record as it was', () => {
  const { setup, home, config } = sandbox();
  const preload = join(import.meta.dirname, 'fixtures', 'fail-settings-rename.mjs');
  const env = { HOME: home, CLAUDE_CONFIG_DIR: config, NODE_OPTIONS: `--import=${preload}` };
  const state = join(config, 'onscope', 'setup-state.json');
  const failedFirst = run('scripts/setup.mjs', { args: ['--yes'], env });
  assert.notEqual(failedFirst.code, 0);
  assert.equal(existsSync(state), false, 'no record claims a first run that never wrote');
  assert.equal(setup('--yes').code, 0);
  const recorded = readFileSync(state, 'utf8');
  const failedSwitch = run('scripts/setup.mjs', { args: ['--yes', '--preset', 'owner'], env });
  assert.notEqual(failedSwitch.code, 0);
  assert.equal(readFileSync(state, 'utf8'), recorded, 'the record is restored byte for byte');
});

test('a backup copy that dies halfway never stands in for the original', () => {
  const original = '{\n  "theme": "dark",\n  "model": "opus"\n}\n';
  const { file, setup, home, config } = sandbox(original);
  const preload = join(import.meta.dirname, 'fixtures', 'fail-backup-copy.mjs');
  const failed = run('scripts/setup.mjs', { args: ['--yes'], env: { HOME: home, CLAUDE_CONFIG_DIR: config, NODE_OPTIONS: `--import=${preload}` } });
  assert.notEqual(failed.code, 0);
  assert.equal(readFileSync(file, 'utf8'), original, 'settings untouched when the backup failed');
  assert.deepEqual(readdirSync(config).filter((n) => n.includes('onscope-backup')), [], 'no partial backup left');
  assert.equal(setup('--yes').code, 0);
  assert.equal(readFileSync(`${file}.onscope-backup`, 'utf8'), original);
});

test('a failed first run removes the backup it made, so the next first run backs up the current file', () => {
  const { file, setup, home, config } = sandbox({ theme: 'dark' });
  const preload = join(import.meta.dirname, 'fixtures', 'fail-settings-rename.mjs');
  const failed = run('scripts/setup.mjs', { args: ['--yes'], env: { HOME: home, CLAUDE_CONFIG_DIR: config, NODE_OPTIONS: `--import=${preload}` } });
  assert.notEqual(failed.code, 0);
  assert.equal(existsSync(`${file}.onscope-backup`), false, 'the backup made by the failed run is gone');
  const edited = '{\n  "theme": "light"\n}\n';
  writeFileSync(file, edited);
  assert.equal(setup('--yes').code, 0);
  assert.equal(readFileSync(`${file}.onscope-backup`, 'utf8'), edited);
});

test('a failed record write on a first run also removes the backup it made', () => {
  const { file, setup, home, config } = sandbox({ theme: 'dark' });
  const preload = join(import.meta.dirname, 'fixtures', 'fail-state-rename.mjs');
  const failed = run('scripts/setup.mjs', { args: ['--yes'], env: { HOME: home, CLAUDE_CONFIG_DIR: config, NODE_OPTIONS: `--import=${preload}` } });
  assert.notEqual(failed.code, 0);
  assert.equal(existsSync(`${file}.onscope-backup`), false);
  const edited = '{\n  "theme": "light"\n}\n';
  writeFileSync(file, edited);
  assert.equal(setup('--yes').code, 0);
  assert.equal(readFileSync(`${file}.onscope-backup`, 'utf8'), edited);
});

test('a dangling setup-state.json link is refused up front and never removed', () => {
  const { setup, config } = sandbox({ theme: 'dark' });
  mkdirSync(join(config, 'onscope'));
  const link = join(config, 'onscope', 'setup-state.json');
  symlinkSync(join(config, 'missing', 'state.json'), link);
  const res = setup('--yes');
  assert.notEqual(res.code, 0);
  assert.match(res.stderr + res.stdout, /dangling symlink/);
  assert.equal(lstatSync(link).isSymbolicLink(), true, 'the user\'s link is kept');
});

test('a dangling backup link is refused up front and never replaced', () => {
  const { file, setup, config } = sandbox({ theme: 'dark' });
  const link = `${file}.onscope-backup`;
  symlinkSync(join(config, 'missing', 'backup.json'), link);
  const res = setup('--yes');
  assert.notEqual(res.code, 0);
  assert.match(res.stderr + res.stdout, /dangling symlink/);
  assert.equal(lstatSync(link).isSymbolicLink(), true, 'the user\'s link is kept');
  assert.deepEqual(load(file), { theme: 'dark' }, 'settings untouched');
});

test('a later run ignores a dangling backup link, since it never writes the backup', () => {
  const { file, setup, config } = sandbox({ theme: 'dark' });
  assert.equal(setup('--yes').code, 0);
  rmSync(`${file}.onscope-backup`);
  symlinkSync(join(config, 'missing', 'backup.json'), `${file}.onscope-backup`);
  const res = setup('--yes', '--preset', 'owner');
  assert.equal(res.code, 0, res.stderr);
  assert.equal(lstatSync(`${file}.onscope-backup`).isSymbolicLink(), true);
});

test('a relative or root CLAUDE_CONFIG_DIR stops setup before anything is written', () => {
  for (const bad of ['relcfg', '/']) {
    const home = tempDir();
    const res = run('scripts/setup.mjs', { args: ['--yes'], env: { HOME: home, CLAUDE_CONFIG_DIR: bad }, cwd: home });
    assert.equal(res.code, 1, bad);
    assert.match(res.stderr, /CLAUDE_CONFIG_DIR must be an absolute path.*Nothing was written/);
    assert.deepEqual(readdirSync(home), [], bad);
  }
});

test('both presets make every install recommend prints ask first', () => {
  for (const preset of ['default', 'owner']) {
    const { file, setup } = sandbox({});
    assert.equal(setup('--preset', preset, '--yes').code, 0);
    for (const rule of INSTALL_ASK) assert.ok(load(file).permissions.ask.includes(rule), `${preset}: ${rule}`);
  }
});

test('both presets make a safety switch change ask the owner first', () => {
  for (const preset of ['default', 'owner']) {
    const { file, setup } = sandbox({});
    assert.equal(setup('--preset', preset, '--yes').code, 0);
    assert.ok(load(file).permissions.ask.includes(SAFETY_ASK), preset);
  }
});

// The master start line of skills/master/SKILL.md, with the settings path shell-quoted: the owner types
// exactly this one line, so /setup prints it as it is, on every run.
const startLine = (file) => `claude --strict-mcp-config --mcp-config '{"mcpServers":{}}' --setting-sources user --settings '${file.replaceAll("'", `'\\''`)}' --name onscope-master`;

test('setup prints the master start line, quoted, and the folder the master settings were made for', () => {
  const { home, config, setup } = sandbox();
  for (const args of [[], ['--yes'], ['--yes']]) {
    const res = setup(...args);
    assert.equal(res.code, 0, res.stderr);
    const data = join(config, 'onscope');
    const real = existsSync(data) ? realpathSync.native(data) : data;
    assert.ok(res.stdout.includes(`\n  ${startLine(join(real, 'master-settings.json'))}\n`), res.stdout);
    assert.match(res.stdout, /master skill/);
  }
  const data = realpathSync.native(join(config, 'onscope'));
  const cwd = join(home, 'work', 'desk');
  writeFileSync(join(data, 'master-settings.json'), JSON.stringify({ env: { ONSCOPE_MASTER: data, ONSCOPE_CWD: cwd } }));
  const res = setup();
  assert.ok(res.stdout.includes(`Master session: start it in ${cwd} with this one line:\n  ${startLine(join(data, 'master-settings.json'))}\n`), res.stdout);
});

// The owner's login shell may be fish, which reads \\ and \' as escapes even inside single quotes: the line
// must split into the same words under sh and under fish.
const FISH = spawnSync('sh', ['-c', 'command -v fish'], { env: { PATH: `${process.env.PATH}:/opt/homebrew/bin:/usr/local/bin` }, encoding: 'utf8' }).stdout.trim();
const wordsIn = (shell, line) => {
  const res = spawnSync(shell, ['-c', `printf '%s\\n' ${line.slice('claude '.length)}`], { encoding: 'utf8' });
  assert.equal(res.status, 0, `${shell}: ${res.stderr}`);
  return res.stdout.trimEnd().split('\n');
};

test('the master start line survives a config folder name with quotes, $ and spaces, in sh and fish', (t) => {
  const home = tempDir();
  const config = join(home, `it's $HOME "cfg"`);
  mkdirSync(join(config, 'onscope'), { recursive: true });
  const res = run('scripts/setup.mjs', { env: { HOME: home, CLAUDE_CONFIG_DIR: config } });
  assert.equal(res.code, 0, res.stderr);
  const line = res.stdout.split('\n').find((l) => l.trim().startsWith('claude --strict-mcp-config')).trim();
  const want = ['--strict-mcp-config', '--mcp-config', '{"mcpServers":{}}', '--setting-sources', 'user', '--settings', join(realpathSync.native(join(config, 'onscope')), 'master-settings.json'), '--name', 'onscope-master'];
  assert.deepEqual(wordsIn('sh', line), want, 'sh');
  if (!FISH) return t.skip('fish is not installed, so the fish half of this test did not run');
  assert.deepEqual(wordsIn(FISH, line), want, 'fish');
});

test('a config folder with a backslash: no master start line, a clear refusal, and a completed write is not mislabelled', () => {
  const home = tempDir();
  const config = join(home, 'cfg\\x');
  mkdirSync(config, { recursive: true });
  const res = run('scripts/setup.mjs', { args: ['--yes'], env: { HOME: home, CLAUDE_CONFIG_DIR: config } });
  assert.equal(res.code, 0, res.stderr);
  assert.match(res.stdout, /Written\./);
  assert.doesNotMatch(res.stdout + res.stderr, /Nothing was written/);
  assert.doesNotMatch(res.stdout, /claude --strict-mcp-config/);
  assert.match(res.stdout, /Master session: no start line: .*backslash/);
  assert.ok(existsSync(join(config, 'settings.json')));
});

test('setup and recommend refuse when their state folder cannot be searched, instead of treating the state as missing', (t) => {
  const { home, config, file, setup } = sandbox({ model: 'opus' });
  assert.equal(setup('--yes').code, 0);
  const data = join(config, 'onscope');
  const settings = readFileSync(file, 'utf8');
  const state = readFileSync(join(data, 'setup-state.json'), 'utf8');
  chmodSync(data, 0o000);
  try {
    if (process.getuid?.() === 0) return t.skip('root ignores modes');
    for (const res of [setup('--yes'), setup(), run('scripts/recommend.mjs', { args: ['answer', 'context7', 'yes', '--global'], env: { HOME: home, CLAUDE_CONFIG_DIR: config } })]) {
      assert.notEqual(res.code, 0, res.stdout);
      assert.match(res.stdout + res.stderr, /could not be read \(EACCES\)/);
    }
  } finally {
    chmodSync(data, 0o755);
  }
  assert.equal(readFileSync(file, 'utf8'), settings);
  assert.equal(readFileSync(join(data, 'setup-state.json'), 'utf8'), state);
});

test('two first runs at once: the failing one never removes the record or the only backup of the other', async () => {
  const original = '{\n  "model": "opus"\n}\n';
  const { home, config, file } = sandbox(original);
  const env = { PATH: process.env.PATH, HOME: home, CLAUDE_CONFIG_DIR: config };
  const go = (extra) => new Promise((resolve) => {
    const p = spawn(process.execPath, [join(ROOT, 'scripts', 'setup.mjs'), '--yes'], { env: { ...env, ...extra } });
    p.on('close', resolve);
  });
  const failing = go({ NODE_OPTIONS: `--import=${join(ROOT, 'tests', 'fixtures', 'slow-fail-settings-rename.mjs')}` });
  await new Promise((r) => setTimeout(r, 400));
  const second = go({}); // starts while the first is still in its slow settings write
  const [a, b] = [await failing, await second];
  assert.equal(a, 1, 'the run whose settings write fails exits 1');
  assert.equal(b, 0);
  assert.ok(existsSync(join(config, 'onscope', 'setup-state.json')), 'the record of the run that wrote survives');
  assert.equal(readFileSync(`${file}.onscope-backup`, 'utf8'), original, 'the only pristine backup survives');
  assert.ok(load(file).autoMode);
});
