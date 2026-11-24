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

// Issue #401: Claude Code's background service (`claude daemon run`) keeps the environment of the `claude --bg` that
// started it, and every background session takes the service's, not its caller's (ps -E, 2026-11-20). Once a master
// (or a wake run from it) started the service, every worker it starts or wakes had ONSCOPE_MASTER and got this page.
// A background session's hooks get CLAUDE_JOB_DIR (read from a SessionStart hook of a `claude --bg`, 2.1.329).
test('a background session gets no master page, even with the master environment', () => {
  const ctx = start((data) => ({ ONSCOPE_MASTER: data, CLAUDE_JOB_DIR: join(data, 'jobs', 'efcfd842') }));
  assert.doesNotMatch(ctx, /onscope master/);
});

test('a normal session gets no master page', () => {
  const ctx = start(() => ({}));
  assert.doesNotMatch(ctx, /onscope master/);
});

// #591: a desktop master has no ONSCOPE_MASTER; worker.mjs records its id and folder in master-session.json.
const DSID = '9f8e7d6c-0000-4000-8000-000000000001';
test('a desktop session recorded as the master gets the page, not the "not the master" note; another id gets the note', () => {
  const ctxFor = (rec, sid = DSID) => {
    const home = tempDir();
    const data = join(home, 'config', 'onscope');
    const m = join(home, 'm');
    mkdirSync(data, { recursive: true });
    mkdirSync(m);
    writeFileSync(join(data, 'master-settings.json'), JSON.stringify({ env: { ONSCOPE_MASTER: data, ONSCOPE_CWD: realpathSync(m) } }));
    writeFileSync(join(data, 'master-session.json'), JSON.stringify({ at: '2026-11-24T00:00:00.000Z', cwd: realpathSync(m), ...rec }));
    const env = { HOME: home, CLAUDE_CONFIG_DIR: join(home, 'config'), CLAUDE_PLUGIN_ROOT: ROOT, CLAUDE_CODE_ENTRYPOINT: 'claude-desktop' };
    const res = run('skills/master/scripts/master-start.mjs', { env, input: JSON.stringify({ hook_event_name: 'SessionStart', session_id: sid, cwd: m }) });
    assert.equal(res.code, 0, res.stderr);
    return contextOf(res.stdout);
  };
  const ctx = ctxFor({ sessionId: DSID, desktop: true });
  assert.match(ctx, /# You are the onscope master/);
  assert.doesNotMatch(ctx, /this session is not the master/);
  for (const other of [ctxFor({ sessionId: '9f8e7d6c-0000-4000-8000-000000000002', desktop: true }), ctxFor({ sessionId: DSID })]) {
    assert.doesNotMatch(other, /# You are the onscope master/);
    assert.match(other, /this session is not the master/);
  }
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
