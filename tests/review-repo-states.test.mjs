// The review's repo-states fixtures really are in the state each line names: a fixture that drifted
// back to a plain clone would let git-reading code pass a review it should fail.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { test } from 'node:test';
import { ROOT, tempDir } from './helpers.mjs';

const SCRIPT = join(ROOT, 'skills/review/scripts/repo-states.mjs');
// No GIT_DIR or the like from the caller: the push below would go to the caller's repo.
const env = { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('GIT_'))), GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' };
const git = (cwd, ...args) => spawnSync('git', args, { cwd, env, encoding: 'utf8' });
const out = (cwd, ...args) => {
  const r = git(cwd, ...args);
  assert.equal(r.status, 0, `git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout.trim();
};

test('repo-states makes each named state, inside the folder given', () => {
  const parent = tempDir();
  const r = spawnSync(process.execPath, [SCRIPT, parent], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const lines = r.stdout.trim().split('\n').map((l) => l.split('\t'));
  const dir = Object.fromEntries(lines.map(([name, path]) => [name, path]));
  assert.deepEqual(Object.keys(dir), ['root', 'unpushed', 'squash-merged', 'no-origin-head', 'single-branch', 'ignore-submodules', 'odd-paths', 'env']);
  for (const [name, path] of lines) if (name !== 'env') assert.ok(path.startsWith(parent), `${name} is under ${parent}`);

  assert.equal(out(dir.unpushed, 'rev-list', '--count', 'origin/main..HEAD'), '1');

  const sq = dir['squash-merged'];
  assert.equal(out(sq, 'rev-list', '--count', 'origin/main..feat'), '2', 'feat\'s commit ids are not in main');
  assert.equal(out(sq, 'diff', '--name-only', 'origin/main~1', 'feat'), '', 'feat\'s content is main\'s before the later edit');
  assert.equal(out(sq, 'diff', '--name-only', 'origin/main~1', 'origin/main'), 'a.txt', 'main edited a.txt again since');

  const noHead = dir['no-origin-head'];
  assert.notEqual(git(noHead, 'symbolic-ref', '-q', 'refs/remotes/origin/HEAD').status, 0, 'origin/HEAD unset');
  assert.match(out(noHead, 'ls-remote', '--symref', 'origin', 'HEAD'), /ref: refs\/heads\/trunk\tHEAD/);
  assert.equal(git(noHead, 'rev-parse', '--verify', '-q', 'origin/main').status, 1, 'no main anywhere');

  const single = dir['single-branch'];
  assert.equal(git(single, 'rev-parse', '--verify', '-q', 'origin/main').status, 1, 'no origin/main ref');
  assert.match(out(single, 'ls-remote', 'origin', 'main'), /refs\/heads\/main/, 'while origin has main');

  const sub = dir['ignore-submodules'];
  assert.equal(out(sub, 'status', '--porcelain'), '', 'plain status shows nothing under diff.ignoreSubmodules=all');
  assert.match(out(sub, 'status', '--porcelain', '--ignore-submodules=none'), /sub/, 'the sub edit is there');
  assert.equal(out(sub, 'diff', '--name-only', 'origin/main', 'HEAD'), '', 'plain diff hides the pointer move');
  assert.equal(out(sub, 'diff', '--name-only', '--ignore-submodules=none', 'origin/main', 'HEAD'), 'sub');

  const odd = dir['odd-paths'];
  assert.match(out(odd, 'status', '--porcelain'), /"with space\/na\\303\\257ve\.txt"/, 'plain status quotes and escapes');
  const z = out(odd, 'status', '--porcelain', '-z').split('\0');
  assert.ok(z.includes('R  with space/naïve.txt') && z.includes('old.txt') && z.includes('?? tab\there.txt'), z.join('|'));

  // #559: a push into an origin started a detached `git maintenance run --auto` holding
  // objects/maintenance.lock, and a local clone of that origin died when the lock went mid-copy.
  const p = spawnSync('git', ['push', '-q', 'origin', 'HEAD:refs/heads/probe'], { cwd: dir.unpushed, env: { ...env, GIT_TRACE: '1' }, encoding: 'utf8' });
  assert.equal(p.status, 0, p.stderr);
  assert.doesNotMatch(p.stderr, /maintenance run --auto|gc --auto/, 'the push started auto maintenance in its origin');
});
