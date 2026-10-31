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

test('HOME/.claude without CLAUDE_CONFIG_DIR; CLAUDE_PLUGIN_DATA wins for data', () => {
  const home = tempDir();
  assert.equal(paths({ HOME: home }).config, join(home, '.claude'));
  assert.equal(paths({ HOME: home }).data, join(home, '.claude', 'plugins', 'data', 'onscope-onscope'));
  const data = join(home, 'example-data');
  assert.equal(paths({ HOME: home, CLAUDE_PLUGIN_DATA: data }).data, data);
});
