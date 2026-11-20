import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { ROOT, tempDir } from './helpers.mjs';

// #403: a worker's push under the ask switch timed out after 600 s in its own session, unseen by the master, right
// after the owner had approved the worker's [อนุมัติ] push question in the master chat.
const BROKER = join(ROOT, 'scripts', 'broker.mjs');
const SESSION = 'session-worker-1';
const FAST = { version: 1, timeoutSeconds: 30, pollMs: 50 };
const Q = '[อนุมัติ] push fix/demo and open the PR? [push and open the PR (แนะนำ) | not now]';

// The worker's worktree, and another clone: local branches and tags the pushes name.
const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd, stdio: 'ignore' });
function repo(branches, tags = []) {
  const dir = tempDir();
  git(dir, 'init', '-q', '-b', 'main');
  git(dir, 'commit', '-q', '--allow-empty', '-m', 'init');
  for (const b of branches) git(dir, 'branch', b);
  for (const t of tags) git(dir, 'tag', t);
  return dir;
}
const WT = repo(['fix/demo', 'fix/demo-2', 'fix/other', 'fix/both', 'heads/main', 'release-1.0'], ['fix/both', 'fix/tagged', 'v2.0.0-rc1']);
const OTHER = repo(['fix/demo']);

function setup(approvals = []) {
  const cfg = join(tempDir(), 'cfg');
  const data = join(cfg, 'onscope');
  mkdirSync(data, { recursive: true });
  const reg = { version: 1, workers: [{ name: 'worker-1', session: SESSION, master: 'm', repo: 'demo-api', worktree: WT, thread: 'thread:demo', started: '2026-11-01T10:00:00+07:00' }] };
  writeFileSync(join(data, 'workers.json'), JSON.stringify(reg));
  writeFileSync(join(data, 'broker.json'), JSON.stringify(FAST));
  writeFileSync(join(data, 'approvals.jsonl'), approvals.map((r) => `${JSON.stringify(r)}\n`).join(''));
  return { data, queue: join(data, 'queue'), env: { PATH: process.env.PATH, HOME: cfg, CLAUDE_CONFIG_DIR: cfg } };
}
const ago = (min) => new Date(Date.now() - min * 60_000).toISOString();
// As worker.mjs --approve records the owner's yes to a question.
const yes = (o = {}) => ({ at: ago(5), worker: 'worker-1', id: 'a-1234abcd', kind: 'question', what: Q, decision: 'allow', by: 'owner', via: 'master', master: 'm', ...o });
const push = (command, mode = 'bypassPermissions', cwd = WT) => JSON.stringify({ hook_event_name: 'PermissionRequest', session_id: SESSION, cwd, permission_mode: mode, tool_name: 'Bash', tool_input: { command } });

function run(args, env, input) {
  const child = spawn(process.execPath, [BROKER, ...args], { env });
  let stdout = '';
  let stderr = '';
  child.stdout.on('data', (d) => (stdout += d));
  child.stderr.on('data', (d) => (stderr += d));
  const done = new Promise((resolve) => child.on('close', (code) => resolve({ code, stdout, stderr })));
  child.stdin.end(input ?? '');
  return { child, done, out: () => stdout };
}
async function waitFor(fn, ms = 5000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const v = fn();
    if (v) return v;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error('timed out waiting');
}
const recs = (s) => readFileSync(join(s.data, 'approvals.jsonl'), 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l));
// Queued (the prompt the owner must answer), or answered at once: which one, then the broker is ended.
async function outcome(s, command, mode, cwd) {
  const b = run([], s.env, push(command, mode, cwd));
  const first = await Promise.race([b.done.then((o) => ({ answered: o })), waitFor(() => existsSync(s.queue) && readdirSync(s.queue).some((f) => f.endsWith('.json'))).then(() => ({ queued: true }))]);
  if (first.queued) {
    b.child.kill('SIGTERM');
    await b.done;
    return 'queued';
  }
  return JSON.parse(first.answered.stdout).hookSpecificOutput.decision.behavior;
}

test('the owner\'s recorded yes to an [อนุมัติ] push question passes that branch\'s push at once, once, and is recorded', async () => {
  const s = setup([yes()]);
  assert.equal(await outcome(s, 'git push -u origin fix/demo'), 'allow');
  const rec = recs(s).at(-1);
  assert.deepEqual([rec.kind, rec.decision, rec.by, rec.via, rec.proof, rec.carried, rec.worker], ['request', 'allow', 'owner', 'broker', 'carried-push', 'a-1234abcd', 'worker-1']);
  assert.match(rec.what, /git push -u origin fix\/demo/);
  // Once: the next push of it asks again.
  assert.equal(await outcome(s, 'git push origin fix/demo'), 'queued');
});

