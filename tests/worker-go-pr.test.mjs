import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { ROOT } from './helpers.mjs';
import { githubRemote } from '../skills/master/scripts/lib/remote-host.mjs';
import { gitIn, inboxRows, run, setup } from './lib/worker-fixture.mjs';

// #1322: with two stacked PRs into develop, --go recorded the branch checked out in the worktree (the unreviewed one)
// and sent `git push origin <that branch>:main`: neither the reviewed branch nor the PR's base.
const SESSION = 'session-worker-1';
const REPO = 'acme/demo-api';
const git = (dir, ...a) => {
  const r = gitIn(dir, ...a);
  assert.equal(r.status, 0, `${a.join(' ')}: ${r.stderr}`);
  return r.stdout.trim();
};
const commit = (dir, name) => {
  writeFileSync(join(dir, `${name}.txt`), name);
  git(dir, 'add', `${name}.txt`);
  git(dir, 'commit', '-qm', name);
  return git(dir, 'rev-parse', 'HEAD');
};

// A worker on feat/part-b, stacked on feat/part-a, which is stacked on develop, one commit past main.
function stacked({ url = `https://github.com/${REPO}.git`, main = 'main' } = {}) {
  const s = setup();
  const tree = join(s.home, 'work', 'tree');
  mkdirSync(tree, { recursive: true });
  git(tree, 'init', '-q', '-b', main);
  const root = commit(tree, 'init');
  if (url) git(tree, 'remote', 'add', 'origin', url);
  for (const b of new Set([main, 'main'])) git(tree, 'update-ref', `refs/remotes/origin/${b}`, root);
  git(tree, 'symbolic-ref', 'refs/remotes/origin/HEAD', `refs/remotes/origin/${main}`);
  git(tree, 'switch', '-q', '-c', 'feat/part-a');
  const develop = commit(tree, 'develop');
  git(tree, 'update-ref', 'refs/remotes/origin/develop', develop);
  const a = commit(tree, 'part a');
  git(tree, 'switch', '-q', '-c', 'feat/part-b');
  const b = commit(tree, 'part b');
  writeFileSync(s.registry, JSON.stringify({ version: 1, workers: [{ name: 'refund', kind: 'adopted', session: SESSION, master: 'master-sid', worktree: realpathSync(tree), branch: 'feat/part-a', thread: 'thread:demo', started: new Date(Date.now() - 60_000).toISOString() }] }));
  const pr = (number, ref, sha, into, over = {}) => ({ number, head: { ref, sha, repo: { full_name: REPO } }, base: { ref: into, repo: { default_branch: main, full_name: REPO } }, ...over });
  // The stand-in gh answers only the list of open PRs, as pages; `raw` is a script body in its place.
  // Without --paginate it gives the first page alone, as gh does.
  const gh = (prs, raw, ...pages) => {
    writeFileSync(join(s.bin, 'gh.json'), JSON.stringify([prs, ...pages]));
    writeFileSync(join(s.bin, 'page.json'), JSON.stringify(prs));
    writeFileSync(join(s.bin, 'gh'), raw ?? `#!/bin/sh\ncase "$*" in *--paginate*--slurp*"repos/${REPO}/pulls?state=open"*) cat "${join(s.bin, 'gh.json')}";; *"repos/${REPO}/pulls?state=open"*) cat "${join(s.bin, 'page.json')}";; *) echo "unexpected: $*" >&2; exit 1;; esac\n`);
    chmodSync(join(s.bin, 'gh'), 0o755);
  };
  gh([]);
  s.session(process.pid, { sessionId: SESSION, cwd: realpathSync(tree), name: 'refund', status: 'idle' });
  const go = (head, ...more) => run(s, ['--go', 'refund', head, '--deploys', 'no', ...more]);
  const sent = (head) => {
    const r = go(head, '--send', 'the repo rule');
    assert.ok([0, 3].includes(r.code), r.stderr);
    return inboxRows(s, 'refund').at(-1).text;
  };
  const file = join(s.data, 'approvals.jsonl');
  const gos = () => (existsSync(file) ? readFileSync(file, 'utf8').trim().split('\n').map(JSON.parse).filter((r) => r.kind === 'go') : []);
  const refused = (head, why) => {
    const before = gos().length;
    const r = go(head, '--send', 'the repo rule');
    assert.equal(r.code, 1, r.stdout);
    assert.match(r.stderr, why);
    assert.equal(gos().length, before, 'a refused go is not recorded');
    assert.equal(existsSync(join(s.data, 'inbox', 'refund.jsonl')), false, 'nor sent');
  };
  return { s, tree, develop, a, b, pr, gh, go, sent, gos, refused };
}

