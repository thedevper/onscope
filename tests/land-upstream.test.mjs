// #1346: --land goes by what the main clone's branch tracks, not only by its local name.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { appendFileSync, chmodSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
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

// #1387: main moved between the review and the merge, so no commit has the reviewed tree: the changed lines decide.
const APP = Array.from({ length: 12 }, (_, i) => `line ${i}\n`).join('');
const edit = (dir, name, from, to) => writeFileSync(join(dir, name), readFileSync(join(dir, name), 'utf8').replace(from, to));
function moved({ first, change, extra, later, subject = 'feat: refund (#1)' }) {
  const s = setup();
  assert.equal(start(s, 'refund').code, 0);
  writeFileSync(join(s.repo, 'app.txt'), APP);
  writeFileSync(join(s.repo, 'logo.bin'), Buffer.from([0, 1, 2]));
  first?.(s.repo);
  git(s.repo, 'add', '-A');
  git(s.repo, 'commit', '-qm', 'app');
  const tree = realTree(s, { push: true });
  change(tree);
  git(tree, 'add', '-A');
  git(tree, 'commit', '-qm', 'feat: more');
  git(tree, 'push', '-q', 'origin', 'feat/refund');
  listAgents(s, []);
  const record = (r) => appendFileSync(join(s.data, 'approvals.jsonl'), `${JSON.stringify({ at: new Date().toISOString(), worker: 'refund', ...r })}\n`);
  record({ id: 'go-1', kind: 'go', head: rev(tree, 'HEAD'), pr: 1, deploys: 'no', by: 'master' });
  record({ id: '1-1', kind: 'request', decision: 'allow', by: 'master', via: 'broker', proof: 'go-merge', carried: 'go-1' });
  const other = join(s.home, 'other');
  git(s.home, 'clone', '-q', join(s.home, 'remote.git'), other);
  const commit = (message) => {
    git(other, 'add', '-A');
    git(other, 'commit', '-qm', message);
  };
  edit(other, 'app.txt', 'line 10\n', 'line ten\n');
  commit('feat: theirs (#0)');
  git(other, 'merge', '-q', '--squash', 'origin/feat/refund');
  extra?.(other);
  commit(subject);
  if (later) {
    later(other);
    commit('feat: later (#2)');
  }
  git(other, 'push', '-q', 'origin', 'main');
  return { s, tree, tip: rev(other, 'HEAD') };
}
const change = (dir) => edit(dir, 'app.txt', 'line 1\n', 'line one\n');

test('--land takes a squash onto a moved main that changes the same lines', () => {
  lands(moved({ change }), 'main');
});

test('--land takes a binary, mode and rename change that came through unchanged', () => {
  lands(moved({ change: (d) => {
    writeFileSync(join(d, 'logo.bin'), Buffer.from([0, 9]));
    chmodSync(join(d, 'app.txt'), 0o755);
    renameSync(join(d, 'refund.md'), join(d, 'moved.md'));
  } }), 'main');
});

test('--land takes a later commit on the same file, and names it', () => {
  const m = moved({ change, later: (d) => edit(d, 'app.txt', 'line 5\n', 'line five\n') });
  const r = run(m.s, ['--land', 'refund']);
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout, /later on origin\/main, on its files: [0-9a-f]+ feat: later \(#2\)/);
});

for (const [how, extra, why] of [
  ['one line more', (d) => edit(d, 'app.txt', 'line 3\n', 'line three\n'), /app\.txt/],
  ['another file', (d) => writeFileSync(join(d, 'sneaked.txt'), 'x\n'), /sneaked\.txt/],
  ['another mode', (d) => chmodSync(join(d, 'refund.md'), 0o755), /refund\.md/],
  ['other bytes in a binary file', (d) => writeFileSync(join(d, 'logo.bin'), Buffer.from([0, 7])), /logo\.bin/],
]) {
  test(`--land ends nothing when the merge holds ${how}`, () => {
    const both = (d) => {
      change(d);
      writeFileSync(join(d, 'logo.bin'), Buffer.from([0, 9]));
    };
    // The commit that names the PR is compared and its first difference said; with none so named, only that none matches.
    refuses(moved({ change: both, extra, subject: 'feat: refund' }), /no commit in .* has the tree of the reviewed head .* or its changed lines/);
    refuses(moved({ change: both, extra }), why);
  });
}

test('--land ends nothing when a later commit takes the change back out', () => {
  const m = moved({ change, later: (d) => edit(d, 'app.txt', 'line one\n', 'line 1\n') });
  refuses(m, /later commit.*app\.txt.*feat: later/);
});

// The same added and removed lines in another place are another change.
test('--land ends nothing when the merge holds the reviewed lines in another place', () => {
  const elsewhere = (d) => {
    edit(d, 'app.txt', 'line one\n', '');
    edit(d, 'app.txt', 'line 11\n', 'line 11\nline one\n');
  };
  refuses(moved({ change, extra: elsewhere }), /is not the reviewed head merged into/);
});

// A later commit that takes the change out of a file others edited too: the file is back to no earlier blob.
const commitIn = (dir, message) => git(dir, 'commit', '-qam', message);
const two = (d) => (change(d), edit(d, 'app.txt', 'line 8\n', 'line eight\n'));
for (const [how, later] of [
  ['after another commit edited the same file', (d) => {
    edit(d, 'app.txt', 'line 5\n', 'line five\n');
    commitIn(d, 'feat: elsewhere');
    edit(d, 'app.txt', 'line one\n', 'line 1\n');
  }],
  ['in one commit with another edit', (d) => (edit(d, 'app.txt', 'line one\n', 'line 1\n'), edit(d, 'app.txt', 'line 5\n', 'line five\n'))],
  ['in part', (d) => edit(d, 'app.txt', 'line eight\n', 'line 8\n')],
  ['while another of its files was edited on the same line', (d) => {
    edit(d, 'app.txt', 'line one\n', 'line uno\n');
    writeFileSync(join(d, 'logo.bin'), Buffer.from([0, 1, 2]));
  }],
]) {
  test(`--land ends nothing when a later commit takes the change back out ${how}`, () => {
    const change2 = (d) => (two(d), writeFileSync(join(d, 'logo.bin'), Buffer.from([0, 9])));
    refuses(moved({ change: change2, later }), /later commit.*back out.*(app\.txt|logo\.bin).*feat: later/);
  });
}

test('--land takes a later commit on the same lines, and says to check it', () => {
  const m = moved({ change, later: (d) => edit(d, 'app.txt', 'line one\n', 'line uno\n') });
  const r = run(m.s, ['--land', 'refund']);
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout, /later commits edit the same lines of app\.txt/);
});

