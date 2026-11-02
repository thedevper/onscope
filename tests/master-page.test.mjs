import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { ROOT, run, tempDir } from './helpers.mjs';

// Owner report 2026-11-02: the master did repo work itself and never started a worker. A master session
// (ONSCOPE_MASTER set by the master settings) gets the master page and its registered repos at start.
function start(extra = {}) {
  const home = tempDir();
  const data = join(home, 'config', 'onscope');
  mkdirSync(data, { recursive: true });
  writeFileSync(join(data, 'broker.json'), JSON.stringify({ version: 1, repos: ['/work/shop-api', '/work/shop-web'] }));
  const env = { HOME: home, CLAUDE_CONFIG_DIR: join(home, 'config'), CLAUDE_PLUGIN_ROOT: ROOT, ...extra(data) };
  const res = run('scripts/session-start.mjs', { env, input: JSON.stringify({ hook_event_name: 'SessionStart', session_id: 's1', cwd: join(home, 'm') }) });
  assert.equal(res.code, 0, res.stderr);
  return JSON.parse(res.stdout).hookSpecificOutput.additionalContext;
}

test('a master session gets the master page and its registered repos', () => {
  const ctx = start((data) => ({ ONSCOPE_MASTER: data }));
  assert.match(ctx, /# You are the onscope master/);
  assert.match(ctx, /Repo changes go to workers/);
  assert.match(ctx, /- \/work\/shop-api\n- \/work\/shop-web/);
});

test('a normal session gets no master page', () => {
  const ctx = start(() => ({}));
  assert.doesNotMatch(ctx, /onscope master/);
});

test('a master with no readable broker.json still gets the page', () => {
  const ctx = start(() => ({ ONSCOPE_MASTER: '/nonexistent' }));
  assert.match(ctx, /# You are the onscope master/);
  assert.match(ctx, /- none yet/);
});