// The broker's answer to the worker's command: true when it is let through, false when it is held.
// What the held push is told is kept as t.why.
async function passes(t, command) {
  const { s, tree } = t;
  const child = spawn(process.execPath, [join(ROOT, 'scripts', 'broker.mjs')], { env: { ...s.env, ONSCOPE_MASTER: '' } });
  let out = '';
  child.stdout.on('data', (d) => (out += d));
  let ended = false;
  const done = new Promise((r) => child.on('close', () => ((ended = true), r())));
  child.stdin.end(JSON.stringify({ hook_event_name: 'PermissionRequest', session_id: SESSION, cwd: realpathSync(tree), permission_mode: 'bypassPermissions', tool_name: 'Bash', tool_input: { command } }));
  const queue = join(s.data, 'queue');
  for (const end = Date.now() + 60_000; !ended && Date.now() < end; await new Promise((r) => setTimeout(r, 20))) {
    const held = existsSync(queue) && readdirSync(queue).find((n) => n.endsWith(`-${child.pid}.json`));
    if (!held) continue;
    t.why = JSON.parse(readFileSync(join(queue, held), 'utf8')).pushAsks;
    child.kill('SIGTERM');
    await done;
    return false;
  }
  await done;
  return JSON.parse(out).hookSpecificOutput.decision.behavior === 'allow';
}

test('#1322: a go for the first of two stacked PRs into develop names that PR, never the checked-out branch or main', async () => {
  const t = stacked();
  t.gh([t.pr(2, 'feat/part-b', t.b, 'develop'), t.pr(1, 'feat/part-a', t.a, 'develop')]);
  const line = t.sent(t.a);
  assert.match(line, new RegExp(`gh pr merge 1 --match-head-commit ${t.a}\\b`));
  assert.match(line, /into develop/);
  assert.doesNotMatch(line, /git push|part-b|main/);
  const rec = t.gos().at(-1);
  assert.deepEqual([rec.head, rec.branch, rec.pr, rec.into], [t.a, 'feat/part-a', 1, 'develop']);
  assert.equal(rec.mergeBase, t.develop, 'where the change starts on its own base');
  // The unreviewed branch the old line named does not get through the guard on this go.
  assert.equal(await passes(t, 'git push origin feat/part-b:main'), false);
  // Nor the reviewed branch itself into main, which its PR does not target.
  git(t.tree, 'switch', '-q', 'feat/part-a');
  assert.equal(await passes(t, 'git push origin feat/part-a:main'), false);
  assert.match(t.why, new RegExp(`merges into develop, not main: run gh pr merge 1 --match-head-commit ${t.a}, or ask the master for a new --go`));
  assert.equal(await passes(t, `gh pr merge 1 --squash --match-head-commit ${t.a}`), true);
});

test('#1322: a PR into the default branch main names its own branch in the push', async () => {
  const t = stacked();
  t.gh([t.pr(1, 'feat/part-a', t.a, 'main')]);
  assert.match(t.sent(t.a), new RegExp(`git push origin feat/part-a:main, or gh pr merge 1 --match-head-commit ${t.a}`));
  assert.equal(t.gos().at(-1).branch, 'feat/part-a');
  // Squashed after the go: another commit than the reviewed head, which the merge rule allows.
  git(t.tree, 'switch', '-q', 'feat/part-a');
  git(t.tree, 'commit', '-q', '--amend', '-m', 'squashed');
  assert.equal(await passes(t, 'git push origin feat/part-a:main'), true);
});

test('#1322: the guard: a go with no base field works as before; one with no proved base carries no push', async () => {
  for (const [into, want] of [[{}, true], [{ into: null }, false], [{ into: 'develop' }, false]]) {
    const t = stacked();
    git(t.tree, 'switch', '-q', 'feat/part-a');
    writeFileSync(join(t.s.data, 'approvals.jsonl'), `${JSON.stringify({ at: new Date().toISOString(), worker: 'refund', id: 'g-1', kind: 'go', head: t.a, deploys: 'no', by: 'master', ...into })}\n`);
    assert.equal(await passes(t, 'git push origin feat/part-a:main'), want, JSON.stringify(into));
  }
});