// A git that cannot merge-tree, as one older than 2.40.
const oldGit = (s) => {
  const dir = join(s.home, 'old-git');
  mkdirSync(dir);
  const real = spawnSync('/bin/sh', ['-c', 'command -v git'], { env: s.env, encoding: 'utf8' }).stdout.trim();
  writeFileSync(join(dir, 'git'), `#!/bin/sh\nfor a; do [ "$a" = merge-tree ] && { echo "error: unknown option" >&2; exit 129; }; done\nexec ${real} "$@"\n`);
  chmodSync(join(dir, 'git'), 0o755);
  return { PATH: `${dir}:${s.env.PATH}` };
};

test('--land says so when git cannot merge-tree, and needs none for a squash onto an unmoved main', () => {
  const m = moved({ change });
  const r = run(m.s, ['--land', 'refund'], oldGit(m.s));
  assert.notEqual(r.code, 0);
  assert.match(r.stderr, /git could not tell.*2\.40/);
  const still = merged();
  const ok = run(still.s, ['--land', 'refund'], oldGit(still.s));
  assert.equal(ok.code, 0, ok.stderr);
});

test('--land counts a submodule that .gitmodules tells diff to ignore', () => {
  const first = (d) => writeFileSync(join(d, '.gitmodules'), '[submodule "sub"]\n\tpath = sub\n\turl = ./sub\n\tignore = all\n');
  const link = (d) => {
    git(d, 'update-index', '--add', '--cacheinfo', `160000,${rev(d, 'HEAD')},sub`);
    mkdirSync(join(d, 'sub'));
  };
  lands(moved({ first, change: link }), 'main');
});

test('--land ends nothing when a later commit deletes a file of the change', () => {
  const m = moved({ change, later: (d) => rmSync(join(d, 'app.txt')) });
  refuses(m, /later commit.*app\.txt.*feat: later/);
});

test('#1201: --land says that a PR held after its go was merged, when the guard did not see the merge', () => {
  // `others`: more held rows; `stay`: the ids still open after the merge.
  const held = (heldAt, others = () => [], stay = []) => {
    const m = merged({ spent: false });
    const row = { id: 's-1', at: heldAt, heldAt, line: '', repoPath: m.s.repo, names: ['refund'], branches: ['feat/refund'], prs: [], own: ['feat/refund'] };
    writeFileSync(join(m.s.data, 'ready.json'), JSON.stringify({ version: 1, written: new Date().toISOString(), tasks: [row, ...others(row)] }));
    // The merge is dated by whole seconds: well after the hold.
    const go = JSON.parse(readFileSync(join(m.s.data, 'approvals.jsonl'), 'utf8').trim());
    writeFileSync(join(m.s.data, 'approvals.jsonl'), `${JSON.stringify({ ...go, at: new Date(Date.now() - 60_000).toISOString() })}\n`);
    const reg = join(m.s.data, 'workers.json');
    const all = JSON.parse(readFileSync(reg, 'utf8'));
    all.workers[0].started = new Date(Date.now() - 120_000).toISOString();
    writeFileSync(reg, JSON.stringify(all));
    const r = run(m.s, ['--land', 'refund']);
    assert.equal(r.code, 0, r.stderr);
    assert.deepEqual(JSON.parse(readFileSync(join(m.s.data, 'ready.json'), 'utf8')).tasks.map((x) => x.id), stay);
    return /^it was on hold when.*$/m.exec(r.stdout)?.[0] ?? '';
  };
  const ago = (ms) => new Date(Date.now() - ms).toISOString();
  assert.match(held(ago(30_000)), /it was on hold when it was merged.*s-1.*tell the owner/);
  assert.equal(held(ago(90_000)), '');
  // A hold set after the merge was not on it.
  assert.equal(held(ago(-60_000), undefined, ['s-1']), '');
  // Another task's hold is not this merge's: the same name's on another branch, and the same branch name's in another repo.
  const line = held(ago(30_000), (row) => [{ ...row, id: 's-2', branches: ['fix/refund'], own: ['fix/refund'] }, { ...row, id: 's-3', repoPath: '/tmp/example' }], ['s-2', 's-3']);
  assert.match(line, /s-1/);
  assert.doesNotMatch(line, /s-[23]/);
});
