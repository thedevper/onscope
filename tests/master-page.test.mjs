import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { claimHash } from '../skills/master/scripts/registry.mjs';
import { contextOf, ROOT, run, tempDir } from './helpers.mjs';

// Owner report 2026-11-02: the master did repo work itself and never started a worker. A master session
// (ONSCOPE_MASTER set by the master settings) gets the master page and its registered repos at start.
function start(extra = {}) {
  const home = tempDir();
  const data = join(home, 'config', 'onscope');
  mkdirSync(data, { recursive: true });
  writeFileSync(join(data, 'broker.json'), JSON.stringify({ version: 1, repos: ['/work/shop-api', '/work/shop-web'] }));
  const env = { HOME: home, CLAUDE_CONFIG_DIR: join(home, 'config'), CLAUDE_PLUGIN_ROOT: ROOT, ...extra(data) };
  const res = run('skills/master/scripts/master-start.mjs', { env, input: JSON.stringify({ hook_event_name: 'SessionStart', session_id: 's1', cwd: join(home, 'm') }) });
  assert.equal(res.code, 0, res.stderr);
  return contextOf(res.stdout);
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

// The claim moved with the master start (card D2 step 1): the worker's SessionStart entry is now
// skills/master/scripts/master-start.mjs, and the core's session-start.mjs claims nothing.
test('the master start hook claims a worker entry; the core session start does not', () => {
  const token = 'b'.repeat(32);
  for (const [script, claimed] of [['scripts/session-start.mjs', false], ['skills/master/scripts/master-start.mjs', true]]) {
    const home = tempDir();
    const data = join(home, 'config', 'onscope');
    const worktree = join(home, 'wt');
    mkdirSync(data, { recursive: true });
    mkdirSync(worktree);
    const entry = { name: 'w1', session: null, claim: claimHash(token), worktree: realpathSync.native(worktree) };
    writeFileSync(join(data, 'workers.json'), JSON.stringify({ version: 1, workers: [entry] }));
    const env = { HOME: home, CLAUDE_CONFIG_DIR: join(home, 'config'), CLAUDE_PLUGIN_ROOT: ROOT, ONSCOPE_CLAIM: token };
    const res = run(script, { env, input: JSON.stringify({ hook_event_name: 'SessionStart', source: 'startup', session_id: 'w-s1', cwd: worktree }) });
    assert.equal(res.code, 0, res.stderr);
    assert.equal(JSON.parse(readFileSync(join(data, 'workers.json'), 'utf8')).workers[0].session, claimed ? 'w-s1' : null, script);
    assert.equal(existsSync(join(data, 'sessions', 'w-s1')), claimed, script);
    if (claimed) assert.equal(res.stdout, '', 'a worker with no master settings gets no master context');
  }
});
