import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { ROOT, tempDir } from './helpers.mjs';
import { pushAsksLine } from '../skills/master/scripts/lib/approve.mjs';
import { inboxRows, listAgents, run, setup as workerSetup, start, workers } from './lib/worker-fixture.mjs';

// #995: a worker merged on GitHub (gh pr merge) after the owner's pane yes, with no go from the master: the worker
// settings raised no permission request for it, so the broker never saw it. #969: --wake sent a go line while --go had
// refused, so no go was recorded behind it.
const BROKER = join(ROOT, 'scripts', 'broker.mjs');
const SESSION = 'session-worker-1';
const STARTED = '2026-11-01T10:00:00+07:00';
const HEAD = 'a'.repeat(40);
const OTHER = 'b'.repeat(40);
const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd, stdio: 'ignore', env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' } });
const goRec = (o = {}) => ({ at: new Date().toISOString(), worker: 'worker-1', id: 'g-1', kind: 'go', head: HEAD, deploys: 'no', by: 'master', ...o });

function setup(approvals = []) {
  const wt = tempDir();
  git(wt, 'init', '-q', '-b', 'main');
  git(wt, 'commit', '-q', '--allow-empty', '-m', 'init');
  git(wt, 'switch', '-q', '-c', 'fix/demo');
  git(wt, 'update-ref', 'refs/remotes/origin/main', 'main');
  git(wt, 'symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/main');
  const cfg = join(tempDir(), 'cfg');
  const data = join(cfg, 'onscope');
  mkdirSync(data, { recursive: true });
  writeFileSync(join(data, 'workers.json'), JSON.stringify({ version: 1, workers: [{ name: 'worker-1', session: SESSION, worktree: wt, thread: 'thread:demo', started: STARTED }] }));
  writeFileSync(join(data, 'broker.json'), JSON.stringify({ version: 1, timeoutSeconds: 30, pollMs: 50 }));
  writeFileSync(join(data, 'safety.json'), JSON.stringify({ version: 1, switches: { global: { approvals: 'ask' } }, log: [] })); // approvals ask, stored: the default is judge (#1302).
  writeFileSync(join(data, 'approvals.jsonl'), approvals.map((r) => `${JSON.stringify(r)}\n`).join(''));
  return { wt, data, queue: join(data, 'queue'), env: { PATH: process.env.PATH, HOME: cfg, CLAUDE_CONFIG_DIR: cfg } };
}
// The broker's answer: { allow } or { queued: <request> } (the broker is stopped once its request is queued).
async function outcome(s, command) {
  const child = spawn(process.execPath, [BROKER], { env: s.env });
  let stdout = '';
  child.stdout.on('data', (d) => (stdout += d));
  let ended = false;
  const done = new Promise((r) => child.on('close', () => ((ended = true), r())));
  child.stdin.end(JSON.stringify({ hook_event_name: 'PermissionRequest', session_id: SESSION, cwd: s.wt, permission_mode: 'bypassPermissions', tool_name: 'Bash', tool_input: { command } }));
  const mine = `-${child.pid}.json`;
  const end = Date.now() + 120_000;
  while (!ended && Date.now() < end) {
    const f = existsSync(s.queue) && readdirSync(s.queue).find((n) => n.endsWith(mine));
    if (f) {
      const req = JSON.parse(readFileSync(join(s.queue, f), 'utf8'));
      child.kill('SIGTERM');
      await done;
      return { queued: req };
    }
    await new Promise((r) => setTimeout(r, 20));
  }
  if (!ended) child.kill('SIGKILL');
  await done;
  const d = JSON.parse(stdout).hookSpecificOutput.decision;
  return d.behavior === 'allow' ? { allow: true } : { deny: d.message };
}
const spent = (s) => readFileSync(join(s.data, 'approvals.jsonl'), 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((r) => r.proof === 'go-merge');

test('#995: a GitHub-side merge pinned to the go\'s head runs on the go, once, and spends it for the merge push too', async () => {
  for (const command of [`gh pr merge 7 --squash --match-head-commit ${HEAD}`, `gh pr merge 7 --match-head-commit=${HEAD} --merge`, `gh api -X PUT repos/acme/demo-api/pulls/7/merge -f sha=${HEAD} -f merge_method=squash`, `gh api repos/acme/demo-api/pulls/7/merge --method PUT --field=sha=${HEAD}`]) {
    const s = setup([goRec()]);
    assert.deepEqual(await outcome(s, command), { allow: true }, command);
    assert.deepEqual(spent(s).map((r) => [r.carried, r.by, r.via]), [['g-1', 'master', 'broker']], command);
    // Spent: a second merge and the merge push both wait for the owner, saying so.
    const again = await outcome(s, command);
    assert.match(again.queued.pushAsks, /the go g-1 was spent on an earlier merge push/, command);
    assert.equal(again.queued.asksBy, 'go');
    git(s.wt, 'commit', '-q', '--allow-empty', '-m', 'mine');
    assert.match((await outcome(s, 'git push origin fix/demo:main')).queued.pushAsks, /the go g-1 was spent/);
  }
});

test('#995: a GitHub-side merge with no go, a go at another head, no pinned head or --admin waits for the owner', async () => {
  const cases = [
    [[], `gh pr merge 7 --squash --match-head-commit ${HEAD}`, /^no go from the master since you started/],
    [[goRec({ at: '2026-10-01T00:00:00Z' })], `gh pr merge 7 --match-head-commit ${HEAD}`, /^no go from the master since you started/],
    [[goRec({ head: OTHER })], `gh pr merge 7 --squash --match-head-commit ${HEAD}`, /^the go g-1 is for bbbbbbbbbbbb, not aaaaaaaaaaaa/],
    [[goRec()], 'gh pr merge 7 --squash', /^the merge names no head: run it with --match-head-commit/],
    [[goRec()], 'gh pr merge', /^a go merge names one PR/],
    [[goRec()], `gh pr merge 7 --match-head-commit ${HEAD.slice(0, 12)}`, /^the merge names no head/],
    [[goRec()], `gh pr merge 7 --match-head-commit ${HEAD} --match-head-commit ${OTHER}`, /^the merge names no head/],
    [[goRec()], 'gh api -X PUT repos/acme/demo-api/pulls/7/merge', /^the merge names no head: run it with -X PUT … -f sha=/],
    [[goRec()], `gh api -X PUT repos/acme/demo-api/pulls/7/merge -f title=sha=${HEAD}`, /^the field title is none a go merge takes/],
    [[goRec()], `gh pr merge 7 --admin --match-head-commit ${HEAD}`, /--admin skips the repo's rules/],
    [[goRec()], `gh pr merge 7 --admin=true --match-head-commit ${HEAD}`, /--admin skips the repo's rules/],
    [[goRec()], `gh api -X PUT repos/acme/demo-api/pulls/7/merge -f sha=${HEAD} --input body.json`, /--input sends a body/],
    [[goRec()], `gh api -X DELETE repos/acme/demo-api/pulls/7/merge -f sha=${HEAD}`, /only with -X PUT, named once/],
    [[goRec()], `gh api --method=PATCH repos/acme/demo-api/pulls/7/merge -f sha=${HEAD}`, /only with -X PUT, named once/],
    [[goRec()], `gh api -X PUT -X GET repos/acme/demo-api/pulls/7/merge -f sha=${HEAD}`, /only with -X PUT, named once/],
    // code-review of #1005: with no method gh POSTs, which the endpoint refuses, and the go would be lost.
    [[goRec()], `gh api repos/acme/demo-api/pulls/7/merge -f sha=${HEAD}`, /only with -X PUT, named once/],
    [[goRec()], `gh api -XDELETE repos/acme/demo-api/pulls/7/merge -f sha=${HEAD}`, /^-XDELETE is no option a go merge takes \(write a short option and its value apart\)/],
    // A second sha in an attached form gh reads (it would stand over the pinned one).
    [[goRec()], `gh api -X PUT repos/acme/demo-api/pulls/7/merge -f sha=${HEAD} -Fsha=${OTHER}`, /^-Fsha=b+ is no option a go merge takes/],
    [[goRec()], `gh api -X PUT repos/acme/demo-api/pulls/7/merge -f sha=${HEAD} -F sha=${OTHER}`, /^the merge names no head/],
    // The pin flag as another flag's value (the subject): the PR is the branch named by the sha, its head unpinned.
    [[goRec()], `gh pr merge -t --match-head-commit ${HEAD}`, /^the merge names no head/],
    // Master review of #1005: an allowlist, so a call that merges nothing, or merges later, spends no go.
    [[goRec()], `gh pr merge 7 --auto --squash --match-head-commit ${HEAD}`, /^an auto-merge lands later/],
    [[goRec()], `gh pr merge 7 --bogus --match-head-commit ${HEAD}`, /^--bogus is no option a go merge takes/],
    [[goRec()], `gh pr merge 7 --help --match-head-commit ${HEAD}`, /^--help is no option a go merge takes/],
    [[goRec()], `gh pr merge 7 8 --match-head-commit ${HEAD}`, /^a go merge names one PR/],
    [[goRec()], `gh pr merge 7 --squash=true --match-head-commit ${HEAD}`, /^--squash is no option a go merge takes/],
    [[goRec()], `gh api -X PUT pulls/7/merge -f sha=${HEAD}`, /^a go merge names the endpoint once, as repos\/<owner>\/<repo>\/pulls\/<n>\/merge/],
    [[goRec()], `gh api -X PUT repos/acme/demo-api/pulls/7/merge -H Accept:x -f sha=${HEAD}`, /^-H is no option a go merge takes/],
    // A merge path that is another option's value, the endpoint another one (lens review of #1005).
    [[goRec()], `gh api repos/acme/demo-api/git/refs/heads/main -X PUT -f sha=${HEAD} -q pulls/7/merge`, /^-q is no option a go merge takes/],
    [[goRec()], `gh api -H pulls/7/merge repos/acme/demo-api/git/refs/heads/main -f sha=${HEAD}`, /^-H is no option a go merge takes/],
    [[goRec()], `gh api -X PUT repos/acme/demo-api/git/refs/heads/main -f sha=${HEAD} -f x=pulls/7/merge`, /^a go merge names the endpoint once/],
    [[goRec()], `gh pr merge 7 --disable-auto --match-head-commit ${HEAD}`, /--disable-auto is no merge/],
  ];
  for (const [approvals, command, why] of cases) {
    const s = setup(approvals);
    const r = await outcome(s, command);
    assert.match(r.queued?.pushAsks ?? '', why, command);
    assert.equal(r.queued.asksBy, 'go', command);
    assert.match(pushAsksLine(r.queued), /waits for a go: /);
    assert.deepEqual(spent(s), [], command);
  }
  // A line that is more than one gh call, quotes or expands, or is no merge, is no go merge: it waits, spending nothing.
  for (const command of [`gh pr merge 7 --match-head-commit ${HEAD} && echo done`, `gh pr merge 7 --match-head-commit "${HEAD}"`, `gh pr merge 7 --match-head-commit $H`, `cd x; gh pr merge 7 --match-head-commit ${HEAD}`, 'gh api repos/acme/demo-api/pulls/7 --jq .mergeable', `gh api graphql -f sha=${HEAD}`]) {
    const s = setup([goRec()]);
    const r = await outcome(s, command);
    assert.ok(r.queued, command);
    assert.notEqual(r.queued.asksBy, 'go', command);
    assert.deepEqual(spent(s), [], command);
  }
});

test('#995: a worker\'s settings ask for every GitHub-side merge form, so the broker sees it', () => {
  const s = workerSetup();
  const res = start(s, 'refund', ['--dry-run']);
  assert.equal(res.code, 0, res.stderr);
  const ask = JSON.parse(res.stdout).settings.permissions.ask;
  for (const rule of ['Bash(git push *)', 'Bash(gh pr merge)', 'Bash(gh pr merge *)', 'Bash(gh api *pulls/*/merge*)', 'Bash(gh api graphql *mergePullRequest*)', 'Bash(gh api graphql *PullRequestAutoMerge*)']) assert.ok(ask.includes(rule), rule);
  // Each rule as Claude Code matches it (a * is any text, measured with claude -p and a logging PermissionRequest
  // hook): the merge forms ask, and a title, body or search that only mentions a merge does not (master review of
  // #1005: gh pr * merge asked for gh pr create --title "fix merge race", then denied it after 600 s).
  const asks = (cmd) => ask.some((r) => new RegExp(`^${r.slice(5, -1).replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')}$`, 's').test(cmd));
  for (const cmd of ['gh pr merge', 'gh pr merge 7 --squash', `gh pr merge 7 --match-head-commit ${HEAD}`, 'gh api -X PUT repos/acme/demo-api/pulls/7/merge -f sha=x', 'gh api graphql -f query=mutation{mergePullRequest}', 'gh api graphql -f query=mutation{enablePullRequestAutoMerge}']) assert.ok(asks(cmd), cmd);
  for (const cmd of ['gh pr create --title "fix merge race"', 'gh pr comment 7 --body "ok to merge now"', 'gh pr list --search merge', 'gh pr view 7 --json mergeable', 'gh api repos/acme/demo-api/pulls/7 --jq .mergeable']) assert.ok(!asks(cmd), cmd);
});

test('#969: --wake refuses a go line while no unspent go is recorded for that worker', () => {
  const s = workerSetup();
  assert.equal(start(s, 'refund').code, 0);
  assert.equal(run(s, ['--reported', 'refund']).code, 0);
  listAgents(s, []);
  const before = inboxRows(s, 'refund').length;
  for (const line of ['go: merge PR #7 at head abc1234', 'GO: merge PR #7', '  Go: merge']) {
    const r = run(s, ['--wake', 'refund', '--', line]);
    assert.notEqual(r.code, 0, line);
    assert.match(r.stderr, /no go line sent to refund: no go is recorded for it since it started\. Run --go refund <reviewed head>/, line);
  }
  assert.equal(inboxRows(s, 'refund').length, before, 'nothing queued in its inbox');
  // Words that are no go line pass as before.
  assert.equal(run(s, ['--wake', 'refund', '--', 'going on: rebase onto main']).code, 0);
  // A recorded go lets the go line through; once a merge spent it, the next go line is refused again.
  const file = join(s.data, 'approvals.jsonl');
  appendFileSync(file, `${JSON.stringify({ at: new Date().toISOString(), worker: 'refund', id: 'go-1', kind: 'go', head: HEAD, deploys: 'no', by: 'master' })}\n`);
  const ok = run(s, ['--wake', 'refund', '--', 'go: merge PR #7 at head aaaaaaa']);
  assert.equal(ok.code, 0, ok.stderr);
  assert.match(inboxRows(s, 'refund').at(-1).text, /^go: merge PR #7/);
  appendFileSync(file, `${JSON.stringify({ at: new Date().toISOString(), worker: 'refund', id: '1-2', kind: 'request', decision: 'allow', by: 'master', via: 'broker', proof: 'go-merge', carried: 'go-1' })}\n`);
  assert.match(run(s, ['--wake', 'refund', '--', 'go: again']).stderr, /its go go-1 was spent on an earlier merge/);
  // A go for another worker carries none for this one.
  appendFileSync(file, `${JSON.stringify({ at: new Date().toISOString(), worker: 'other', id: 'go-2', kind: 'go', head: HEAD, deploys: 'no', by: 'master' })}\n`);
  assert.match(run(s, ['--wake', 'refund', '--', 'go: again']).stderr, /its go go-1 was spent/);
  assert.equal(workers(s).length, 1);
});
