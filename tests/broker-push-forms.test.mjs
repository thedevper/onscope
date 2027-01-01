import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { ROOT, tempDir } from './helpers.mjs';
import { lastDecision, pushAsksLine } from '../skills/master/scripts/lib/approve.mjs';

// The broker's push rules as the owner sees them through the push switch: #738 (the default push auto and the worker's
// own branch), #717 item 3 (a reason under push ask), #724 (go and grant reasons under their own lead-in), #756 (push
// grant branches) and #808 (the reads after a push).
const BROKER = join(ROOT, 'scripts', 'broker.mjs');
const SESSION = 'session-worker-1';
const STARTED = '2026-11-01T10:00:00+07:00';
const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd, stdio: 'ignore', env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' } });

// A worktree on fix/demo with origin/main as its default, a branch feat/a that is not the worker's, and a data folder
// whose safety.json holds `switches` (none: the default push auto).
function setup({ switches, config = {}, grants = [], approvals = [], originHead = true, wt } = {}) {
  if (!wt) {
    wt = tempDir();
    git(wt, 'init', '-q', '-b', 'main');
    git(wt, 'commit', '-q', '--allow-empty', '-m', 'init');
    // #1134: made before the worker started (git dates its reflog line by GIT_COMMITTER_DATE), so it is no branch the
    // worker made itself.
    execFileSync('git', ['branch', 'feat/a'], { cwd: wt, stdio: 'ignore', env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', GIT_COMMITTER_DATE: '2026-10-01T00:00:00Z' } });
    git(wt, 'switch', '-q', '-c', 'fix/demo');
    git(wt, 'update-ref', 'refs/remotes/origin/main', 'main');
    if (originHead) git(wt, 'symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/main');
  }
  const cfg = join(tempDir(), 'cfg');
  const data = join(cfg, 'onscope');
  mkdirSync(data, { recursive: true });
  const workers = [{ name: 'worker-1', session: SESSION, master: 'm', repo: 'demo-api', worktree: wt, thread: 'thread:demo', started: STARTED }];
  writeFileSync(join(data, 'workers.json'), JSON.stringify({ version: 1, workers }));
  writeFileSync(join(data, 'broker.json'), JSON.stringify({ version: 1, timeoutSeconds: 30, pollMs: 50, ...config }));
  writeFileSync(join(data, 'approvals.jsonl'), approvals.map((r) => `${JSON.stringify(r)}\n`).join(''));
  if (grants.length) writeFileSync(join(data, 'push-grants.jsonl'), grants.map((r) => `${JSON.stringify(r)}\n`).join(''));
  // approvals ask, stored: the default is judge (#1302).
  writeFileSync(join(data, 'safety.json'), JSON.stringify({ version: 1, switches: { global: { approvals: 'ask' } }, log: [] }));
  if (switches) {
    // Each switch as the owner set it: a log line and its confirmed mark (an unconfirmed value is not the owner's).
    const log = Object.entries(switches).flatMap(([scope, v], n) => Object.entries(v).map(([line, to]) => ({ at: STARTED, scope, line, from: 'ask', to, by: 'owner yes', request: `0123456789abc${String(n).padStart(3, '0')}` })));
    writeFileSync(join(data, 'safety.json'), JSON.stringify({ version: 1, switches: { ...switches, global: { approvals: 'ask', ...switches.global } }, log }));
    writeFileSync(join(data, 'safety.confirmed.json'), JSON.stringify({ marks: log.map(({ at, scope, line, to, request }) => ({ at, scope, line, to, request, used: true, usedAt: at })) }));
  }
  return { wt, data, queue: join(data, 'queue'), env: { PATH: process.env.PATH, HOME: cfg, CLAUDE_CONFIG_DIR: cfg } };
}

// The broker's answer to `command`: { allow } or { queued: <request> } (the broker is then stopped), or with `wait`
// the answer it gives when its wait ends ({ deny: message }). Ends on the broker's own end conditions, not a clock race.
async function outcome(s, command, { wait = false, cwd = s.wt } = {}) {
  const child = spawn(process.execPath, [BROKER], { env: s.env });
  let stdout = '';
  child.stdout.on('data', (d) => (stdout += d));
  let ended = false;
  const done = new Promise((r) => child.on('close', () => ((ended = true), r())));
  child.stdin.end(JSON.stringify({ hook_event_name: 'PermissionRequest', session_id: SESSION, cwd, permission_mode: 'bypassPermissions', tool_name: 'Bash', tool_input: { command } }));
  const mine = `-${child.pid}.json`;
  const end = Date.now() + 120_000;
  while (!ended && Date.now() < end) {
    const f = !wait && existsSync(s.queue) && readdirSync(s.queue).find((n) => n.endsWith(mine));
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
const records = (s) => (existsSync(join(s.data, 'approvals.jsonl')) ? readFileSync(join(s.data, 'approvals.jsonl'), 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);

// #1201: a line of a list below whose every part needs nobody: the split text at once, where the others wait for the owner.
const SPLIT_NOW = /^This call did not run, and the owner was not asked\. This line joins your own push with other steps/;
const splits = new Set();
const split = (c) => (splits.add(c), c);
// Owner 2027-01-01: a line of a list below that the broker cannot read or split: refused at once with how to write it, where the
// others wait for the owner (tests/broker-unread.test.mjs).
const TOLD = /^This call did not run, and the owner was not asked\. The guard cannot read it as written/;
const told = new Set();
const now = (c) => (told.add(c), c);
const asks = (r, c, msg = c) => (told.has(c) ? assert.match(String(r.deny), TOLD, msg) : assert.ok(r.queued, msg));
async function waitsOrSplits(s, c) {
  const { queued, deny } = await outcome(s, c);
  if (splits.has(c)) assert.match(String(deny), SPLIT_NOW, c);
  else asks({ queued, deny }, c);
}

// #738: `safety show` prints the default as `push auto (default: own branch only; set push auto to cover other branches)`, and the worker's own branch, in every form git
// takes for it, runs unasked under it (as under every other switch value, owner 2026-11-27).
const OWN_FORMS = [
  'git push origin fix/demo',
  'git push -u origin HEAD',
  'git push origin HEAD',
  'git push origin HEAD:fix/demo',
  'git push origin HEAD:refs/heads/fix/demo',
  'git push origin fix/demo:refs/heads/fix/demo',
  'git push --force-with-lease origin HEAD',
  'git push -q origin HEAD:fix/demo 2>&1 | tail -3',
];
test('#738: under the default push auto, and under push ask, the worker\'s own branch runs in every plain form', async () => {
  for (const switches of [undefined, { global: { push: 'ask' } }]) {
    const s = setup({ switches });
    for (const c of OWN_FORMS) assert.deepEqual(await outcome(s, c), { allow: true }, `${JSON.stringify(switches)}: ${c}`);
    assert.deepEqual(records(s).map((r) => [r.by, r.proof]), OWN_FORMS.map((c) => ['switch', /lease/.test(c) ? 'own-lease' : 'push-auto']));
  }
});
test('#738: a branch whose name starts with HEAD is a branch like any other', async () => {
  const s = setup();
  git(s.wt, 'switch', '-q', '-c', 'HEAD-fix');
  for (const c of ['git push origin HEAD-fix', 'git push origin HEAD']) assert.deepEqual(await outcome(s, c), { allow: true }, c);
});
test('#738: HEAD forms that do not name the worker\'s own branch still go to the owner', async () => {
  const s = setup();
  git(s.wt, 'tag', 'v1');
  for (const c of [
    'git push origin HEAD:feat/a',
    'git push origin HEAD:refs/heads/main',
    'git push origin HEAD:main',
    'git push origin HEAD:refs/tags/v9',
    'git push origin feat/a:refs/heads/fix/demo', // another source to the own name
    'git push origin fix/demo:refs/heads/feat/a',
    'git push origin +HEAD',
    'git push origin HEAD:',
    'git push origin :fix/demo',
    now('git push'),
  ]) asks(await outcome(s, c), c);
  // A tag named as the branch: symbolic-ref --short reads heads/fix/demo, a ref path, so HEAD is no own branch (Gemini's
  // review of this change asked whether it reached main this way; it does not).
  git(s.wt, 'tag', 'fix/demo');
  for (const c of ['git push origin HEAD', 'git push --force-with-lease origin HEAD']) assert.ok((await outcome(s, c)).queued, `tag fix/demo: ${c}`);
  git(s.wt, 'tag', '-d', 'fix/demo');
  // A detached HEAD names no branch, so HEAD is no own branch.
  git(s.wt, 'switch', '-q', '--detach');
  assert.ok((await outcome(s, 'git push origin HEAD')).queued, 'detached HEAD');
  assert.ok((await outcome(s, 'git push origin HEAD:fix/demo')).queued, 'detached HEAD to the own name');
  assert.deepEqual(records(s), []);
});
test('#738: a push of another branch under the default push auto asks with a reason that names the default; an explicit push auto lets it run', async () => {
  const s = setup();
  const other = await outcome(s, 'git push origin HEAD:refs/heads/feat/a');
  assert.match(other.queued.pushAsks, /feat\/a is not the branch checked out in your worktree, and push auto here is the default, which runs unasked only a plain or --force-with-lease push of your own branch as its own call/);
  assert.equal(other.queued.asksBy, undefined, 'a push switch reason');
  assert.match(pushAsksLine(other.queued), /^push auto asks: /);
  const forced = await outcome(s, 'git push --force');
  assert.match(forced.queued.pushAsks, /^push auto here is the default/);
  // As displayed: the owner's push auto for the repo lets the same plain push to another branch run.
  const explicit = setup({ switches: { global: { push: 'auto' } } });
  assert.deepEqual(await outcome(explicit, 'git push origin HEAD:refs/heads/feat/a'), { allow: true });
});

// #717 item 3: under push ask, an own push the checks refuse queued with no reason, so the worker could not fix it.
test('#717: under push ask, an own push the own-branch checks refuse carries their reason', async () => {
  const s = setup({ switches: { global: { push: 'ask' } } });
  git(s.wt, 'config', 'branch.fix/demo.remote', 'origin');
  git(s.wt, 'config', 'branch.fix/demo.merge', 'refs/heads/main');
  git(s.wt, 'config', 'push.default', 'upstream'); // only then does git send it to main
  const r = await outcome(s, 'git push origin fix/demo');
  assert.match(r.queued.pushAsks, /branch fix\/demo tracks origin\/main \(upstream of another name\)/);
  // Followed by plain reads the push switch's own step list does not hold (show, a piped head): the reason still shows.
  for (const c of ['git push origin fix/demo; git show --stat', 'git push origin fix/demo; git log -1 | head -n 1']) assert.match((await outcome(s, c)).queued.pushAsks ?? '', /upstream of another name/, c);
  const t = setup({ switches: { global: { push: 'ask' } }, config: { timeoutSeconds: 1 } });
  git(t.wt, 'config', 'push.followTags', 'true');
  const d = await outcome(t, 'git push origin fix/demo', { wait: true });
  assert.match(d.deny, /^push auto asks: push\.followTags is true, so the push sends tags too\. No answer from the owner/);
  assert.match(d.deny, /If you fix the push as the reason says, run the same call again\.$/);
});

// #724: the go rule's and the grant rule's reasons are not the push switch's: their own lead-in, and no "fix it
// yourself" ending.
test('#724: a merge push the go rule refuses leads with the go, in the request, the chat line and the deny', async () => {
  const s = setup({ config: { timeoutSeconds: 1 } });
  const d = await outcome(s, 'git push origin fix/demo:main', { wait: true });
  assert.match(d.deny, /^the merge push waits for a go: no go from the master since you started: ask the master for --go\. No answer/);
  assert.match(d.deny, /Once the master has done what the reason asks, run the same call again\.$/);
  assert.doesNotMatch(d.deny, /push auto asks|If you fix the push/);
  const q = await outcome(setup(), 'git push origin fix/demo:main');
  assert.equal(q.queued.asksBy, 'go');
  assert.match(pushAsksLine(q.queued), /^the merge push waits for a go: no go from the master/);
  // A go recorded, and main moved past the branch: the go is not spent, and the reason says how to go on.
  const go = { at: new Date().toISOString(), worker: 'worker-1', id: 'g-1', kind: 'go', by: 'master' };
  const m = setup({ approvals: [go] });
  git(m.wt, 'commit', '-q', '--allow-empty', '-m', 'mine');
  git(m.wt, 'switch', '-q', 'main');
  git(m.wt, 'commit', '-q', '--allow-empty', '-m', 'theirs');
  git(m.wt, 'update-ref', 'refs/remotes/origin/main', 'main');
  git(m.wt, 'switch', '-q', 'fix/demo');
  const ff = await outcome(m, 'git push origin fix/demo:main');
  assert.match(ff.queued.pushAsks, /fix\/demo is not a fast-forward of origin\/main in your clone/);
  assert.equal(ff.queued.asksBy, 'go');
  // A date-only started (the T\d\d:\d\d half of the check): no go can be dated after it.
  const day = setup({ approvals: [go] });
  writeFileSync(join(day.data, 'workers.json'), JSON.stringify({ version: 1, workers: [{ name: 'worker-1', session: SESSION, worktree: day.wt, started: '2026-01-02' }] }));
  assert.match((await outcome(day, 'git push origin fix/demo:main')).queued.pushAsks, /your started in workers\.json is not an ISO time/);
});

const grant = (branches, o = {}) => ({ at: new Date().toISOString(), kind: 'grant', id: 'a-0badf00d', worker: 'worker-1', started: STARTED, branches, by: 'owner', via: 'master', ...o });
test('#724, #756: a granted push the grant rule refuses leads with the grant', async () => {
  const s = setup({ grants: [grant(['feat/b'])] });
  const r = await outcome(s, 'git push origin HEAD:feat/a');
  // "Not your own branch" gives way to the grant's own reason for a HEAD:<branch> push.
  assert.match(r.queued.pushAsks, /^feat\/a is in no push grant of yours \(granted: feat\/b\)$/);
  assert.equal(r.queued.asksBy, 'grant');
  // #862 item 3: main with a grant for another branch says main is never granted, not that it is in no grant.
  const m = await outcome(s, 'git push origin HEAD:main');
  assert.match(m.queued.pushAsks, /^main is never pushed by a grant/);
  const t = setup({ grants: [grant(['feat/a'])], switches: { global: { push: 'ask' } } });
  git(t.wt, 'config', 'push.followTags', 'true');
  const f = await outcome(t, 'git push origin HEAD:feat/a');
  assert.equal(f.queued.asksBy, 'grant');
  assert.match(pushAsksLine(f.queued), /^the granted push asks: push\.followTags is true/);
});
test('#738, #724: an own push the checks refuse keeps its fix when its branch is granted too', async () => {
  const s = setup({ grants: [grant(['fix/demo'])] });
  git(s.wt, 'config', 'push.followTags', 'true');
  const r = await outcome(s, 'git push origin fix/demo');
  assert.match(r.queued.pushAsks, /push\.followTags is true/);
  assert.equal(r.queued.asksBy, undefined);
});
test('#756: the grant rule\'s branches each hold', async () => {
  // Allowed: the base case, recorded as the owner's grant.
  const ok = setup({ grants: [grant(['feat/a'])] });
  assert.deepEqual(await outcome(ok, 'git push origin HEAD:feat/a'), { allow: true });
  assert.deepEqual(records(ok).map((r) => [r.by, r.via, r.proof, r.carried]), [['owner', 'broker', 'push-grant', 'a-0badf00d']]);
  // A branches field that is a string: `includes` on a string would match feat/a inside feat/abc.
  const str = setup({ grants: [grant('feat/abc')] });
  assert.ok((await outcome(str, 'git push origin HEAD:feat/a')).queued, 'a string branches field is no grant');
  // Revoked at the same instant as the grant: revoked (>=, not >).
  const at = new Date().toISOString();
  const rev = setup({ grants: [grant(['feat/a'], { at }), { at, kind: 'revoke', worker: 'worker-1', by: 'master' }] });
  assert.ok((await outcome(rev, 'git push origin HEAD:feat/a')).queued, 'a revoke at the grant\'s own time ends it');
  // Run from a folder outside the worktree (git -C another repo of the same branch names).
  const out = setup({ grants: [grant(['feat/a'])] });
  const other = tempDir();
  git(other, 'init', '-q', '-b', 'feat/a');
  git(other, 'commit', '-q', '--allow-empty', '-m', 'x');
  const o = await outcome(out, `git -C ${other} push origin HEAD:feat/a`);
  assert.match(o.queued.pushAsks, /a granted push runs from your worktree/);
  // A hand-written grant naming the clone's default under another name (a clone whose default is trunk): branchWhy
  // still refuses main.
  const main = setup({ grants: [grant(['main'])] });
  git(main.wt, 'update-ref', 'refs/remotes/origin/trunk', 'main');
  git(main.wt, 'symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/trunk');
  const mq = await outcome(main, 'git push origin HEAD:main');
  assert.match(mq.queued.pushAsks, /main is never pushed by a grant/);
  // No origin/HEAD and no reflog line naming the base: the reason names the fix.
  const nohead = setup({ grants: [grant(['feat/a'])], originHead: false });
  git(nohead.wt, 'reflog', 'expire', '--expire=all', '--all');
  const nh = await outcome(nohead, 'git push origin HEAD:feat/a');
  assert.match(nh.queued.pushAsks, /default branch cannot be read.*git remote set-head origin/);
});
test('#756: the fix the reason names for an unreadable default works in a single-branch clone of another branch', async () => {
  // A clone made with --single-branch -b fix/demo: no origin/main and no origin/HEAD, so set-head alone fails there.
  const src = tempDir();
  git(src, 'init', '-q', '-b', 'main');
  git(src, 'commit', '-q', '--allow-empty', '-m', 'init');
  git(src, 'branch', 'fix/demo');
  const wt = join(tempDir(), 'clone');
  git(tempDir(), 'clone', '-q', '--single-branch', '-b', 'fix/demo', src, wt);
  const s = setup({ wt });
  const r = await outcome(s, 'git push origin fix/demo');
  const hint = /: run (.+) in your clone, with <default> the default branch/.exec(r.queued?.pushAsks ?? '')?.[1];
  assert.ok(hint, r.queued?.pushAsks);
  // The worker runs the hint as written, <default> being main; each step is a plain git call.
  for (const step of hint.split(' && ')) {
    const [cmd, ...args] = step.replaceAll('<default>', 'main').split(' ');
    assert.equal(cmd, 'git', step);
    git(wt, ...args);
  }
  assert.deepEqual(await outcome(s, 'git push origin fix/demo'), { allow: true });
});
test('#756: a broker allow (a grant\'s, a go\'s, a switch\'s) is never the latest decision the master reads', () => {
  const D = tempDir();
  const owner = { at: '2026-12-01T10:00:00Z', worker: 'w', id: 'a-11111111', kind: 'question', decision: 'allow', by: 'owner', via: 'master' };
  const lines = [owner, { at: '2026-12-01T10:05:00Z', worker: 'w', id: '1-2', kind: 'request', decision: 'allow', by: 'owner', via: 'broker', proof: 'push-grant' }, { at: '2026-12-01T10:06:00Z', worker: 'w', id: '1-3', kind: 'request', decision: 'allow', by: 'master', via: 'broker', proof: 'go-merge' }];
  writeFileSync(join(D, 'approvals.jsonl'), lines.map((r) => `${JSON.stringify(r)}\n`).join(''));
  assert.deepEqual(lastDecision(D, 'w'), owner);
});

// #808: the reads after an own push, each refusal pinned by a case that carries only its own character.
test('#808: reads after the own push: allowed forms', async () => {
  const s = setup();
  for (const c of [
    'git push origin fix/demo; git log -1 2>&1 | tail -2', // the tail side's 2>&1
    'git push origin fix/demo; git log -1 2>&1; git status', // a 2>&1 before ;
    'git push origin fix/demo && git status && git log -1 && git rev-parse HEAD && git diff --stat', // more than three steps after the push
  ]) assert.deepEqual(await outcome(s, c), { allow: true }, c);
});
test('#808: reads after the own push: each refused shape goes to the owner', async () => {
  const s = setup();
  const own = 'git push origin fix/demo';
  for (const c of [
    `${own}; git -C a\\ status push origin main`, // a backslash, nothing else refused
    now(`${own}; git -C a\u00a0status push origin main`), // a blank the shell does not split on, nothing else refused
    split(`${own}; git log | tail -12345`), // five digits
    split(`${own}; git log | tail -3 x`), // tail with a file after the count
    split(`${own}; git log | head -n 3 x`),
    now(`${own} |& tail -3`), // |& is no plain pipe of the push
    now(`${own}; git log "x`), // a quote left open queues, never a deny
  ]) await waitsOrSplits(s, c);
  assert.deepEqual(records(s), []);
});

// #876: workers commit and push their own branch in one call (`git add <files> && git commit -q -m "..." && git push
// origin <branch>`); the push ask rule raised the request and ownPush let nothing run before the push, so each such line
// waited 600 s in the pane. A plain add of named files and a commit with a quoted message, joined by &&, before the own
// push now run; any other step before it, or the same steps around another branch's push, still go to the owner.
const MSG = '"fix(a): keep b (#1) see c\n\nWhy: <x> & y; checked.\n\nCo-Authored-By: A <a@example.com>"';
test('#876: git add of named files and git commit -m before the worker\'s own push run unasked', async () => {
  const s = setup();
  const lines = [
    `git add src/a.mjs tests/a.test.mjs && git commit -q -m ${MSG} && git push origin fix/demo`,
    `git add src/a.mjs && git commit -qm 'x: y' && git push origin fix/demo 2>&1 | tail -1; git log --oneline -1`,
    `git commit -m "x: y" -m "body" && git push -u origin HEAD`,
    `cd ${s.wt} && git add a.mjs && git commit -q -m "x" && git push origin fix/demo; git status`,
    `cd ${s.wt} && git add a.mjs && git commit -q -m ${MSG} && git push origin fix/demo`, // a cd and a message on many lines
    `git add a.mjs && git commit -m "x" && git push --force-with-lease origin fix/demo`,
    // Master review of #908: the timed-out lines had a read between the commit and the push, or a `cd <worktree>;`.
    `git add a.mjs && git commit -q -m "m" && git log --oneline -1 && git push origin fix/demo 2>&1 | tail -1`,
    `git add a.mjs && git commit -q -m "m" && git rev-parse --short HEAD && git push origin fix/demo`,
    `git add a.mjs && git commit -q -m "m" && git status --short; git push origin fix/demo`,
    `git add a.mjs && git status --short && git commit -m "x" && git diff --stat HEAD~1 | tail -3 && git push origin fix/demo`,
    `cd ${s.wt}; git add a.mjs && git commit -q -m "x" && git push origin fix/demo`,
    // chained-push: -a joins -q, and a fetch or a read before the push (measured in the pane's requests 2026-12-04..05).
    `git commit -qam "Revert the mutant (#938)" && git push origin fix/demo 2>&1 | tail -1`,
    `git commit -qam "m" && git diff 7d70f1f HEAD --stat | tail -1; git push origin fix/demo 2>&1 | tail -1`,
    `git commit -am "m" && git push origin fix/demo`,
    `git commit -aqm "m" && git push origin fix/demo`,
    `git commit -a -q -m "m" && git push origin fix/demo`,
    `git commit --all --quiet -m "m" && git push origin fix/demo`,
    `git fetch -q origin; git log --oneline HEAD..origin/main; git push -u origin fix/demo 2>&1 | tail -3`,
    `git fetch origin && git push origin fix/demo`,
    `git commit -qam "m" && git push --force-with-lease origin fix/demo`, // no fetch: the lease can still refuse
    `cd ${s.wt} && git fetch -q origin && git commit -qam "m" && git push origin fix/demo`,
  ];
  // #1255: joined by ; or a new line too, and reads alone before the push; after `cd <dir> &&` a ; is fine when the starting
  // folder is the worktree's as well (from any other folder it waits: the `away` cases below).
  const own = 'git push origin fix/demo';
  lines.push(
    `git add a.mjs; git commit -m "x"; ${own}`,
    `git add a.mjs\ngit commit -m "x" && ${own}`,
    `git log --oneline -1; ${own}`,
    now(`cd ${s.wt} && git add a.mjs && git commit -m "x" && git status --short; ${own}`),
    now(`cd ${s.wt} && git fetch -q origin; ${own}`),
    `cd ${s.wt} && git log -1; git add a.mjs && git commit -m "m" && git push origin HEAD`,
  );
  for (const c of lines) assert.deepEqual(await outcome(s, c), { allow: true }, c);
  assert.deepEqual(records(s).map((r) => [r.by, r.proof]), lines.map((c) => ['switch', /lease/.test(c) ? 'own-lease' : 'push-auto']));
});
test('#876: any other step before the own push, or add and commit before another push, still goes to the owner', async () => {
  const s = setup();
  const own = 'git push origin fix/demo';
  for (const c of [
    `git add a.mjs && git commit -m "x" && git push origin main`, // the default branch
    `git add a.mjs && git commit -m "x" && git push origin feat/a`, // another branch
    `git add a.mjs && git commit -m "x" && git push origin +fix/demo`, // a force
    split(`git add a.mjs && git switch feat/a && ${own}`), // a switch changes what HEAD names
    now(`git add a.mjs && git commit -m "x" || ${own}`),
    split(`git add -A && ${own}`), // more than the named files
    split(`git add . && ${own}`),
    split(`git add ./ && git commit -m "x" && ${own}`), // the folder itself, spelled another way (code-review of 8b3881a)
    split(`git add ./. && git commit -m "x" && ${own}`),
    split(`git add src/ && git commit -m "x" && ${own}`),
    split(now(`git add a.mjs && git commit -m "x" && cd ${s.wt} && ${own}`)), // the push in another folder than the commit
    split(`git add -- a.mjs && ${own}`),
    split(`git add ../other/a.mjs && ${own}`),
    split(`git add ${s.wt}/a.mjs && ${own}`),
    split(`git add .git/config && ${own}`),
    `git commit -am "x" && ${own} && git push origin main`,
    split(`git commit -a && ${own}`), // no message: an editor would open
    now(`git commit -qa -F tmp/msg && ${own}`),
    now(`git commit -aS -m "x" && ${own}`), // a letter outside a and q
    now(`git commit -an -m "x" && ${own}`),
    now(`git commit -ac "x" && ${own}`),
    // #989: a flag cluster ending in m must be a and q only (-n skips the hooks, -s signs off): the `-[a-z]*m` mutant passed these.
    now(`git commit -anm "x" && ${own}`),
    now(`git commit -asm "x" && ${own}`),
    now(`git commit -qnm "x" && ${own}`),
    split(`git commit -am "x" --amend && ${own}`),
    now(`git commit -a --no-verify -m "x" && ${own}`),
    now(`git commit -am "$(date)" && ${own}`),
    now(`git commit -am "x" -a=y && ${own}`),
    now(`git -C x commit -am "x" && ${own}`),
    now(`cd /tmp && git commit -am "x" && ${own}`),
    now(`git fetch --upload-pack=x origin; ${own}`),
    now(`git fetch -u origin && ${own}`),
    now(`git fetch other && ${own}`),
    // A fetch refreshes the tracking ref a bare lease compares against: the lease could never refuse, a plain force.
    now(`git fetch -q origin && git push --force-with-lease origin fix/demo`),
    now(`git fetch origin; git push --force-with-lease origin fix/demo`),
    now(`git commit -qam "m" && git fetch -q origin && git push origin fix/demo --force-with-lease`),
    now(`git fetch -q; ${own}`), // a bare fetch takes the branch's upstream remote
    now(`git fetch && ${own}`),
    now(`git fetch origin main:main && ${own}`), // a fetch that writes a local branch
    now(`git fetch origin +a:b && ${own}`),
    now(`git fetch --all && ${own}`),
    now(`git fetch -q origin || ${own}`),
    split(`git fetch -q origin | tail -1; ${own}`),
    now(`cd ${s.wt} && git fetch -q; ${own}`), // a failed cd would run the fetch elsewhere
    split(`git fetch -q origin; ${own}; sleep 1`),
    `git fetch -q origin; ${own} && gh run list`,
    split(`git commit -s -m "x" && ${own}`),
    now(`git commit --git-dir=x -m "x" && ${own}`),
    now(`git --git-dir=x commit -m "x" && ${own}`),
    now(`git -C x commit -m "x" && ${own}`),
    split(`git add a.mjs | tail -1 && ${own}`),
    now(`git add -f .env && ${own}`),
    now(`git add $(ls) && ${own}`),
    now(`git add *.mjs && ${own}`),
    split(`git add a.mjs > tmp/x && ${own}`),
    `git commit -m "$(rm -rf tmp)" && ${own}`,
    `git commit -m "\`rm -rf tmp\`" && ${own}`,
    now(`git commit -m "a\\" && rm -rf tmp && echo \\"" && ${own}`),
    now(`git commit -m "x" --no-verify && ${own}`),
    split(`git commit --amend -m "x" && ${own}`),
    now(`git commit -m "x" -c core.hooksPath=tmp && ${own}`),
    split(`git commit -F tmp/msg && ${own}`),
    split(`git commit -q && ${own}`), // no message: an editor would open
    now(`git -c core.hooksPath=tmp commit -m "x" && ${own}`),
    now(`GIT_DIR=x git commit -m "x" && ${own}`),
    `rm -rf tmp && git add a.mjs && ${own}`,
    now(`git add a.mjs && git commit -m "x" && git -C ../other push origin fix/demo`), // the push in another folder
    now(`cd /tmp && git add a.mjs && git commit -m "x" && ${own}`), // the commit outside the worktree
    `git add a.mjs && git commit -m "x" && ${own} && git push origin main`,
    now(`git add a.mjs && git commit -m 'x' && ${own} & `),
    // Master review of #908: only plain reads between the commit and the push, and a cd; only to an absolute folder.
    now(`git add a.mjs && git commit -m "x" && git tag v1 && ${own}`),
    now(`git add a.mjs && git commit -m "x" && git log --output=tmp/x && ${own}`),
    now(`git add a.mjs && git commit -m "x" && git diff -otmp/x && ${own}`),
    split(`git add a.mjs && git commit -m "x" && git log > tmp/x && ${own}`),
    `git add a.mjs && git commit -m "x" && git log "$(rm -rf tmp)" && ${own}`,
    now(`git add a.mjs && git commit -m "x" && git log | sh && ${own}`),
    now(`cd tmp; git add a.mjs && git commit -m "x" && ${own}`), // a relative cd (CDPATH)
  ]) await waitsOrSplits(s, c);
  // From a folder outside the worktree (the owner's checkout), a commit there and a push named into the worktree.
  const away = tempDir();
  git(away, 'init', '-q', '-b', 'main');
  // A cd; into the worktree: when it fails, the commit runs in the starting folder.
  for (const c of [now(`git add a.mjs && git commit -m "x" && git -C ${s.wt} push origin fix/demo`), now(`git commit -m "x" && cd ${s.wt} && ${own}`), now(`cd ${s.wt}; git add a.mjs && git commit -m "x" && ${own}`), now(`cd ${s.wt} && git add a.mjs && git commit -m "x" && git status --short; ${own}`), now(`cd ${s.wt} && git log -1; git add a.mjs && git commit -m "m" && ${own}`), now(`cd ${s.wt} && git fetch -q origin; ${own}`)]) asks(await outcome(s, c, { cwd: away }), c, c);
  // A folder outside the worktree whose .git file names the worktree's git dir: the same repo, outside the worktree.
  const alias = tempDir();
  writeFileSync(join(alias, '.git'), `gitdir: ${execFileSync('git', ['-C', s.wt, 'rev-parse', '--absolute-git-dir'], { encoding: 'utf8' }).trim()}\n`);
  assert.ok((await outcome(s, `git add a.mjs && git commit -m "x" && ${own}`, { cwd: alias })).queued, 'a folder outside with the same git dir');
  // Master review of 517b7b0: the same folder, with the push named into the worktree by -C, from it, by cd && and by cd;.
  const viaC = `git add a.mjs && git commit -m "x" && git -C ${s.wt} push origin fix/demo`;
  for (const [c, cwd] of [[viaC, alias], [now(`cd ${alias} && ${viaC}`), s.wt], [now(`cd ${alias}; ${viaC}`), s.wt]]) asks(await outcome(s, c, { cwd }), c, `${c} from ${cwd}`);
  // From a clone made inside the worktree: the commit would land in that repo (code-review of 8b3881a).
  const nested = join(s.wt, 'vendor');
  mkdirSync(nested);
  git(nested, 'init', '-q', '-b', 'fix/demo');
  for (const c of [now(`git add a.mjs && git commit -m "x" && cd ${s.wt} && ${own}`), now(`cd ${nested} && git add a.mjs && git commit -m "x" && git -C ${s.wt} push origin fix/demo`), now(`cd ${s.wt}; git add a.mjs && git commit -m "x" && ${own}`)]) asks(await outcome(s, c, { cwd: nested }), c);
  const line = `cd ${nested} && git add a.mjs && git commit -m "x" && git -C ${s.wt} push origin fix/demo`;
  asks(await outcome(s, line), now(line)); // a nested repo by cd &&, run from the worktree
  assert.deepEqual(records(s), []);
});

// #846 item 4: the worker's own branch is the one it was started on (workers.json branch), not a shared branch it
// switched to; a record without the field keeps reading HEAD's branch.
test('#846: a push of a branch the worker switched to, other than its recorded branch, goes to the owner', async () => {
  const s = setup();
  const reg = JSON.parse(readFileSync(join(s.data, 'workers.json'), 'utf8'));
  reg.workers[0].branch = 'fix/demo';
  writeFileSync(join(s.data, 'workers.json'), JSON.stringify(reg));
  assert.deepEqual(await outcome(s, 'git push origin fix/demo'), { allow: true });
  git(s.wt, 'switch', '-q', 'feat/a');
  for (const c of ['git push origin feat/a', 'git push origin HEAD', 'git push --force-with-lease origin feat/a']) {
    const r = await outcome(s, c);
    assert.match(r.queued?.pushAsks ?? '', /feat\/a is not the branch you were started on \(fix\/demo\)/, c);
  }
  // No branch in the record: HEAD's branch stands in, as before.
  const old = setup();
  git(old.wt, 'switch', '-q', 'feat/a');
  assert.deepEqual(await outcome(old, 'git push origin feat/a'), { allow: true });
});

// #914: workers write the lease out (`--force-with-lease=<branch>:<sha>`), as git's docs show it, and cut the output with
// `| head -N`; both went to the owner. The explicit lease of the own branch to its own name now runs; a lease naming
// another ref, a value that is no object id, or an empty one (must not exist) still asks.
test('#914: the explicit lease of the worker\'s own branch runs unasked', async () => {
  const s = setup();
  const sha = execFileSync('git', ['-C', s.wt, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  const lines = [
    `git push --force-with-lease=fix/demo:${sha} origin fix/demo`,
    `git push --force-with-lease=fix/demo:${sha.slice(0, 7)} origin fix/demo 2>&1 | tail -5`,
    `git push --force-with-lease=refs/heads/fix/demo:${sha} origin fix/demo`,
    `git push -q --force-with-lease=fix/demo:${sha.toUpperCase()} origin HEAD`,
    `git -C ${s.wt} push --force-with-lease=fix/demo:${sha} -u origin fix/demo; git log --oneline -1`,
    `git push --force-with-lease=fix/demo:${'a'.repeat(64)} origin fix/demo`, // a SHA-256 id (git refuses a lease that does not hold)
  ];
  for (const c of lines) assert.deepEqual(await outcome(s, c), { allow: true }, c);
  assert.deepEqual(records(s).map((r) => [r.by, r.proof]), lines.map(() => ['switch', 'own-lease']));
});
test('#914: an explicit lease of anything but the own branch, or with no object id, goes to the owner', async () => {
  const s = setup();
  const sha = execFileSync('git', ['-C', s.wt, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  for (const c of [
    `git push --force-with-lease=main:${sha} origin fix/demo`, // the lease names another ref
    `git push --force-with-lease=feat/a:${sha} origin fix/demo`,
    `git push --force-with-lease=refs/heads/main:${sha} origin fix/demo`,
    `git push --force-with-lease=fix/demo:${sha} origin main`, // the push sends main
    `git push --force-with-lease=main:${sha} origin main`,
    `git push --force-with-lease=feat/a:${sha} origin feat/a`, // another branch, its own lease
    `git push --force-with-lease=fix/demo:${sha} origin fix/demo:main`,
    `git push --force-with-lease=fix/demo:${sha} origin +fix/demo`,
    `git push --force-with-lease=fix/demo:${sha} origin HEAD:feat/a`,
    'git push --force-with-lease=fix/demo: origin fix/demo', // an empty value: must not exist
    `git push --force-with-lease=fix/demo:${sha.slice(0, 6)} origin fix/demo`, // six digits
    `git push --force-with-lease=fix/demo:${sha}${sha.slice(0, 25)} origin fix/demo`, // 65 digits
    'git push --force-with-lease=fix/demo:origin/main origin fix/demo', // a ref as the value
    'git push --force-with-lease=fix/demo:HEAD~1 origin fix/demo',
    `git push --force-with-lease=fix/demo:${sha} --force-with-lease=main:${sha} origin fix/demo`, // a second lease
    `git push --force-with-lease=:${sha} origin fix/demo`,
    `git push --force-with-lease=fix/demo:${sha} origin fix/demo; rm -rf x`,
  ]) asks(await outcome(s, c), c);
  assert.deepEqual(records(s), []);
});
// #914 comment: `| head -N` after a push stays with the owner, measured 2026-12-04: against a remote whose pre-receive hook
// prints, `git push origin <b> 2>&1 | head -3` ended git with SIGPIPE (141) mid-push while the pipeline read 0, the remote
// ref moved and the local origin/<b> did not, and no result line was shown. Its reason says to cut with | tail -N.
test('#914: the own push cut by | head -N is refused at once with | tail -N; another push cut by it asks with that reason', async () => {
  for (const switches of [undefined, { global: { push: 'ask' } }]) {
    const s = setup({ switches });
    for (const c of [now('git push origin fix/demo 2>&1 | head -20'), now('git push --force-with-lease origin fix/demo | head -n 3'), now('git push -u origin HEAD 2>&1 | head -1')]) {
      const r = await outcome(s, c);
      asks(r, c, `${JSON.stringify(switches)}: ${c}`);
      assert.match(r.deny, /word for word: `git push .* 2>&1 \| tail -3`/, c);
    }
    // The merge push and a granted push cut by head say the same (the go or grant judges them once cut by tail).
    for (const c of ['git push origin fix/demo:main 2>&1 | head -3', 'git push origin HEAD:feat/b | head -2']) assert.match((await outcome(s, c)).queued?.pushAsks ?? '', /^the output is cut by \| head -N/, c);
    // Another branch cut by head keeps the other branch's reason.
    assert.match((await outcome(s, 'git push origin feat/a 2>&1 | head -3')).queued?.pushAsks ?? '', /feat\/a is not the branch checked out/);
    assert.deepEqual(records(s), []);
  }
});

// #942: goPush asked ownLease without its reason, so a merge push of a branch that is not the worker's own reached the
// pane with an empty one (or the push switch's default line). The reason is the worker's own to fix, as on its own push,
// so it carries no asksBy go (master review of #950): the answer says to fix it and run the call again, not to wait on
// the master.
test('#942: a merge push refused for its branch names why, as the worker\'s own to fix', async () => {
  const go = { at: new Date().toISOString(), worker: 'worker-1', id: 'g-1', kind: 'go', by: 'master' };
  const s = setup({ approvals: [go] });
  const other = await outcome(s, 'git push origin feat/a:main');
  assert.match(other.queued?.pushAsks ?? '', /^feat\/a is not the branch checked out in your worktree$/);
  assert.equal(other.queued.asksBy, undefined);
  assert.match(pushAsksLine(other.queued), /^push auto asks: feat\/a is not the branch checked out/);
  const reg = JSON.parse(readFileSync(join(s.data, 'workers.json'), 'utf8'));
  reg.workers[0].branch = 'fix/demo';
  writeFileSync(join(s.data, 'workers.json'), JSON.stringify(reg));
  git(s.wt, 'switch', '-q', 'feat/a');
  const started = await outcome(s, 'git push origin feat/a:main');
  assert.match(started.queued?.pushAsks ?? '', /^feat\/a is not the branch you were started on \(fix\/demo\)$/);
  assert.equal(started.queued.asksBy, undefined);
  git(s.wt, 'switch', '-q', 'fix/demo');
  git(s.wt, 'config', 'branch.fix/demo.remote', 'origin');
  git(s.wt, 'config', 'branch.fix/demo.merge', 'refs/heads/main');
  const up = await outcome(s, 'git push origin fix/demo:main');
  assert.match(up.queued?.pushAsks ?? '', /^branch fix\/demo tracks origin\/main \(upstream of another name\): run git config --unset-all branch\.fix\/demo\.merge/);
  assert.equal(up.queued.asksBy, undefined);
  git(s.wt, 'config', '--unset-all', 'branch.fix/demo.merge');
  git(s.wt, 'config', '--unset-all', 'branch.fix/demo.remote');
  git(s.wt, 'config', 'push.followTags', 'true');
  const tags = await outcome(s, 'git push origin fix/demo:main');
  assert.match(tags.queued?.pushAsks ?? '', /^push\.followTags is true/);
  assert.equal(tags.queued.asksBy, undefined);
  assert.deepEqual(records(s).filter((r) => r.proof === 'go-merge'), []);
  // When the wait ends, the answer says to fix the push and run it again, not to wait on the master.
  const w = setup({ approvals: [go], config: { timeoutSeconds: 1 } });
  git(w.wt, 'config', 'push.followTags', 'true');
  const d = await outcome(w, 'git push origin fix/demo:main', { wait: true });
  assert.match(d.deny, /^push auto asks: push\.followTags is true.*If you fix the push as the reason says, run the same call again\.$/);
  assert.doesNotMatch(d.deny, /merge push waits for a go|Once the master has done/);
});

// #1074: workers still chained their own push with other steps (made-up shapes of the incident lines below). The plain
// own push with -u or --set-upstream and its output cut by `2>&1 | tail -N` runs unasked; a push joined with any other
// command still goes to the owner, and its deny names the push call to resend alone, word for word. A push to main
// inside a chain asks with the push switch's reason, never the split hint.
test('#1074: the own push alone with -u and | tail runs; chained, it asks and the deny names the push to resend', async () => {
  const s = setup({ config: { timeoutSeconds: 1, pollMs: 50 } });
  for (const c of ['git push -u origin fix/demo 2>&1 | tail -2', 'git push --set-upstream origin fix/demo 2>&1 | tail -n 2', 'git push -q -u origin fix/demo']) assert.deepEqual(await outcome(s, c), { allow: true }, c);
  const chained = [
    [now('git push origin fix/demo 2>&1 | tail -3; (timeout 1500 node scripts/done-check.mjs -- npm test > tmp/check.log 2>&1; echo exit $?) | tail -3'), 'git push origin fix/demo'],
    [now('git push -u origin fix/demo 2>&1 | tail -3; sed -n 1,40p ~/.claude/gh-accounts.md | head -20'), 'git push -u origin fix/demo'],
    [split(`cd ${s.wt}; sleep 20; git push origin fix/demo 2>&1 | tail -4; git log -1 --format=%h`), 'git push origin fix/demo'],
    [now('trash bin/__pycache__; git push -u origin fix/demo 2>&1 | tail -2'), 'git push -u origin fix/demo'],
    ['git push origin fix/demo 2>&1 | tail -2; gh pr list --head fix/demo --json number -q .[0].number', 'git push origin fix/demo'],
    ['git push --set-upstream origin fix/demo; npm publish', 'git push --set-upstream origin fix/demo'],
  ];
  for (const [c] of chained) await waitsOrSplits(s, c);
  for (const [c, push] of chained) {
    const { deny } = await outcome(s, c, { wait: true });
    if (told.has(c)) {
      assert.ok(deny.endsWith(` Send your own push as its own Bash call, word for word: \`${push} 2>&1 | tail -3\`.`), `${c}: ${deny}`);
      continue;
    }
    assert.ok(deny.includes('This line joins your own push with other steps'), `${c}: ${deny}`);
    assert.ok(deny.endsWith(`Run each step that came before the push first, then send the push as its own Bash call, word for word: \`${push} 2>&1 | tail -3\`.`), `${c}: ${deny}`);
  }
  const main = await outcome(s, 'git diff origin/main HEAD --stat | tail -1; git push origin fix/demo:main 2>&1 | tail -3', { wait: true });
  assert.match(main.deny, /^push auto asks: push auto here is the default/);
  assert.doesNotMatch(main.deny, /joins your own push|send the push as its own Bash call/);
  assert.deepEqual(records(s).map((r) => r.proof), ['push-auto', 'push-auto', 'push-auto']);
});