test('#1322: a default branch under another name is never called main', async () => {
  const t = stacked({ main: 'trunk' });
  t.gh([t.pr(1, 'feat/part-a', t.a, 'trunk')]);
  const line = t.sent(t.a);
  assert.match(line, /gh pr merge 1 .*into trunk/);
  assert.doesNotMatch(line, /main|git push/);
  // A base named main that is not the default branch gets no push line either.
  t.gh([t.pr(1, 'feat/part-a', t.a, 'main')]);
  assert.doesNotMatch(t.sent(t.a), /git push/);
  // And the guard agrees with the line.
  git(t.tree, 'switch', '-q', 'feat/part-a');
  assert.equal(await passes(t, 'git push origin feat/part-a:main'), false);
});

test('#1322: a head that is not the tip of the branch it would name is refused', () => {
  const t = stacked();
  const next = 'c'.repeat(40);
  t.gh([t.pr(2, 'feat/part-b', next, 'develop')]);
  t.refused(t.b, /PR #2 .*feat\/part-b.* is at c{12}/); // the PR moved on
  t.gh([]);
  t.refused(t.a, /no open PR at/);
  // The PR's head is the given one, but the local branch its push would send holds more.
  git(t.tree, 'switch', '-q', 'feat/part-a');
  commit(t.tree, 'not reviewed');
  t.gh([t.pr(1, 'feat/part-a', t.a, 'main')]);
  t.refused(t.a, /feat\/part-a .*not the tip that was reviewed: it is not/);
});

test('#1322: two open PRs at one head, or a name no command line should carry, are refused', () => {
  const t = stacked();
  t.gh([t.pr(1, 'feat/part-a', t.a, 'develop'), t.pr(3, 'feat/part-a', t.a, 'main')]);
  t.refused(t.a, /#1 .*#3/);
  t.gh([t.pr(1, 'feat/part-a', t.a, 'dev$(id)')]);
  t.refused(t.a, /base name no go line can carry/);
  // Names git takes and the guard's push pattern does not.
  git(t.tree, 'switch', '-q', 'feat/part-a');
  for (const name of ['fix/#12-x', 'feat/a+b']) {
    git(t.tree, 'branch', '-q', '-m', name);
    t.gh([t.pr(1, name, t.a, 'main')]);
    t.refused(t.a, /the guard cannot read the branch name/);
  }
});

test('#1322: GitHub unread, no PR at the head, or a fork\'s PR refuses, naming the next step', () => {
  const t = stacked();
  t.gh([], '#!/bin/sh\necho "HTTP 401: Bad credentials" >&2\nexit 1\n');
  t.refused(t.b, /no go: GitHub could not be read \((?!.*GitHub could not be read).*401.*\): run --go again/);
  t.gh([], '#!/bin/sh\necho "[[{}]]"\n');
  t.refused(t.b, /GitHub could not be read .*run --go again/);
  t.gh([]);
  t.refused(t.b, /no open PR at \w{12}: have refund push the branch and open it, then --go again/);
  for (const [repo, said] of [[{ full_name: 'other/demo-api' }, /is a fork's \(other\/demo-api\)/], [null, /is a fork's \(a deleted repo\)/]]) {
    t.gh([t.pr(9, 'feat/part-b', t.b, 'main', { head: { ref: 'feat/part-b', sha: t.b, repo } })]);
    t.refused(t.b, said);
  }
});

test('#1322: a renamed repo answers under its new name, and a PR past the first page is found', () => {
  const t = stacked();
  const now = 'acme/new-name';
  t.gh([t.pr(1, 'feat/part-a', t.a, 'develop', { head: { ref: 'feat/part-a', sha: t.a, repo: { full_name: now } }, base: { ref: 'develop', repo: { default_branch: 'main', full_name: now } } })]);
  assert.match(t.sent(t.a), /gh pr merge 1 .*into develop/);
  const page = Array.from({ length: 100 }, (_, i) => t.pr(i + 10, `x/${i}`, 'd'.repeat(40), 'develop'));
  t.gh(page, undefined, [t.pr(1, 'feat/part-a', t.a, 'develop')]);
  assert.match(t.sent(t.a), /gh pr merge 1 .*into develop/);
});

test('#1322: a second go after a squash the remote refused, at the reviewed head and at the squash', async () => {
  const t = stacked();
  git(t.tree, 'switch', '-q', 'feat/part-a');
  git(t.tree, 'commit', '-q', '--amend', '-m', 'squashed');
  const squash = git(t.tree, 'rev-parse', 'HEAD');
  assert.notEqual(squash, t.a);
  // The squash not pushed yet, then force-pushed: the go is for the head the PR has.
  for (const at of [t.a, squash]) {
    t.gh([t.pr(1, 'feat/part-a', at, 'main')]);
    for (const head of [t.a, squash]) {
      assert.match(t.sent(head), new RegExp(`git push origin feat/part-a:main, or gh pr merge 1 --match-head-commit ${at}`));
      assert.equal(await passes(t, 'git push origin feat/part-a:main'), true);
    }
  }
});

test('#1322: the reviewed files committed again on a moved main are a new head, though the trees are equal', () => {
  const t = stacked();
  git(t.tree, 'switch', '-q', '--detach', 'origin/main');
  git(t.tree, 'update-ref', 'refs/remotes/origin/main', commit(t.tree, 'another PR'));
  git(t.tree, 'switch', '-q', 'feat/part-a');
  git(t.tree, 'reset', '-q', '--soft', 'origin/main');
  git(t.tree, 'commit', '-qm', 'takes the other PR\'s file out');
  const again = git(t.tree, 'rev-parse', 'HEAD');
  assert.equal(git(t.tree, 'rev-parse', `${again}^{tree}`), git(t.tree, 'rev-parse', `${t.a}^{tree}`));
  t.gh([t.pr(1, 'feat/part-a', t.a, 'main')]);
  t.refused(t.a, /not the tip that was reviewed.*a rebase onto a moved main.*new head/);
  t.refused(again, /PR #1 of feat\/part-a is at/);
});

test('#1322: a local branch under another name than the PR\'s is the one the push names', async () => {
  const t = stacked();
  git(t.tree, 'switch', '-q', 'feat/part-a');
  git(t.tree, 'branch', '-q', '-m', 'local-name');
  t.gh([t.pr(1, 'feat/part-a', t.a, 'main')]);
  assert.match(t.sent(t.a), /git push origin local-name:main/);
  const rec = t.gos().at(-1);
  assert.deepEqual([rec.branch, rec.pr, rec.into], ['local-name', 1, 'main']);
  assert.equal(await passes(t, 'git push origin local-name:main'), true);
});

test('#1322: a PR whose branch another worktree holds, or the clone lacks, is no go for this worker', () => {
  const t = stacked();
  t.gh([t.pr(1, 'feat/part-a', t.a, 'develop')]);
  const other = join(t.s.home, 'work', 'other-tree');
  git(t.tree, 'worktree', 'add', '-q', other, 'feat/part-a');
  t.refused(t.a, /branch is checked out in \S+other-tree: --go the worker that holds it/);
  // The main clone holds a branch as a worktree does.
  const reg = readFileSync(t.s.registry, 'utf8');
  writeFileSync(t.s.registry, reg.replace(realpathSync(t.tree), realpathSync(other)));
  t.gh([t.pr(2, 'feat/part-b', t.b, 'develop')]);
  t.refused(t.b, /branch is checked out in \S+work\/tree: --go/);
  writeFileSync(t.s.registry, reg);
  // A folder that is gone holds nothing, though git still lists it.
  renameSync(other, `${other}-gone`);
  t.gh([t.pr(1, 'feat/part-a', t.a, 'develop')]);
  assert.match(t.sent(t.a), /gh pr merge 1 .*into develop/);
  const u = stacked();
  u.gh([u.pr(1, 'feat/part-a', u.a, 'main')]);
  git(u.tree, 'branch', '-q', '-D', 'feat/part-a');
  u.refused(u.a, /clone has no branch feat\/part-a/);
});

test('#1322: a remote URL is told as GitHub in every form git takes, or as unknown, never quietly as another host', () => {
  for (const url of ['https://github.com/acme/demo-api.git', 'https://git@github.com/acme/demo-api', 'https://u:@github.com/acme/demo-api.git/', 'ssh://git@github.com:22/acme/demo-api.git', 'ssh://git@ssh.github.com:443/acme/demo-api.git', 'git@GitHub.com:acme/demo-api.git', 'git@github.com:/acme/demo-api.git', 'github.com:acme/demo-api', 'https://www.github.com/acme/demo-api', 'git://github.com/acme/demo-api.git', 'http://github.com/acme/demo-api']) assert.deepEqual(githubRemote(url), { repo: REPO }, url);
  for (const [url, unknown] of [['git@github.com-work:acme/demo-api.git', 'github.com-work'], ['github-work:acme/demo-api', 'github-work'], ['https://github.example.com/a/b', 'github.example.com'], ['https://github.com.example.com/a/b', 'github.com.example.com'], ['https://github.com/a/b/c', 'github.com'], ['git@work:acme/x', 'work'], ['ssh://git@work:22/acme/x', 'work']]) assert.deepEqual(githubRemote(url), { unknown }, url);
  for (const url of ['', '/srv/github.com/acme/demo-api.git', '../github/x', 'file:///srv/github/x.git', 'https://git.example.com/github/x.git', 'git@git.example.com:github/x.git', 'https://intranet/acme/x.git', 'no_push']) assert.deepEqual(githubRemote(url), {}, url);
});

test('#1322: an ssh alias for GitHub refuses, and a short form is read as git resolves it', () => {
  const t = stacked({ url: 'git@github.com-work:acme/demo-api.git' });
  t.gh([t.pr(1, 'feat/part-a', t.a, 'develop')]);
  git(t.tree, 'switch', '-q', 'feat/part-a');
  t.refused(t.a, /the remote's host github\.com-work could not be told/);
  git(t.tree, 'remote', 'set-url', 'origin', 'gh:acme/demo-api');
  git(t.tree, 'config', 'url.https://github.com/.insteadOf', 'gh:');
  assert.match(t.sent(t.a), /gh pr merge 1 .*into develop/);
});

test('#1322: a push URL that is not the fetch URL\'s repo refuses, whichever of the two is on GitHub', () => {
  const t = stacked();
  git(t.tree, 'switch', '-q', 'feat/part-a');
  t.gh([t.pr(1, 'feat/part-a', t.a, 'develop')]);
  for (const [push, why] of [['git@work:acme/demo-api.git', /host work could not be told/], ['no_push', /fetch and push URLs/], ['git@github.com:acme/other.git', /fetch and push URLs/]]) {
    git(t.tree, 'remote', 'set-url', '--push', 'origin', push);
    t.refused(t.a, why);
  }
  git(t.tree, 'remote', 'set-url', 'origin', '/srv/mirror.git');
  t.refused(t.a, /fetch and push URLs/);
  // Two ways to write one repo are the same repo.
  git(t.tree, 'remote', 'set-url', 'origin', `https://github.com/${REPO}`);
  git(t.tree, 'remote', 'set-url', '--push', 'origin', 'git@github.com:Acme/demo-api.git');
  assert.match(t.sent(t.a), /gh pr merge 1 .*into develop/);
});

test('#1322: off GitHub the push names main, said as assumed; another default branch, or none told, refuses', () => {
  const off = (main) => {
    const t = stacked({ url: null, main });
    const bare = join(t.s.home, 'remote.git');
    git(t.s.home, 'init', '-q', '--bare', '-b', main, bare);
    git(t.tree, 'remote', 'add', 'origin', bare);
    git(t.tree, 'push', '-q', 'origin', main);
    return t;
  };
  const trunk = off('trunk');
  trunk.refused(trunk.b, /default branch is trunk, and the guard passes a push to main alone/);
  const t = off('main');
  t.refused(t.a, /not the tip/);
  assert.match(t.go(t.b).stdout, /The base main is assumed/);
  assert.match(t.sent(t.b), /git push origin feat\/part-b:main,/);
  git(t.tree, 'branch', '-q', '-m', 'feat/a+b');
  assert.match(t.go(t.b).stderr, /the guard cannot read the branch name/);
  // A bare origin whose HEAD names a branch nobody pushed.
  git(t.tree, 'symbolic-ref', '--delete', 'refs/remotes/origin/HEAD');
  git(join(t.s.home, 'remote.git'), 'symbolic-ref', 'HEAD', 'refs/heads/unborn');
  const unborn = t.go(t.b).stderr;
  assert.match(unborn, /point origin's HEAD at main .*then --go again/);
  assert.doesNotMatch(unborn, /worktree starts|Tell the owner/);
  git(t.tree, 'remote', 'set-url', 'origin', join(t.s.home, 'gone.git'));
  assert.match(t.go(t.b).stderr, /default branch could not be told/);
});
