import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { ROOT, tempDir } from './helpers.mjs';

// #1132: a release worker's gh pr merge ran 13 s after the owner pressed merge on its [อนุมัติ] question, with no go
// recorded: the go-held merge waited in the pane, and an allow there let it run. #1134: a worker that moved to a second
// branch of its own could not push it, nor merge it on the master's go.
const BROKER = join(ROOT, 'scripts', 'broker.mjs');
const SESSION = 'session-worker-1';
const OLD = '2026-10-01T00:00:00Z'; // before the worker started: git dates its reflog lines by GIT_COMMITTER_DATE
const HEAD = 'a'.repeat(40);
const git = (cwd, args, env = {}) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd, stdio: 'ignore', env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', ...env } });
const goRec = (o = {}) => ({ at: new Date().toISOString(), worker: 'worker-1', id: 'g-1', kind: 'go', head: HEAD, deploys: 'no', by: 'master', ...o });

// A worktree started on fix/demo (its branch, main and origin's refs made before the worker started), a branch
// feat/old that was there before it started, and a data folder. `others`: more registered workers.
function setup({ approvals = [], others = [], defaultBranch = 'main' } = {}) {
  // #1205: the worker's start is stamped before the git calls below: stamped after them, a setup slower than 1 s under
  // load dated the start after a go the caller made (goRec), and the broker rightly ignored that go.
  const started = new Date(Date.now() - 1000).toISOString();
  const wt = tempDir();
  const old = { GIT_COMMITTER_DATE: OLD };
  git(wt, ['init', '-q', '-b', 'main'], old);
  git(wt, ['commit', '-q', '--allow-empty', '-m', 'init'], old);
  git(wt, ['branch', 'feat/old'], old);
  git(wt, ['branch', 'develop'], old);
  git(wt, ['switch', '-q', '-c', 'fix/demo'], old);
  git(wt, ['update-ref', '-m', 'fetch', 'refs/remotes/origin/main', 'main'], old);
  git(wt, ['update-ref', '-m', 'fetch', 'refs/remotes/origin/develop', 'main'], old);
  git(wt, ['symbolic-ref', 'refs/remotes/origin/HEAD', `refs/remotes/origin/${defaultBranch}`]);
  const cfg = join(tempDir(), 'cfg');
  const data = join(cfg, 'onscope');
  mkdirSync(data, { recursive: true });
  const workers = [{ name: 'worker-1', session: SESSION, worktree: wt, thread: 'thread:demo', branch: 'fix/demo', started }, ...others];
  writeFileSync(join(data, 'workers.json'), JSON.stringify({ version: 1, workers }));
  writeFileSync(join(data, 'broker.json'), JSON.stringify({ version: 1, timeoutSeconds: 30, pollMs: 50 }));
  writeFileSync(join(data, 'safety.json'), JSON.stringify({ version: 1, switches: { global: { approvals: 'ask' } }, log: [] })); // approvals ask, stored: the default is judge (#1302).
  writeFileSync(join(data, 'approvals.jsonl'), approvals.map((r) => `${JSON.stringify(r)}\n`).join(''));
  return { wt, data, queue: join(data, 'queue'), env: { PATH: process.env.PATH, HOME: cfg, CLAUDE_CONFIG_DIR: cfg } };
}

