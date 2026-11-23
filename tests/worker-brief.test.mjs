import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { ROOT, tempDir } from './helpers.mjs';

const WORKER = join(ROOT, 'skills', 'master', 'scripts', 'worker.mjs');
const gitIn = (cwd, ...a) => spawnSync('git', ['-c', 'user.email=test@example.test', '-c', 'user.name=test', ...a], { cwd, encoding: 'utf8' });

// A registered, trusted repo with an origin, and an open session of the owner's in it to adopt: enough for --dry-run.
function setup() {
  const home = tempDir();
  const cfg = join(home, 'cfg');
  const data = join(cfg, 'onscope');
  const repo = join(home, 'work', 'example-app');
  const origin = join(home, 'origin.git');
  for (const d of [data, repo, join(cfg, 'sessions')]) mkdirSync(d, { recursive: true });
  gitIn(home, 'init', '-q', '--bare', '-b', 'main', origin);
  gitIn(repo, 'init', '-q', '-b', 'main');
  writeFileSync(join(repo, 'README.md'), 'demo\n');
  gitIn(repo, 'add', 'README.md');
  gitIn(repo, 'commit', '-qm', 'init');
  gitIn(repo, 'remote', 'add', 'origin', origin);
  gitIn(repo, 'push', '-q', 'origin', 'main');
  const real = realpathSync(repo);
  writeFileSync(join(cfg, '.claude.json'), JSON.stringify({ projects: { [real]: { hasTrustDialogAccepted: true } } }));
  writeFileSync(join(data, 'broker.json'), JSON.stringify({ version: 1, repos: [real] }));
  writeFileSync(join(data, 'master-session.json'), JSON.stringify({ sessionId: 'master-sid', at: '2026-11-08T00:00:00.000Z' }));
  writeFileSync(join(cfg, 'sessions', `${process.pid}.json`), JSON.stringify({ pid: process.pid, kind: 'interactive', startedAt: Date.now(), sessionId: 'abab1212-0000-4000-8000-owner', cwd: real, name: 'mbp-own', status: 'idle' }));
  const env = { PATH: process.env.PATH, HOME: home, CLAUDE_CONFIG_DIR: cfg, TMPDIR: home };
  return { repo: real, env, cwd: home };
}
const BASE = ['--domain', 'shop-demo', '--destination', 'a customer can request a refund', '--owns', 'api/refunds/**', '--master', 'master-sid', '--dry-run'];
const briefOf = (s, args) => {
  const res = spawnSync(process.execPath, [WORKER, ...args, ...BASE], { env: s.env, cwd: s.cwd, encoding: 'utf8' });
  assert.equal(res.status, 0, res.stderr);
  return JSON.parse(res.stdout).brief;
};

// #544, #547: Claude Code's worktree guard refuses a worktree worker git aimed at the main clone, a heredoc with a
// quote inside {…} and a compound line naming bind. Both kinds of brief say how to do the same work from the worktree.
test('a started and an adopted worker\'s brief say what the worktree guard refuses and how to work around it', () => {
  const s = setup();
  const briefs = {
    start: briefOf(s, ['--repo', s.repo, '--name', 'refund', '--thread', 'shop-demo/refund-flow']),
    adopt: briefOf(s, ['--adopt', 'mbp-own', '--name', 'refund']),
  };
  for (const [kind, brief] of Object.entries(briefs)) {
    assert.ok(brief.includes(`refuses git aimed at the main clone ${s.repo}`), kind);
    assert.match(brief, /unchecked: the master runs .* in the main clone/, kind);
    assert.match(brief, /heredoc .* under tmp\/ in your worktree and pass the file/, kind);
    assert.match(brief, /map\.mjs bind as a plain command on its own\. \S/, kind);
    assert.match(brief, /git push origin <branch>:<default branch>/, kind);
  }
});
