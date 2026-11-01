import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { test } from 'node:test';
import { ROOT, tempDir } from './helpers.mjs';

// Load paths.mjs in a child process so each case gets its own environment.
function paths(env) {
  const code = `import(${JSON.stringify(join(ROOT, 'scripts/lib/paths.mjs'))}).then((p) => console.log(JSON.stringify({ config: p.configDir(), settings: p.settingsPath(), data: p.dataDir() })))`;
  const res = spawnSync(process.execPath, ['--input-type=module', '-e', code], { env: { PATH: process.env.PATH, ...env }, encoding: 'utf8' });
  assert.equal(res.status, 0, res.stderr);
  return JSON.parse(res.stdout);
}

test('CLAUDE_CONFIG_DIR wins over HOME', () => {
  const home = tempDir();
  const config = join(home, 'example-config');
  const p = paths({ HOME: home, CLAUDE_CONFIG_DIR: config });
  assert.equal(p.config, config);
  assert.equal(p.settings, join(config, 'settings.json'));
});

test('HOME/.claude without CLAUDE_CONFIG_DIR', () => {
  const home = tempDir();
  assert.equal(paths({ HOME: home }).config, join(home, '.claude'));
});

// Hooks get CLAUDE_PLUGIN_DATA; mods and the model's Bash do not. Data must land in one
// place in every one of those runs, whatever the marketplace is called.
test('data is <config>/onscope whether or not CLAUDE_PLUGIN_DATA is set', () => {
  const home = tempDir();
  const config = join(home, 'example-config');
  const want = join(config, 'onscope');
  assert.equal(paths({ HOME: home, CLAUDE_CONFIG_DIR: config }).data, want);
  assert.equal(paths({ HOME: home, CLAUDE_CONFIG_DIR: config, CLAUDE_PLUGIN_DATA: join(config, 'plugins', 'data', 'onscope-inline') }).data, want);
  assert.equal(paths({ HOME: home, CLAUDE_CONFIG_DIR: config, CLAUDE_PLUGIN_DATA: join(home, 'elsewhere') }).data, want);
});

test('with no CLAUDE_CONFIG_DIR, a hook finds the config dir from CLAUDE_PLUGIN_DATA', () => {
  const home = tempDir();
  const config = join(home, 'example-config');
  const p = paths({ HOME: home, CLAUDE_PLUGIN_DATA: join(config, 'plugins', 'data', 'onscope-some-market') });
  assert.equal(p.config, config);
  assert.equal(p.data, join(config, 'onscope'));
  // A CLAUDE_PLUGIN_DATA of another shape, or an empty one, is ignored.
  assert.equal(paths({ HOME: home, CLAUDE_PLUGIN_DATA: join(home, 'elsewhere') }).config, join(home, '.claude'));
  assert.equal(paths({ HOME: home, CLAUDE_PLUGIN_DATA: '' }).config, join(home, '.claude'));
  assert.equal(paths({ HOME: home, CLAUDE_CONFIG_DIR: '' }).config, join(home, '.claude'));
});

test('the documented trailing slash works; relative, root-level or id-less values fall back', () => {
  const home = tempDir();
  const config = join(home, 'example-config');
  const fallback = join(home, '.claude');
  assert.equal(paths({ HOME: home, CLAUDE_PLUGIN_DATA: join(config, 'plugins', 'data', 'onscope-x') + '/' }).config, config);
  for (const bad of ['plugins/data/x', 'relative/plugins/data/x', '/plugins/data/x', join(config, 'plugins', 'data'), '~/plugins/data/x']) {
    assert.equal(paths({ HOME: home, CLAUDE_PLUGIN_DATA: bad }).config, fallback, bad);
  }
  // A path with .. is normalised before it is read.
  assert.equal(paths({ HOME: home, CLAUDE_PLUGIN_DATA: config + '/sub/../plugins/data/x' }).config, config);
});

test('setup-state.json sits in the data dir', () => {
  const home = tempDir();
  const code = `import(${JSON.stringify(join(ROOT, 'scripts/lib/paths.mjs'))}).then((p) => console.log(JSON.stringify([p.setupStatePath(), p.dataDir()])))`;
  const res = spawnSync(process.execPath, ['--input-type=module', '-e', code], { env: { PATH: process.env.PATH, HOME: home }, encoding: 'utf8' });
  const [state, data] = JSON.parse(res.stdout);
  assert.equal(state, join(data, 'setup-state.json'));
});

// A set CLAUDE_CONFIG_DIR names the profile Claude Code uses; falling back to another one
// would write the safety rules into a profile the user did not point at.
test('a relative or root CLAUDE_CONFIG_DIR is refused, never replaced; a set one is normalised', () => {
  const home = tempDir();
  for (const bad of ['relcfg', './relcfg', '/', '//']) {
    const code = `import(${JSON.stringify(join(ROOT, 'scripts/lib/paths.mjs'))}).then((p) => p.configDir())`;
    const res = spawnSync(process.execPath, ['--input-type=module', '-e', code], { env: { PATH: process.env.PATH, HOME: home, CLAUDE_CONFIG_DIR: bad }, encoding: 'utf8' });
    assert.notEqual(res.status, 0, bad);
    assert.match(res.stderr, /CLAUDE_CONFIG_DIR must be an absolute path/, bad);
  }
  const config = join(home, 'example-config');
  assert.equal(paths({ HOME: home, CLAUDE_CONFIG_DIR: config + '/sub/../' }).config, config);
});

test('HOME=/ is a real home (root in a container): /.claude', () => {
  assert.equal(paths({ HOME: '/' }).config, '/.claude');
});

test('an empty or relative HOME never gives a relative config dir', () => {
  for (const home of ['', 'relhome']) {
    const p = paths({ HOME: home });
    assert.ok(p.config.startsWith('/'), `${JSON.stringify(home)} gave ${p.config}`);
    assert.ok(p.data.startsWith('/'));
  }
});

test('with no usable HOME and no passwd entry, a clear error, not a raw system error', () => {
  const code = `import(${JSON.stringify(join(ROOT, 'scripts/lib/paths.mjs'))}).then((p) => p.configDir())`;
  const res = spawnSync(process.execPath, ['--require', join(ROOT, 'tests/fixtures/no-passwd.cjs'), '--input-type=module', '-e', code], { env: { PATH: process.env.PATH, HOME: '' }, encoding: 'utf8' });
  assert.notEqual(res.status, 0);
  assert.match(res.stderr, /no usable home folder: set HOME or CLAUDE_CONFIG_DIR/);
  assert.doesNotMatch(res.stderr, /uv_os_get_passwd/);
});