// The broker's answer to `command`: { allow } or { deny }; with `press` ('allow' or 'deny'), the queued request is
// answered as the pane's press writes it ({ queued } is returned too).
async function outcome(s, command, { press } = {}) {
  const child = spawn(process.execPath, [BROKER], { env: s.env });
  let stdout = '';
  child.stdout.on('data', (d) => (stdout += d));
  let ended = false;
  const done = new Promise((r) => child.on('close', () => ((ended = true), r())));
  child.stdin.end(JSON.stringify({ hook_event_name: 'PermissionRequest', session_id: SESSION, cwd: s.wt, permission_mode: 'bypassPermissions', tool_name: 'Bash', tool_input: { command } }));
  const mine = `-${child.pid}.json`;
  let queued;
  const end = Date.now() + 120_000;
  while (!ended && Date.now() < end) {
    const f = !queued && existsSync(s.queue) && readdirSync(s.queue).find((n) => n.endsWith(mine));
    if (f) {
      queued = JSON.parse(readFileSync(join(s.queue, f), 'utf8'));
      if (!press) {
        child.kill('SIGTERM');
        await done;
        return { queued };
      }
      writeFileSync(join(s.queue, f.replace(/\.json$/, '.decision')), press === 'allow' ? `allow ${queued.nonce}` : 'deny');
    }
    await new Promise((r) => setTimeout(r, 20));
  }
  if (!ended) child.kill('SIGKILL');
  await done;
  const d = JSON.parse(stdout).hookSpecificOutput.decision;
  return { ...(d.behavior === 'allow' ? { allow: true } : { deny: d.message }), ...(queued && { queued: true }) };
}

