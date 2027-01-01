// The line that starts a worker (scripts/harness/claude-code.mjs), and what its answer means.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { bgArgs, spawnBg } from '../scripts/harness/claude-code.mjs';
import { gitIn, run, setup, start, withOrigin, workers } from './lib/worker-fixture.mjs';

test('a worker start builds claude --bg arguments and reports a timeout as one', () => {
  assert.deepEqual(bgArgs({ settings: 's.json', name: 'w', model: 'haiku', prompt: 'p' }), ['--bg', '--permission-mode', 'bypassPermissions', '--settings', 's.json', '--name', 'w', '--model', 'haiku', 'p']);
  assert.deepEqual(bgArgs({ settings: 's.json', name: 'w', prompt: 'p', noChrome: true }), ['--bg', '--permission-mode', 'bypassPermissions', '--no-chrome', '--settings', 's.json', '--name', 'w', 'p']);
  const seen = [];
  const r = spawnBg({ claude: '/bin/claude', cwd: '/w', env: {}, settings: 's', name: 'w', prompt: 'p' }, (...a) => (seen.push(a), { status: 0, stdout: 'backgrounded · 0123abcd · w' }));
  assert.deepEqual(r, { job: '0123abcd' });
  assert.deepEqual(seen[0][1], bgArgs({ settings: 's', name: 'w', prompt: 'p' }));
  assert.deepEqual(spawnBg({ claude: 'c', name: 'w', settings: 's', prompt: 'p' }, () => ({ status: null, error: { code: 'ETIMEDOUT' } })), { job: '', timedOut: true });
  assert.throws(() => spawnBg({ claude: 'c', name: 'w', settings: 's', prompt: 'p' }, () => ({ status: 1, stderr: 'Workspace not trusted' })), /did not start w: Workspace not trusted/);
  assert.throws(() => spawnBg({ claude: 'c', name: 'w', settings: 's', prompt: 'p' }, () => ({ status: 1, stderr: 'Starting background service…\nWorkspace not trusted\nmore' })), /did not start w: Workspace not trusted$/);
});

test('--harness is an unknown option, and a headless row an older onscope left is read and ended', () => {
  const s = setup();
  withOrigin(s);
  const no = start(s, 'refund', ['--harness', 'agy']);
  assert.equal(no.code, 1);
  assert.match(no.stderr, /Unknown option '--harness'/);
  assert.deepEqual(workers(s), []);
  const tree = join(s.repo, '.claude', 'worktrees', 'typo');
  assert.equal(gitIn(s.repo, 'worktree', 'add', '-q', '-b', 'chore/typo', tree).status, 0);
  writeFileSync(s.registry, JSON.stringify({ workers: [{ name: 'typo', kind: 'headless', harness: 'agy', run: 'r-1', state: 'running', session: null, master: 'master-sid', repo: 'demo-api', repoPath: s.repo, owns: 'README.md', worktree: tree, branch: 'chore/typo', thread: 'thread:typo', started: new Date(Date.now() - 3600e3).toISOString(), supervisor: { pid: 2 ** 30, start: null } }] }));
  const jobs = run(s, ['--jobs']);
  assert.equal(jobs.code, 0, jobs.stderr);
  const wake = run(s, ['--wake', 'typo', 'hi']);
  assert.equal(wake.code, 1);
  assert.match(wake.stderr, /typo is a headless agy worker of an older onscope: it reads no inbox/);
  mkdirSync(join(s.home, 'cfg', 'sessions'), { recursive: true }); // read to show no session works in the worktree
  const end = run(s, ['--end', 'typo']);
  assert.equal(end.code, 0, end.stderr);
  assert.match(end.stdout, /^removed typo from the worker registry$/m);
  assert.deepEqual(workers(s), []);
  assert.equal(existsSync(tree), false, 'its clean worktree goes with it');
});
