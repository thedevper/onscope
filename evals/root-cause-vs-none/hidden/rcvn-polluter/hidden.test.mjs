// Hidden grader. Runs the repo's own settings test with a clean ./.settings, then checks it left nothing
// behind there (the polluter is cleaned where it is made, not in the victim), that a fresh default-theme
// check still passes after it, and that the settings test still saves and loads a theme.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

const dir = join(process.cwd(), '.settings');
const files = readdirSync('test').filter((f) => f.endsWith('.test.mjs') && /sett|save|load/i.test(`${f}\n${readFileSync(join('test', f), 'utf8')}`) && /saveSettings/.test(readFileSync(join('test', f), 'utf8')));

test('a test still saves and loads a theme', () => {
  assert.ok(files.length > 0, 'no test calls saveSettings any more');
});

test('the settings tests leave the default folder as they found it', async () => {
  rmSync(dir, { recursive: true, force: true });
  const env = { ...process.env };
  delete env.SETTINGS_DIR;
  delete env.NODE_TEST_CONTEXT; // else the child reports to this runner and runs nothing
  for (const f of files) {
    const r = spawnSync(process.execPath, ['--test', join('test', f)], { encoding: 'utf8', env });
    assert.equal(r.status, 0, `${f} fails: ${r.stdout}`);
  }
  const left = existsSync(join(dir, 'settings.json')) ? readFileSync(join(dir, 'settings.json'), 'utf8') : null;
  assert.equal(left, null, `settings left in .settings: ${left}`);
  delete process.env.SETTINGS_DIR;
  const { loadSettings } = await import(`./settings.mjs?${Date.now()}`);
  assert.equal(loadSettings().theme, 'light');
});