test('a question holding the backticked command, or with no choices, carries; so does a push from a folder inside the worktree', async () => {
  assert.equal(await outcome(setup([yes({ what: '[อนุมัติ] run `git push -u origin fix/demo` and open the PR? [push and open the PR (แนะนำ) | not now]' })]), 'git push -u origin fix/demo'), 'allow');
  assert.equal(await outcome(setup([yes({ what: '[อนุมัติ] push fix/demo and open the PR' })]), 'git push origin fix/demo'), 'allow');
  mkdirSync(join(WT, 'src'), { recursive: true });
  assert.equal(await outcome(setup([yes()]), 'git push origin fix/demo', undefined, join(WT, 'src')), 'allow');
});

test('a pane press recorded by --approved carries too; its time is the press', async () => {
  const s = setup([yes({ via: 'pane', at: ago(1), promptAt: ago(30), choice: 'push and open the PR' })]);
  assert.equal(await outcome(s, 'git push origin fix/demo:fix/demo'), 'allow');
  assert.equal(await outcome(setup([yes({ proof: 'reworded', from: 'push it' })]), 'git push origin fix/demo'), 'allow', 'a reworded press is the owner\'s own');
});

test('no carry without the owner\'s own fresh plain yes to a push of that very branch', async () => {
  const cases = [
    ['another branch', [yes()], 'git push -u origin fix/other'],
    ['a branch that only starts the same', [yes()], 'git push -u origin fix/demo-2'],
    ['a forced push', [yes()], 'git push --force origin fix/demo'],
    ['a lease push', [yes()], 'git push --force-with-lease origin fix/demo'],
    ['a chained command', [yes()], 'git push origin fix/demo && git push origin main'],
    ['another destination', [yes()], 'git push origin fix/demo:main'],
    ['main', [yes({ what: '[อนุมัติ] push main? [push | not now]' })], 'git push origin main'],
    ['HEAD', [yes({ what: '[อนุมัติ] push HEAD to fix/demo? [push | not now]' })], 'git push origin HEAD'],
    ['a full ref', [yes({ what: '[อนุมัติ] push refs/heads/fix/demo? [push | not now]' })], 'git push origin refs/heads/fix/demo'],
    ['a question naming a longer branch', [yes({ what: '[อนุมัติ] push fix/demo-2 and open the PR? [push (แนะนำ) | not now]' })], 'git push origin fix/demo'],
    ['a question naming it under a prefix', [yes({ what: '[อนุมัติ] push release/fix/demo? [push (แนะนำ) | not now]' })], 'git push origin fix/demo'],
    ['a plain yes whose first choice holds', [yes({ what: '[อนุมัติ] push fix/demo or hold it? [hold it (แนะนำ) | push fix/demo]' })], 'git push origin fix/demo'],
    ['a plain yes whose first choice says not to push', [yes({ what: '[อนุมัติ] push fix/demo? [do not push yet (แนะนำ) | push fix/demo]' })], 'git push origin fix/demo'],
    ['a tag', [yes({ what: '[อนุมัติ] push v1.2.3? [push | not now]' })], 'git push origin v1.2.3'],
    ['a branch git does not have', [yes({ what: '[อนุมัติ] push fix/gone? [push | not now]' })], 'git push origin fix/gone'],
    ['a first choice that does not push', [yes({ what: '[อนุมัติ] push fix/demo? [merge it locally (แนะนำ) | push fix/demo]' })], 'git push origin fix/demo'],
    ['a pre-release tag', [yes({ what: '[อนุมัติ] push v2.0.0-rc1? [push | not now]' })], 'git push origin v2.0.0-rc1'],
    ['a tag named like a branch', [yes({ what: '[อนุมัติ] push fix/tagged? [push | not now]' })], 'git push origin fix/tagged'],
    ['a name that is a branch and a tag', [yes({ what: '[อนุมัติ] push fix/both? [push | not now]' })], 'git push origin fix/both'],
    ['heads/main, which is main', [yes({ what: '[อนุมัติ] push heads/main? [push | not now]' })], 'git push origin heads/main'],
    ['a push split over two lines', [yes()], 'git push origin\nfix/demo'],
    ['a question that says no push yet', [yes({ what: '[อนุมัติ] merge fix/demo locally (no push yet)? [merge (แนะนำ) | not now]' })], 'git push origin fix/demo'],
    ['a question that pushes another branch', [yes({ what: '[อนุมัติ] push fix/other once fix/demo is merged? [push fix/other (แนะนำ) | not now]' })], 'git push origin fix/demo'],
    ['a first choice that keeps it without a push', [yes({ what: '[อนุมัติ] push fix/demo? [keep fix/demo without a push (แนะนำ) | push fix/demo]' })], 'git push origin fix/demo'],
    ['a first choice that pushes later', [yes({ what: '[อนุมัติ] push fix/demo? [push it after CI (แนะนำ) | push now]' })], 'git push origin fix/demo'],
    ['a recorded choice with no choices in the question', [yes({ what: '[อนุมัติ] push fix/demo', choice: 'hold' })], 'git push origin fix/demo'],
    ['a question with no push in it', [yes({ what: '[อนุมัติ] merge fix/demo? [merge | not now]' })], 'git push origin fix/demo'],
    ['a deny', [yes({ decision: 'deny' })], 'git push origin fix/demo'],
    ['a yes denied later', [yes(), yes({ at: ago(1), decision: 'deny' })], 'git push origin fix/demo'],
    ['another choice', [yes({ choice: 'not now' })], 'git push origin fix/demo'],
    ['the master\'s own record', [yes({ by: 'master' })], 'git push origin fix/demo'],
    ['a yes passed on an earlier order', [yes({ proof: 'order' })], 'git push origin fix/demo'],
    ['a yes carried from an expired ask', [yes({ proof: 'carried' })], 'git push origin fix/demo'],
    ['another worker\'s yes', [yes({ worker: 'worker-2' })], 'git push origin fix/demo'],
    ['a yes over an hour old', [yes({ at: ago(61) })], 'git push origin fix/demo'],
    ['a pane press over an hour old', [yes({ via: 'pane', at: ago(1), promptAt: ago(61) })], 'git push origin fix/demo'],
    ['a yes already carried', [yes(), { at: ago(2), worker: 'worker-1', id: '1-2', kind: 'request', decision: 'allow', by: 'owner', carried: 'a-1234abcd' }], 'git push origin fix/demo'],
    ['a request record', [yes({ kind: 'request', what: 'Bash: git push origin fix/demo' })], 'git push origin fix/demo'],
  ];
  for (const [why, approvals, command] of cases) assert.equal(await outcome(setup(approvals), command), 'queued', why);
  // Outside bypassPermissions the prompt may be the secret scan's ask about a credential: only the owner answers it.
  // Only in the worker's own worktree: the same branch in another clone is another repo's push.
  assert.equal(await outcome(setup([yes()]), 'git push origin fix/demo', undefined, OTHER), 'queued', 'another clone');
  for (const mode of ['default', 'acceptEdits', 'plan', null]) assert.equal(await outcome(setup([yes()]), 'git push origin fix/demo', mode), 'queued', String(mode));
});

