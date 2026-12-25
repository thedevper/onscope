// #1346: --land goes by what the main clone's branch tracks, not only by its local name.
import assert from 'node:assert/strict';
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { gitIn, listAgents, realTree, run, setup, start, workers } from './lib/worker-fixture.mjs';

const rev = (dir, ref) => gitIn(dir, 'rev-parse', ref).stdout.trim();
const git = (dir, ...args) => {
  const r = gitIn(dir, ...args);
  assert.equal(r.status, 0, r.stderr);
};

// A worker whose reviewed change was squashed onto origin/main from another clone, with a spent go: ready to land.
function merged({ spent = true } = {}) {
  const s = setup();
  assert.equal(start(s, 'refund').code, 0);
  const tree = realTree(s, { push: true });
  listAgents(s, []);
  const record = (r) => appendFileSync(join(s.data, 'approvals.jsonl'), `${JSON.stringify({ at: new Date().toISOString(), worker: 'refund', ...r })}\n`);
  record({ id: 'go-1', kind: 'go', head: rev(tree, 'HEAD'), deploys: 'no', by: 'master' });
  if (spent) record({ id: '1-1', kind: 'request', decision: 'allow', by: 'master', via: 'broker', proof: 'go-merge', carried: 'go-1' });
  const other = join(s.home, 'other');
  git(s.home, 'clone', '-q', join(s.home, 'remote.git'), other);
  writeFileSync(join(other, 'refund.md'), 'a refund\n');
  git(other, 'add', '-A');
  git(other, 'commit', '-qm', 'feat: refund (#1)');
  git(other, 'push', '-q', 'origin', 'main');
  return { s, tree, tip: rev(other, 'HEAD') };
}

const lands = ({ s, tree, tip }, branch) => {
  const r = run(s, ['--land', 'refund']);
  assert.equal(r.code, 0, r.stderr);
  assert.equal(rev(s.repo, branch), tip);
  assert.equal(workers(s).length, 0);
  assert.equal(existsSync(tree), false);
};

const refuses = ({ s, tree }, why) => {
  const at = rev(s.repo, 'HEAD');
  const r = run(s, ['--land', 'refund']);
  assert.equal(r.code, 1, r.stdout);
  assert.match(r.stderr, why);
  assert.match(r.stderr, /Nothing was ended/);
  assert.equal(rev(s.repo, 'HEAD'), at, 'the main clone did not move');
  assert.equal(workers(s).length, 1);
  assert.equal(existsSync(tree), true);
};

test('--land takes a branch named like the default branch, whatever it tracks', () => {
  const m = merged();
  git(m.s.repo, 'branch', '--set-upstream-to=origin/main', 'main');
  git(m.s.repo, 'branch', '--unset-upstream');
  lands(m, 'main');
});

test('--land takes a branch with another name whose upstream is the remote default branch', () => {
  const m = merged();
  git(m.s.repo, 'branch', '-m', 'main', 'master');
  git(m.s.repo, 'branch', '--set-upstream-to=origin/main', 'master');
  lands(m, 'master');
});

test('--land refuses a branch that tracks another remote branch', () => {
  const m = merged();
  git(m.s.repo, 'push', '-q', 'origin', 'HEAD:refs/heads/release');
  git(m.s.repo, 'switch', '-q', '-c', 'mine', '--track', 'origin/release');
  refuses(m, /is on mine, not main or a branch that tracks origin\/main/);
});

test('--land refuses a branch that tracks the local default branch, not the remote one', () => {
  const m = merged();
  git(m.s.repo, 'switch', '-q', '-c', 'mine', '--track', 'main');
  refuses(m, /is on mine, not main or a branch/);
});

test('--land refuses a branch with another name that tracks nothing', () => {
  const m = merged();
  git(m.s.repo, 'switch', '-q', '-c', 'mine', '--no-track');
  refuses(m, /is on mine, not main or a branch/);
});

test('--land refuses a detached HEAD', () => {
  const m = merged();
  // A check that read every branch on a detached HEAD would find main's upstream, and only that one.
  git(m.s.repo, 'branch', '--set-upstream-to=origin/main', 'main');
  git(m.s.repo, 'branch', '--unset-upstream', 'feat/refund');
  git(m.s.repo, 'checkout', '-q', '--detach');
  refuses(m, /is on no branch, not main or a branch/);
});

// A commit of its own on the main clone's branch: a fast-forward to the ref would be "already up to date" or fail.
const own = ({ s }) => {
  writeFileSync(join(s.repo, 'mine.txt'), 'mine\n');
  git(s.repo, 'add', 'mine.txt');
  git(s.repo, 'commit', '-qm', 'mine');
};

test('--land refuses a branch tracking the default branch that is ahead of it', () => {
  for (const branch of ['wip', 'main']) {
    const m = merged();
    git(m.s.repo, 'fetch', '-q', 'origin');
    if (branch === 'wip') git(m.s.repo, 'switch', '-q', '-c', 'wip', '--track', 'origin/main');
    else git(m.s.repo, 'merge', '-q', '--ff-only', 'origin/main');
    own(m);
    refuses(m, new RegExp(`is on ${branch}, which has commits origin/main does not`));
  }
});

test('--land refuses a diverged branch before it spends the go', () => {
  const m = merged({ spent: false });
  own(m);
  refuses(m, /is on main, which has commits origin\/main does not/);
  const rows = readFileSync(join(m.s.data, 'approvals.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.deepEqual(rows.filter((x) => x.proof === 'go-merge'), [], 'the go stays unspent');
});