test('AC8.12 #1132: a worker\'s merge call with no go is denied even when the owner presses allow in the pane', async () => {
  const s = setup();
  const merges = [
    'gh pr merge 1 --merge',
    `gh pr merge 7 --squash --match-head-commit ${HEAD}`,
    'gh pr merge',
    'gh pr merge 1 -R acme/demo-api --merge --admin',
    'gh pr -R acme/demo-api merge 7',
    'gh pr --repo acme/demo-api merge 7',
    'gh api -X PUT repos/acme/demo-api/pulls/7/merge',
    'gh api graphql -f query=mutation{mergePullRequest(input:{pullRequestId:"x"}){clientMutationId}}',
    'gh api graphql -f query=mutation{enablePullRequestAutoMerge(input:{pullRequestId:"x"}){clientMutationId}}',
    'cd . && gh pr merge 1 --squash',
    'GH_REPO=acme/demo-api gh pr merge 1',
    `gh pr merge 7 --match-head-commit "${HEAD}"`,
    'git push origin fix/demo:main',
    'git push origin fix/demo:main 2>&1 | tail -3',
    'git push origin HEAD:refs/heads/main',
    'git push origin +fix/demo:master',
    'git push origin main',
    'git -C . push -q origin fix/demo:heads/main',
    'git push --all origin',
    'git push --mirror origin',
    'git fetch origin && git push origin fix/demo:main',
    // Master review of #1142: the remote named by --repo, and git's global options that take the next word.
    'git push --repo origin fix/demo:main',
    'git push --repo=origin main',
    'git --git-dir .git push origin main',
    'git --work-tree . push origin fix/demo:main',
    'git --namespace ns push origin main',
    'git -c push.default=current --super-prefix x/ push origin main',
    // An option this reader lacks: a later push word naming the default still holds (fails closed).
    'git --some-new-option value push origin main',
  ];
  for (const command of merges) {
    const r = await outcome(s, command, { press: 'allow' });
    assert.ok(r.queued, `${command}: it waits in the pane`);
    assert.match(r.deny ?? '', /is a merge, and a merge runs only on the master's recorded go \(worker\.mjs --go\), never on a press in the pane/, command);
  }
  // A deny press stays a deny.
  assert.ok((await outcome(s, 'gh pr merge 1 --merge', { press: 'deny' })).deny);
});

test('#1253: a merge through the owner\'s declared gh wrapper is held wherever it stands on the line', async () => {
  const s = setup();
  const path = join(tempDir(), 'gh-as');
  writeFileSync(path, 'exec gh "$@"\n'); // its hash is not the pin's: the hold needs none
  writeFileSync(join(s.data, 'broker.json'), JSON.stringify({ version: 1, timeoutSeconds: 30, pollMs: 50, judge: { ghWrapper: { path, sha256: '0'.repeat(64) } } }));
  for (const command of [`bash ${path} pr merge 1`, `cd ${s.wt} && bash ${path} pr merge 1 --squash`, `gh pr view 1; bash ${path} pr merge 1`, `GH_REPO=a/b /bin/bash -o pipefail "${path}" pr merge 1`, `${path} pr merge 1`, `git status\nbash ${path} api -X PUT repos/a/b/pulls/7/merge`])
    assert.match((await outcome(s, command, { press: 'allow' })).deny ?? '', /runs only on the master's recorded go/, command);
  for (const command of [`bash ${path} pr comment 1 --body "pr merge"`, `bash ${path}x pr merge 1`, `cat ${path} pr merge 1`])
    assert.deepEqual(await outcome(s, command, { press: 'allow' }), { allow: true, queued: true }, command);
});

test('AC8.12 #1132: a push to the clone\'s default branch other than main is a merge too', async () => {
  const s = setup({ defaultBranch: 'develop' });
  for (const command of ['git push origin fix/demo:develop', 'git push origin HEAD:develop']) assert.match((await outcome(s, command, { press: 'allow' })).deny ?? '', /runs only on the master's recorded go/, command);
});

test('AC8.12 #1132: calls that only mention a merge, or push another branch, still run on the owner\'s press', async () => {
  const s = setup();
  for (const command of [
    'gh pr create --title "fix gh pr merge race" --body "git push origin main"',
    'gh pr comment 7 --body "ok to merge into main"',
    'gh api repos/acme/demo-api/pulls/7 --jq .mergeable',
    'git push origin feat/old',
    'git push origin HEAD:feat/mainline',
    'git push origin fix/demo:feat/main-fix',
    'echo gh pr merge 1',
  ]) assert.deepEqual(await outcome(s, command, { press: 'allow' }), { allow: true, queued: true }, command);
});

test('AC8.12 #1132: the master\'s go still lets the merge through, without a press', async () => {
  const s = setup({ approvals: [goRec()] });
  assert.deepEqual(await outcome(s, `gh pr merge 7 --squash --match-head-commit ${HEAD}`), { allow: true });
  const t = setup({ approvals: [goRec()] });
  assert.deepEqual(await outcome(t, 'git push origin fix/demo:main'), { allow: true });
});

const judgedGo = () => setup({ approvals: [goRec({ deploys: 'judged' })] });
test('a go the approvals judge gave before it was taken out lets no gh merge through, even on a press', async () => {
  const r = await outcome(judgedGo(), `gh pr merge 7 --squash --match-head-commit ${HEAD}`, { press: 'allow' });
  assert.equal(r.allow, undefined);
  assert.match(r.deny, /^gh pr merge is a merge, and a merge runs only on the master's recorded go/);
});
test('a go the approvals judge gave before it was taken out lets no merge push through, and says so', async () => {
  const r = await outcome(judgedGo(), 'git push origin fix/demo:main');
  assert.match(r.queued?.pushAsks ?? '', /^the go g-1 is from the approvals judge, which is taken out/);
});

test('AC8.13 #1134: a branch the worker made since it started is its own for plain, lease and go pushes', async () => {
  const s = setup();
  git(s.wt, ['switch', '-q', '-c', 'docs/trial']);
  git(s.wt, ['commit', '-q', '--allow-empty', '-m', 'docs']);
  for (const command of ['git push origin docs/trial', 'git push -u origin HEAD', 'git push --force-with-lease origin docs/trial']) assert.deepEqual(await outcome(s, command), { allow: true }, command);
  // Made from origin/main (git switch -c <b> origin/main) counts the same.
  const t = setup();
  git(t.wt, ['switch', '-q', '-c', 'docs/two', 'origin/main']);
  assert.deepEqual(await outcome(t, 'git push origin docs/two'), { allow: true });
  // The master's go lets its merge push through, and a press without the go does not.
  const u = setup();
  git(u.wt, ['switch', '-q', '-c', 'docs/trial']);
  git(u.wt, ['commit', '-q', '--allow-empty', '-m', 'docs']);
  assert.match((await outcome(u, 'git push origin docs/trial:main', { press: 'allow' })).deny ?? '', /runs only on the master's recorded go/);
  writeFileSync(join(u.data, 'approvals.jsonl'), `${JSON.stringify(goRec({ branch: 'docs/trial' }))}\n`);
  assert.deepEqual(await outcome(u, 'git push origin docs/trial:main'), { allow: true });
});

test('AC8.13 #1134: the go naming a branch carries that branch, and only it', async () => {
  // A branch that was there before the worker started, named by the go: its merge push runs.
  const s = setup({ approvals: [goRec({ branch: 'feat/old' })] });
  git(s.wt, ['switch', '-q', 'feat/old']);
  assert.deepEqual(await outcome(s, 'git push origin feat/old:main'), { allow: true });
  // A go naming another branch refuses the merge push of this one, saying which the go names.
  const t = setup({ approvals: [goRec({ branch: 'docs/other' })] });
  git(t.wt, ['switch', '-q', '-c', 'docs/trial']);
  const r = await outcome(t, 'git push origin docs/trial:main');
  assert.match(r.queued?.pushAsks ?? '', /^the go g-1 is for branch docs\/other, not docs\/trial/);
});

// The merge push `command` with a git on PATH that holds the broker at its first `symbolic-ref HEAD` (ownLease, after
// the go push's first go read) until `during` has run; with `after`, that git reads HEAD before it waits, so a change
// `during` makes is seen only by the own-branch check under the approvals lock. Returns the broker's stdout and its
// queued request (the test ends the broker there), or null when it answered.
async function heldPush(s, command, during, { after = false } = {}) {
  const bin = tempDir();
  const hold = tempDir();
  const real = execFileSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim();
  const wait = `while [ ! -e "${hold}/go" ]; do sleep 0.05; done`;
  // `held` is made only once the read is done, so `during` never runs before it.
  const held = after ? `out=$("${real}" "$@"); rc=$?; mkdir "${hold}/held"; ${wait}; [ -n "$out" ] && printf '%s\\n' "$out"; exit $rc` : `mkdir "${hold}/held"; ${wait}`;
  writeFileSync(join(bin, 'git'), `#!/bin/sh\ncase "$*" in *"symbolic-ref --quiet --short HEAD"*) if mkdir "${hold}/taken" 2>/dev/null; then ${held}; fi;; esac\nexec "${real}" "$@"\n`, { mode: 0o755 });
  const child = spawn(process.execPath, [BROKER], { env: { ...s.env, PATH: `${bin}:${process.env.PATH}` } });
  let stdout = '';
  child.stdout.on('data', (d) => (stdout += d));
  let ended = false;
  const done = new Promise((r) => child.on('close', () => ((ended = true), r())));
  child.stdin.end(JSON.stringify({ hook_event_name: 'PermissionRequest', session_id: SESSION, cwd: s.wt, permission_mode: 'bypassPermissions', tool_name: 'Bash', tool_input: { command } }));
  const end = Date.now() + 60_000;
  while (!existsSync(join(hold, 'held')) && Date.now() < end) await new Promise((r) => setTimeout(r, 20));
  assert.ok(existsSync(join(hold, 'held')), 'the push reached its own-branch check');
  during();
  writeFileSync(join(hold, 'go'), '');
  const mine = (n) => n.endsWith(`-${child.pid}.json`);
  let f;
  while (!ended && !(f = existsSync(s.queue) && readdirSync(s.queue).find(mine)) && Date.now() < end) await new Promise((r) => setTimeout(r, 20));
  const queued = f ? JSON.parse(readFileSync(join(s.queue, f), 'utf8')) : null;
  if (!ended) child.kill('SIGTERM');
  await done;
  return { stdout, queued };
}
const goTwo = (s) => () => writeFileSync(join(s.data, 'approvals.jsonl'), `${JSON.stringify(goRec({ id: 'g-2', at: new Date(Date.now() + 1000).toISOString() }))}\n`, { flag: 'a' });

test('#1122 (PR #1142): a go recorded with no branch after the go push read the go naming a branch never carries that branch', async () => {
  // Go g-1 names feat/old, there before the worker started; its merge push reads that go outside the approvals lock and
  // is held until go g-2, recorded with no branch, is in approvals.jsonl: the read under the lock then finds g-2.
  const s = setup({ approvals: [goRec({ branch: 'feat/old' })] });
  git(s.wt, ['switch', '-q', 'feat/old']);
  const { stdout } = await heldPush(s, 'git push origin feat/old:main', goTwo(s));
  assert.doesNotMatch(stdout, /"behavior":"allow"/, 'the push of feat/old ran on g-2');
  assert.doesNotMatch(readFileSync(join(s.data, 'approvals.jsonl'), 'utf8'), /"proof":"go-merge"/, 'a go was spent');
});

test('#1122 (master review of #1173): a branch made since the start still merges on a branchless go recorded mid-push, spending it', async () => {
  const s = setup({ approvals: [goRec({ branch: 'feat/new' })] });
  git(s.wt, ['switch', '-q', '-c', 'feat/new']);
  const { stdout } = await heldPush(s, 'git push origin feat/new:main', goTwo(s));
  assert.match(stdout, /"behavior":"allow"/, 'its own branch, so g-2 carries it');
  const spent = readFileSync(join(s.data, 'approvals.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((r) => r.proof === 'go-merge');
  assert.deepEqual(spent.map((r) => r.carried), ['g-2']);
});

test('#1122 (master review of #1173): the check under the lock says its own reason, HEAD moved mid-push', async () => {
  const s = setup({ approvals: [goRec({ branch: 'feat/old' })] });
  git(s.wt, ['switch', '-q', 'feat/old']);
  const { stdout, queued } = await heldPush(s, 'git push origin feat/old:main', () => (goTwo(s)(), git(s.wt, ['switch', '-q', 'fix/demo'])), { after: true });
  assert.doesNotMatch(stdout, /"behavior":"allow"/);
  assert.match(queued?.pushAsks ?? '', /^feat\/old is not the branch checked out in your worktree/);
});

test('AC8.13 #1134: never the default branch, another worker\'s branch, or a branch there before the worker started', async () => {
  // A local branch from before the start (a shared one switched to).
  const s = setup();
  git(s.wt, ['switch', '-q', 'feat/old']);
  assert.match((await outcome(s, 'git push origin feat/old')).queued?.pushAsks ?? '', /^feat\/old is not the branch you were started on \(fix\/demo\)/);
  // A remote branch from before the start, checked out anew as a local branch now.
  const r = setup();
  git(r.wt, ['update-ref', '-m', 'fetch', 'refs/remotes/origin/feat/shared', 'main'], { GIT_COMMITTER_DATE: OLD });
  git(r.wt, ['switch', '-q', '-c', 'feat/shared', 'origin/feat/shared']);
  assert.match((await outcome(r, 'git push origin feat/shared')).queued?.pushAsks ?? '', /^feat\/shared is not the branch you were started on/);
  // Another registered worker's branch, made after this one started.
  const o = setup({ others: [{ name: 'worker-2', session: 'session-worker-2', worktree: '/nowhere', thread: 'thread:two', branch: 'feat/two', started: new Date().toISOString() }] });
  git(o.wt, ['switch', '-q', '-c', 'feat/two']);
  assert.match((await outcome(o, 'git push origin feat/two')).queued?.pushAsks ?? '', /^feat\/two is not the branch you were started on/);
  // The clone's default branch, made anew in the worktree: never the worker's own.
  const d = setup({ defaultBranch: 'develop' });
  git(d.wt, ['branch', '-q', '-D', 'develop']);
  git(d.wt, ['switch', '-q', '-c', 'develop']);
  assert.ok((await outcome(d, 'git push origin develop')).queued, 'develop is the default');
  // A reflog that cannot be read (the ref's log removed): not made here.
  const n = setup();
  git(n.wt, ['switch', '-q', '-c', 'docs/nolog']);
  rmSync(join(n.wt, '.git', 'logs', 'refs', 'heads', 'docs', 'nolog'), { force: true });
  assert.ok((await outcome(n, 'git push origin docs/nolog')).queued, 'no reflog');
});