test('a carry that cannot take the approvals lock (another live holder) asks the owner, as before', async () => {
  const s = setup([yes()]);
  writeFileSync(join(s.data, 'approvals.jsonl.lock'), `${process.pid} held-by-the-test`);
  s.env.ONSCOPE_LOCK_WAIT_MS = '200';
  assert.equal(await outcome(s, 'git push origin fix/demo'), 'queued');
  assert.equal(recs(s).length, 1, 'nothing carried');
});

test('--watch prints each waiting request once, at once, with the id the master approves', async () => {
  const s = setup();
  const w = run(['--watch', '--for', '20'], s.env);
  await waitFor(() => w.out().includes('watching'));
  const b = run([], s.env, push('git push origin fix/demo'));
  const line = await waitFor(() => w.out().split('\n').find((l) => l.startsWith('worker-1 ')), 3000);
  const id = readdirSync(s.queue).find((f) => f.endsWith('.json')).slice(0, -5);
  assert.match(line, new RegExp(`^worker-1 ${id} request Bash: git push origin fix/demo \\(denied by itself at \\d\\d:\\d\\d\\)`));
  assert.match(line, new RegExp(`--approve worker-1 ${id} allow`));
  await new Promise((r) => setTimeout(r, 1500));
  assert.equal(w.out().split('\n').filter((l) => l.startsWith('worker-1 ')).length, 1, 'printed once');
  b.child.kill('SIGTERM');
  w.child.kill('SIGTERM');
  await Promise.all([b.done, w.done]);
});

test('--watch ends by itself after --for seconds, saying so', async () => {
  const s = setup();
  const o = await run(['--watch', '--for', '1'], s.env).done;
  assert.equal(o.code, 0, o.stderr);
  assert.match(o.stdout, /stopped after 1 s/);
  assert.notEqual((await run(['--watch', '--for', '0'], s.env).done).code, 0);
});
