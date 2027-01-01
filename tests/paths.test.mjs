import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { readdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { endChild, ROOT, tempDir } from './helpers.mjs';
import { writeText } from '../skills/map/scripts/store.mjs';

const WIN = process.platform === 'win32';
const PATHS = JSON.stringify(pathToFileURL(join(ROOT, 'scripts/lib/paths.mjs')).href); // a URL: import() takes no C:\ path

// Load paths.mjs in a child process so each case gets its own environment.
function paths(env) {
  const code = `import(${PATHS}).then((p) => console.log(JSON.stringify({ config: p.configDir(), settings: p.settingsPath(), data: p.dataDir() })))`;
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
  const code = `import(${PATHS}).then((p) => console.log(JSON.stringify([p.setupStatePath(), p.dataDir()])))`;
  const res = spawnSync(process.execPath, ['--input-type=module', '-e', code], { env: { PATH: process.env.PATH, HOME: home }, encoding: 'utf8' });
  const [state, data] = JSON.parse(res.stdout);
  assert.equal(state, join(data, 'setup-state.json'));
});

// A set CLAUDE_CONFIG_DIR names the profile Claude Code uses; falling back to another one
// would write the safety rules into a profile the user did not point at.
test('a relative or root CLAUDE_CONFIG_DIR is refused, never replaced; a set one is normalised', () => {
  const home = tempDir();
  for (const bad of ['relcfg', './relcfg', '/', '//']) {
    const code = `import(${PATHS}).then((p) => p.configDir())`;
    const res = spawnSync(process.execPath, ['--input-type=module', '-e', code], { env: { PATH: process.env.PATH, HOME: home, CLAUDE_CONFIG_DIR: bad }, encoding: 'utf8' });
    assert.notEqual(res.status, 0, bad);
    assert.match(res.stderr, /CLAUDE_CONFIG_DIR must be an absolute path/, bad);
  }
  const config = join(home, 'example-config');
  assert.equal(paths({ HOME: home, CLAUDE_CONFIG_DIR: config + '/sub/../' }).config, config);
});

// On Windows / names no drive, so it is no home there.
test('HOME=/ is a real home (root in a container): /.claude; on Windows it is the account\'s home instead', () => {
  assert.equal(paths({ HOME: '/' }).config, WIN ? join(homedir(), '.claude') : '/.claude');
});

test('an empty or relative HOME never gives a relative config dir', () => {
  for (const home of ['', 'relhome']) {
    const p = paths({ HOME: home });
    assert.ok(isAbsolute(p.config), `${JSON.stringify(home)} gave ${p.config}`);
    assert.ok(isAbsolute(p.data));
  }
});

// Git Bash writes C:\Users\x as /c/Users/x, which Windows' own path rules read as C:\c\Users\x.
test('on Windows a path with no drive is refused as CLAUDE_CONFIG_DIR and falls back as HOME; elsewhere it is a plain path', () => {
  const home = paths({ HOME: '/c/Users/x' }).config;
  const code = `import(${PATHS}).then((p) => console.log(p.configDir()))`;
  const set = spawnSync(process.execPath, ['--input-type=module', '-e', code], { env: { PATH: process.env.PATH, CLAUDE_CONFIG_DIR: '/c/Users/x/cfg' }, encoding: 'utf8' });
  if (WIN) {
    assert.equal(home, join(homedir(), '.claude'));
    assert.notEqual(set.status, 0);
    assert.match(set.stderr, /CLAUDE_CONFIG_DIR must be an absolute path/);
  } else {
    assert.equal(home, '/c/Users/x/.claude');
    assert.equal(set.stdout.trim(), '/c/Users/x/cfg');
  }
});

test('with no usable HOME and no passwd entry, a clear error, not a raw system error', () => {
  const code = `import(${PATHS}).then((p) => p.configDir())`;
  const res = spawnSync(process.execPath, ['--require', join(ROOT, 'tests/fixtures/no-passwd.cjs'), '--input-type=module', '-e', code], { env: { PATH: process.env.PATH, HOME: '' }, encoding: 'utf8' });
  assert.notEqual(res.status, 0);
  assert.match(res.stderr, /no usable home folder: set HOME or CLAUDE_CONFIG_DIR/);
  assert.doesNotMatch(res.stderr, /uv_os_get_passwd/);
});

// Windows refuses to rename over a file another process holds open, even for a read (tests/io.test.mjs has the JSON files').
test('a map file saves while other processes read it over and over', async () => {
  const dir = tempDir();
  const file = join(dir, 'thread.md');
  writeText(file, 'n 0');
  const loop = `const { readFileSync } = require('node:fs'); process.stdout.write('up'); for (const end = Date.now() + 300_000; Date.now() < end;) readFileSync(process.argv[1], 'utf8');`;
  const readers = [1, 2].map(() => spawn(process.execPath, ['-e', loop, file], { stdio: ['ignore', 'pipe', 'inherit'] }));
  try {
    await Promise.all(readers.map((r) => once(r.stdout, 'data')));
    for (let n = 1; n <= 300; n++) writeText(file, `n ${n}`);
    assert.equal(readFileSync(file, 'utf8'), 'n 300');
    assert.deepEqual(readers.map((r) => r.exitCode), [null, null]);
    assert.deepEqual(readdirSync(dir), ['thread.md']);
  } finally {
    await Promise.all(readers.map((r) => endChild(r)));
  }
});
