// worker.mjs --fresh <name>: a worker that reported `restart me fresh` (brief.md) is ended and started again on its
// handoff by one command, with the same arguments; refused with the reason, nothing changed, while it is mid-command, an
// approval of it is listed, its inbox holds unread messages or its thread has no handoff from its session. The fakes and
// setup are tests/lib/worker-fixture.mjs's (a fake claude whose --bg writes the session file).
import { spawnSync } from 'node:child_process';
import { quote } from '../scripts/lib/quote.mjs';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { send } from '../scripts/lib/inbox.mjs';
import { asksFresh, inboxWatch } from '../skills/master/scripts/lib/inbox-watch.mjs';
import { AS_WORKER, NO_THREAD, gitIn, roles, run, setup, threadFile, workers, WORKER } from './lib/worker-fixture.mjs';

const TAIL = 'Resume from the handoff in thread:refund.';
const EXTRA = ['--shares', 'docs/formats.md', '--check', 'npm test', '--out-of-scope', 'the billing page', '--model', 'opus'];

// A started worker with one commit in its worktree and its thread as a worker that asked for a fresh restart leaves it:
// its latest destination, a handoff note from its session (`by`), and `waiting` questions.
function started({ by, destination = 'refunds also reach the ledger', waiting = 'null', front = '' } = {}) {
  const s = setup();
  const res = run(s, ['--repo', s.repo, '--name', 'refund', ...NO_THREAD, ...EXTRA]);
  assert.equal(res.code, 0, res.stderr);
  const [w] = workers(s);
  writeFileSync(join(w.worktree, 'refund.md'), 'a refund\n');
  gitIn(w.worktree, 'add', 'refund.md');
  gitIn(w.worktree, 'commit', '-qm', 'feat: refund');
  mkdirSync(join(s.data, 'domains', 'shop-demo', 'threads'), { recursive: true });
  writeFileSync(threadFile(s, 'refund'), `---\nid: thread:refund\ndomain: shop-demo\nstatus: in-progress\nowner: ${w.session}\nwaiting_on_owner: ${waiting}\n${front}---\n# refund\n**Destination:** ${destination}\n**Check:** ⏳\n\n## Next\n- tests\n\n## Notes\n- 2026-12-05 10:00 ${by ?? w.session}: handoff: the endpoint is done, its tests are next\n`);
  return { s, w };
}
const bgStarts = (s) => s.claudeCalls().filter((c) => c.argv[0] === '--bg');
const destinationOf = (s) => /^\*\*Destination \(the owner's words\):\*\* (.*)$/m.exec(readFileSync(workers(s)[0].brief, 'utf8'))[1];

test('--fresh ends the worker and starts it again with the same arguments, the thread destination and the handoff line, its worktree kept', () => {
  const { s, w } = started();
  // A `reported` mark would have --end mark the thread done: --fresh drops it first.
  assert.equal(run(s, ['--reported', 'refund']).code, 0);
  const res = run(s, ['--fresh', 'refund']);
  assert.equal(res.code, 0, res.stderr);
  assert.match(res.stdout, /removed refund from the worker registry/);
  assert.match(res.stdout, /restarted refund fresh: a new session on its handoff in thread:refund/);
  assert.equal(bgStarts(s).length, 2, 'one start, then one start again');
  const [n] = workers(s);
  for (const k of ['repoPath', 'owns', 'shares', 'check', 'outOfScope', 'model', 'master', 'branch', 'thread', 'worktree']) assert.deepEqual(n[k], w[k], k);
  assert.equal(n.reported, undefined);
  assert.notEqual(n.started, undefined);
  assert.equal(destinationOf(s), `refunds also reach the ledger ${TAIL}`);
  assert.match(readFileSync(n.brief, 'utf8'), /^\*\*Domain:\*\* shop-demo$/m);
  assert.ok(existsSync(join(w.worktree, 'refund.md')), 'its worktree and commit stay');
  assert.equal(gitIn(w.worktree, 'rev-parse', '--abbrev-ref', 'HEAD').stdout.trim(), 'feat/refund');
  assert.match(readFileSync(threadFile(s, 'refund'), 'utf8'), /^status: in-progress$/m, 'the thread stays open');
});

// #1167: a start needs --model; a worker started before that has no model in its entry and still restarts, on Claude
// Code's default model as before.
test('--fresh restarts a worker whose entry has no model (started before --model was required) on --model default', () => {
  const { s } = started();
  const reg = JSON.parse(readFileSync(s.registry, 'utf8'));
  delete reg.workers[0].model;
  // Owns no riskiest file: such a one needs an explicit tier (#1281).
  reg.workers[0].owns = 'src/list/**';
  writeFileSync(s.registry, JSON.stringify(reg));
  const res = run(s, ['--fresh', 'refund']);
  assert.equal(res.code, 0, res.stderr);
  assert.match(res.stdout, /restarted refund fresh/);
  assert.equal(workers(s)[0].model, 'default');
  const again = bgStarts(s).at(-1).argv;
  assert.equal(again[again.indexOf('--model') + 1], 'default');
});

// #1088: a worker on stacked PRs switched its worktree to a second branch; --fresh ended it, then the start again
// refused the worktree as "not on feat/refund", leaving it ended with no session.
test('--fresh restarts a worker whose worktree has another branch checked out, there, and tells it that branch', () => {
  const { s, w } = started();
  gitIn(w.worktree, 'switch', '-q', '--no-track', '-c', 'feat/refund-csv');
  writeFileSync(join(w.worktree, 'csv.md'), 'a csv\n');
  gitIn(w.worktree, 'add', 'csv.md');
  gitIn(w.worktree, 'commit', '-qm', 'feat: csv');
  for (const round of [1, 2]) {
    const res = run(s, ['--fresh', 'refund']);
    assert.equal(res.code, 0, `round ${round}: ${res.stderr}`);
    assert.equal(bgStarts(s).length, 1 + round);
    const [n] = workers(s);
    assert.equal(n.branch, 'feat/refund', 'the worker branch stays its own, so the next --fresh finds it');
    assert.equal(n.worktree, w.worktree);
    assert.equal(gitIn(w.worktree, 'rev-parse', '--abbrev-ref', 'HEAD').stdout.trim(), 'feat/refund-csv', 'the checked-out branch stays');
    assert.ok(existsSync(join(w.worktree, 'csv.md')));
    const brief = readFileSync(n.brief, 'utf8');
    assert.match(brief, /on branch feat\/refund-csv, a branch it switched to after its own branch feat\/refund/);
    // #1122 (PR #1095): the registry keeps the worker's own branch, so the broker asks about a push of this one.
    assert.match(brief, /it stays checked out as it is, and a push of it asks the owner in the pane \(your registered branch is still feat\/refund\) unless a master go names it/);
    assert.match(brief, /Work on branch feat\/refund-csv,/);
    assert.match(brief, /git push --force-with-lease origin feat\/refund-csv`/);
    // Session of the new start, so the next round's handoff is its own.
    writeFileSync(threadFile(s, 'refund'), readFileSync(threadFile(s, 'refund'), 'utf8').replace(/^(- \S+ \S+ )\S+(: handoff:)/m, `$1${n.session}$2`));
  }
});

test('--fresh refuses before ending the worker when its worktree is on no work branch or is no worktree of its repo', () => {
  const refused = (k, why) => {
    const res = run(k.s, ['--fresh', 'refund']);
    assert.equal(res.code, 1);
    assert.match(res.stderr, new RegExp(`refund was not restarted: its worktree \\S+ ${why}, so a start again would not reopen it: run --fresh refund again once it is the worker's worktree on a work branch\\. Nothing was changed`));
    assert.equal(bgStarts(k.s).length, 1);
  };
  const detached = started();
  gitIn(detached.w.worktree, 'switch', '-q', '--detach');
  refused(detached, 'has no branch checked out \\(detached HEAD\\)');
  assert.deepEqual(workers(detached.s), [detached.w]);

  // A branch outside the git skill's <type>/… shape, such as a default branch: its brief would say to force-push it.
  const trunk = started();
  gitIn(trunk.w.worktree, 'switch', '-q', '--no-track', '-c', 'develop');
  refused(trunk, 'has develop checked out, which is no <type>/… work branch');
  assert.deepEqual(workers(trunk.s), [trunk.w]);

  // An entry whose worktree is a plain folder git does not list for its repo, or a link to a listed worktree.
  for (const [make, why] of [[(at) => mkdirSync(at), 'is not listed by git as a worktree of \\S+'], [(at, w) => symlinkSync(w.worktree, at), 'is a symbolic link']]) {
    const k = started();
    const at = join(k.s.repo, '..', 'other-folder');
    make(at, k.w);
    const reg = JSON.parse(readFileSync(k.s.registry, 'utf8'));
    writeFileSync(k.s.registry, JSON.stringify({ ...reg, workers: [{ ...k.w, worktree: at }] }));
    refused(k, why);
    assert.equal(workers(k.s)[0].worktree, at);
  }

  // A start by hand under its name after --end (worktree kept) refuses that detached worktree too, nothing registered.
  assert.equal(run(detached.s, ['--end', 'refund', '--keep-worktree']).code, 0);
  const r = run(detached.s, ['--repo', detached.s.repo, '--name', 'refund', ...NO_THREAD]);
  assert.equal(r.code, 1);
  assert.match(r.stderr, /already exists and is not this repo's worktree on feat\/refund: nothing started \(it has no branch checked out \(detached HEAD\)\)/);
  assert.deepEqual(workers(detached.s), []);
});

test('a start by hand under its name reopens its kept worktree on the branch it switched to', () => {
  const { s, w } = started();
  gitIn(w.worktree, 'switch', '-q', '--no-track', '-c', 'feat/refund-csv');
  assert.equal(run(s, ['--end', 'refund', '--keep-worktree']).code, 0);
  const res = run(s, ['--repo', s.repo, '--name', 'refund', ...NO_THREAD]);
  assert.equal(res.code, 0, res.stderr);
  const [n] = workers(s);
  assert.equal(n.branch, 'feat/refund');
  assert.equal(gitIn(w.worktree, 'rev-parse', '--abbrev-ref', 'HEAD').stdout.trim(), 'feat/refund-csv');
  assert.match(readFileSync(n.brief, 'utf8'), /on branch feat\/refund-csv, a branch it switched to after its own branch feat\/refund/);
});

test('--fresh appends the handoff line once: a destination that already holds it is not doubled', () => {
  const { s } = started({ destination: `refunds also reach the ledger ${TAIL} Also the CSV export` });
  const res = run(s, ['--fresh', 'refund']);
  assert.equal(res.code, 0, res.stderr);
  assert.equal(destinationOf(s), `refunds also reach the ledger ${TAIL} Also the CSV export`);
});

test('--fresh passes a destination that starts with - as a value, never as an option', () => {
  const { s } = started({ destination: '- refunds also reach the ledger' });
  const res = run(s, ['--fresh', 'refund']);
  assert.equal(res.code, 0, res.stderr);
  assert.equal(destinationOf(s), `- refunds also reach the ledger ${TAIL}`);
});

test('--fresh reads the start destination out of a rebriefed brief when the thread has none', () => {
  const { s } = started({ destination: '' });
  assert.equal(run(s, ['--rebrief', 'refund']).code, 0);
  const res = run(s, ['--fresh', 'refund']);
  assert.equal(res.code, 0, res.stderr);
  assert.equal(destinationOf(s), `a customer can request a refund ${TAIL}`);
});

test('--fresh refuses a worker open in a terminal (--end would leave it running); an answer never used blocks nothing', () => {
  const { s, w } = started();
  s.session(process.pid, { sessionId: w.session, kind: 'interactive', name: 'refund', cwd: w.worktree, status: 'idle' });
  const res = run(s, ['--fresh', 'refund']);
  assert.equal(res.code, 1);
  assert.match(res.stderr, /its session \S+ is open as interactive, which --end leaves running/);
  assert.deepEqual(workers(s), [w]);

  // The owner answered two hours ago, after it was asked; the worker never used it: --pending says expired unused.
  const q = '[อนุมัติ] push feat/refund? [push | wait]';
  const asked = new Date(Date.now() - 3 * 3600e3).toISOString();
  const used = started({ waiting: q, front: `waiting_stamps: ${asked}\n` });
  const id = /refund (a-[0-9a-f]{8}) question/.exec(run(used.s, ['--pending']).stdout)[1];
  writeFileSync(join(used.s.data, 'approvals.jsonl'), `${JSON.stringify({ worker: 'refund', id, decision: 'allow', choice: 'push', at: new Date(Date.now() - 2 * 3600e3).toISOString() })}\n`);
  assert.match(run(used.s, ['--pending']).stdout, /expired unused/);
  const ok = run(used.s, ['--fresh', 'refund']);
  assert.equal(ok.code, 0, ok.stderr);
});

test('--fresh refuses, changing nothing, while the worker is mid-command, then goes once its turn has ended', () => {
  const { s, w } = started();
  s.session(process.pid, { sessionId: w.session, kind: 'bg', name: 'refund', cwd: w.worktree, status: 'busy' });
  const res = run(s, ['--fresh', 'refund']);
  assert.equal(res.code, 1);
  assert.match(res.stderr, /refund was not restarted: its session \S+ is busy, mid-command: run --fresh refund again once its turn has ended\. Nothing was changed/);
  assert.deepEqual(workers(s), [w]);
  assert.equal(bgStarts(s).length, 1);
  // Its turn ended: the claude stop the fake runs takes its session file away.
  s.session(process.pid, { sessionId: w.session, jobId: w.session.slice(0, 8), kind: 'bg', name: 'refund', cwd: w.worktree, status: 'idle' });
  assert.equal(run(s, ['--fresh', 'refund']).code, 0);
  assert.equal(bgStarts(s).length, 2);
});

// #1051: Claude Code 2.1.339 writes status shell when a turn ends while a background task of the session still runs,
// and can leave it there after the last one ended. Its job's CFG/jobs/<jobId>/state.json lists each task in `fan`,
// `doneAt` set once it ended (measured on probe sessions). `job` is that file, or undefined for none.
function atShell(job) {
  const { s, w } = started();
  const jobId = w.session.slice(0, 8);
  s.session(process.pid, { sessionId: w.session, jobId, kind: 'bg', name: 'refund', cwd: w.worktree, status: 'shell' });
  if (job) {
    mkdirSync(join(s.cfg, 'jobs', jobId), { recursive: true });
    writeFileSync(join(s.cfg, 'jobs', jobId, 'state.json'), JSON.stringify(job));
  }
  return { s, w, res: run(s, ['--fresh', 'refund']) };
}
const shellTask = (over) => ({ id: 'b00000001', kind: 'shell', label: 'sleep 400', startedAt: Date.now() - 5000, ...over });

test('--fresh refuses a worker at shell whose background task still runs, naming it, or whose job file cannot be read', () => {
  const multiLine = shellTask({ id: 'b00000002', label: 'sleep\n400' });
  for (const [job, named] of [[{ state: 'done', fan: [shellTask({ doneAt: Date.now() - 4000 }), multiLine] }, true], [undefined, false], [{ fan: 'garbled' }, false], [{ state: 'blocked', inFlight: { tasks: 2, queued: 0 } }, false], [{ fan: [shellTask({ doneAt: Date.now() - 4000 })], inFlight: { tasks: 0, queued: 1 } }, false], [{ fan: [null] }, true]]) {
    const { s, w, res } = atShell(job);
    assert.equal(res.code, 1, JSON.stringify(job));
    assert.match(res.stderr, /refund was not restarted: its session \S+ is shell.*, mid-command: run --fresh refund again once its turn has ended\. Nothing was changed/);
    if (named === true && job.fan[0] === null) assert.match(res.stderr, /still running: task \? ""; a wait loop/);
    else if (named) assert.match(res.stderr, /still running: shell b00000002 "sleep 400"; a wait loop may never end: tell refund to stop what it no longer needs with TaskStop\)/);
    else assert.doesNotMatch(res.stderr, /still running/);
    assert.deepEqual(workers(s), [w]);
    assert.equal(bgStarts(s).length, 1);
  }
});

test('--fresh restarts a worker whose session file stays at shell after every task of its job ended', () => {
  for (const job of [{ state: 'done', fan: [shellTask({ doneAt: Date.now() - 4000 })] }, { state: 'done', inFlight: { tasks: 0 } }]) {
    const { s, res } = atShell(job);
    assert.equal(res.code, 0, res.stderr);
    assert.equal(bgStarts(s).length, 2);
  }
});

test('--fresh whose --end fails leaves the worker registered with its reported mark', () => {
  const { s, w } = started();
  assert.equal(run(s, ['--reported', 'refund']).code, 0);
  const marked = workers(s)[0].reported;
  s.session(process.pid, { sessionId: w.session, jobId: w.session.slice(0, 8), kind: 'bg', name: 'refund', cwd: w.worktree, status: 'idle' });
  writeFileSync(join(s.bin, 'mode'), 'stopfails');
  const res = run(s, ['--fresh', 'refund']);
  assert.equal(res.code, 1);
  assert.match(res.stderr, /refund was not restarted: --end refund failed \(.*\); it stays registered/);
  assert.deepEqual(workers(s), [{ ...w, reported: marked }]);
  assert.equal(bgStarts(s).length, 1);
});

test('--fresh refuses while an approval of the worker is open, its inbox holds an unread message, or no handoff is from its session', () => {
  const ask = started({ waiting: '[อนุมัติ] push feat/refund? [push | wait]' });
  const a = run(ask.s, ['--fresh', 'refund']);
  assert.equal(a.code, 1);
  assert.match(a.stderr, /refund was not restarted: it has approvals listed by --pending:\nrefund a-[0-9a-f]{8} question \[อนุมัติ\] push feat\/refund\? \[push \| wait\]\nRun --fresh refund again once none is listed/);
  assert.deepEqual(workers(ask.s), [ask.w]);

  const box = started();
  send(join(box.s.data), 'refund', { from: 'master', text: 'also add the CSV export' });
  const b = run(box.s, ['--fresh', 'refund']);
  assert.equal(b.code, 1);
  assert.match(b.stderr, /its inbox holds 1 unread message: wake it with --nudge refund to read it first\. Nothing was changed/);
  assert.deepEqual(workers(box.s), [box.w]);

  // A handoff an earlier run of the worker wrote (another session) is no handoff of this one.
  const old = started({ by: '0ld0ld00-0000-4000-8000-earlier' });
  const c = run(old.s, ['--fresh', 'refund']);
  assert.equal(c.code, 1);
  assert.match(c.stderr, /its thread thread:refund has no handoff note from session /);
  assert.deepEqual(workers(old.s), [old.w]);
  assert.equal(bgStarts(old.s).length, 1);
});

// #1370: a question taken out of its thread can no longer be answered: a notice, not an open approval.
test('--fresh prints a dropped question as a notice and restarts; one still open beside it refuses', () => {
  const gone = '[อนุมัติ] delete a test branch [yes | no]';
  const drop = (s) => writeFileSync(join(s.data, 'domains', 'shop-demo', 'dropped-asks.jsonl'), `${JSON.stringify({ at: new Date().toISOString(), thread: 'thread:refund', what: gone, asked: new Date().toISOString() })}\n`);
  const notice = /refund a-[0-9a-f]{8} taken out of refund's thread at \d\d:\d\d: dropped before a recorded answer, not approved: \[อนุมัติ\] delete a test branch/;

  const both = started({ waiting: '[อนุมัติ] push feat/refund? [push | wait]' });
  drop(both.s);
  const a = run(both.s, ['--fresh', 'refund']);
  assert.equal(a.code, 1);
  assert.match(a.stderr, /it has approvals listed by --pending:\nrefund a-[0-9a-f]{8} question \[อนุมัติ\] push feat\/refund/);
  assert.deepEqual(workers(both.s), [both.w]);

  const only = started();
  drop(only.s);
  const b = run(only.s, ['--fresh', 'refund']);
  assert.equal(b.code, 0, b.stderr);
  assert.match(b.stdout, notice);
  assert.match(b.stdout, /restarted refund fresh/);
});

// #1130 (was #1033, #996 item 2): a worker wrote its handoff, then one more note of its own, and --fresh refused it three
// times in a day. The session's last handoff now passes, and the start names the notes its session wrote after it, so
// their content reaches the new session (the master's condition, 2026-12-15). A note by another session (the master's)
// after it is no note of the worker's and is not named.
test('#1130 --fresh takes the session\'s last handoff although later notes of its own follow, and the start names them', () => {
  const later = started();
  const file = threadFile(later.s, 'refund');
  writeFileSync(file, `${readFileSync(file, 'utf8')}- 2026-12-05 11:00 ${later.w.session}: H1 ruled out by the CSV probe\n- 2026-12-05 11:05 abab1212-0000-4000-8000-master: passed on the owner's answer\n- 2026-12-05 11:10 ${later.w.session}: context 160k\n`);
  const r = run(later.s, ['--fresh', 'refund']);
  assert.equal(r.code, 0, r.stderr);
  assert.equal(bgStarts(later.s).length, 2);
  assert.equal(destinationOf(later.s), `refunds also reach the ledger ${TAIL} Read the 2 notes your earlier session wrote after that handoff too (2026-12-05 11:00, 2026-12-05 11:10).`);

  const other = started();
  const f2 = threadFile(other.s, 'refund');
  writeFileSync(f2, `${readFileSync(f2, 'utf8')}- 2026-12-05 11:00 abab1212-0000-4000-8000-master: passed on the owner's answer\n`);
  assert.equal(run(other.s, ['--fresh', 'refund']).code, 0);
  assert.equal(bgStarts(other.s).length, 2);
  assert.equal(destinationOf(other.s), `refunds also reach the ledger ${TAIL}`);
});

// #1130: the refusal for a missing handoff prints the exact note command, the worker's session id filled in.
test('#1130 --fresh with no handoff from the session prints the exact handoff command with its session id', () => {
  const { s, w } = started({ by: 'nosession' });
  const r = run(s, ['--fresh', 'refund']);
  assert.equal(r.code, 1);
  assert.ok(r.stderr.includes(`map.mjs thread shop-demo refund --session ${w.session} --note "handoff: …"`), r.stderr);
  assert.equal(bgStarts(s).length, 1);
});

// #1130: the brief gives the handoff command whole, its session filled in by the shell; a bg worker asks for the restart.
test('#1130 a started worker\'s brief gives the exact handoff command with its own session id, and says restart me fresh', () => {
  const { s, w } = started();
  const brief = readFileSync(w.brief, 'utf8');
  assert.ok(brief.includes('map.mjs thread shop-demo refund --session "${CLAUDE_CODE_SESSION_ID}" --next "…" --note "handoff: …"'), brief);
  assert.match(brief, /`--report` `restart me fresh`/);
  assert.equal(run(s, ['--rebrief', 'refund']).code, 0);
  assert.ok(readFileSync(w.brief, 'utf8').includes('map.mjs thread shop-demo refund --session "${CLAUDE_CODE_SESSION_ID}"'));
});

// #1112: a handoff note may start `handoff (context 200k):`; a note of another session or not starting with handoff
// still refuses, and the refusal names the accepted form and the session the note must come from.
test('--fresh accepts "handoff (…):" from its session; refuses another session or a note not starting with handoff, naming the form and the session', () => {
  const ok = started();
  const f = threadFile(ok.s, 'refund');
  writeFileSync(f, readFileSync(f, 'utf8').replace(': handoff: the endpoint', ': handoff (context 200k): the endpoint'));
  const r = run(ok.s, ['--fresh', 'refund']);
  assert.equal(r.code, 0, r.stderr);
  assert.equal(bgStarts(ok.s).length, 2);

  const old = started({ by: '0ld0ld00-0000-4000-8000-earlier' });
  const f2 = threadFile(old.s, 'refund');
  writeFileSync(f2, readFileSync(f2, 'utf8').replace(': handoff: the endpoint', ': handoff (context 200k): the endpoint'));
  const o = run(old.s, ['--fresh', 'refund']);
  assert.equal(o.code, 1);
  assert.match(o.stderr, new RegExp(`no handoff note from session ${old.w.session}`));
  assert.match(o.stderr, /starts with "handoff:" or "handoff <text>:"/);

  const plain = started();
  const f3 = threadFile(plain.s, 'refund');
  writeFileSync(f3, readFileSync(f3, 'utf8').replace(': handoff: the endpoint', ': my handoff: the endpoint'));
  const p = run(plain.s, ['--fresh', 'refund']);
  assert.equal(p.code, 1);
  assert.match(p.stderr, /starts with "handoff:" or "handoff <text>:"/);
  assert.equal(bgStarts(plain.s).length, 1);
});

// #1163: "handoff <text>:" (the text may hold colons after its first one's end) is a handoff too; "handoffs:" and
// "handoffX:" are not, and the refusal names all three forms.
test('--fresh accepts "handoff <text>:" from its session; "handoffs:" and "handoffX:" stay refused', () => {
  const ok = started();
  const f = threadFile(ok.s, 'refund');
  writeFileSync(f, readFileSync(f, 'utf8').replace(': handoff: the endpoint', ': handoff 2026-01-02 03:05Z: nothing running'));
  const r = run(ok.s, ['--fresh', 'refund']);
  assert.equal(r.code, 0, r.stderr);
  assert.equal(bgStarts(ok.s).length, 2);
  // The master's review of #1175: the shapes real handoff notes take, which main accepts.
  for (const good of ['handoff 2: x', 'handoff D2: x', 'handoff addendum: x', 'handoff update: x', 'handoff final (2nd session): x', 'handoff a1b2c3 (context ~160k): x', 'handoff 03:05:']) {
    const p = started();
    const f2 = threadFile(p.s, 'refund');
    writeFileSync(f2, readFileSync(f2, 'utf8').replace(': handoff: the endpoint', `: ${good}`));
    assert.equal(run(p.s, ['--fresh', 'refund']).code, 0, good);
  }

  // #1122: a note that only holds a colon further on ("thread:main") is no handoff: its colon ends no word.
  for (const bad of ['handoffs: x', 'handoffX: x', 'handoff blocked on thread:main', 'handoff see thread:main: x', 'handoff 2026-01-02 03:05Zx']) {
    const p = started();
    const f2 = threadFile(p.s, 'refund');
    writeFileSync(f2, readFileSync(f2, 'utf8').replace(': handoff: the endpoint', `: ${bad}`));
    const o = run(p.s, ['--fresh', 'refund']);
    assert.equal(o.code, 1, bad);
    assert.match(o.stderr, /"handoff:" or "handoff <text>:"/);
    assert.equal(bgStarts(p.s).length, 1, bad);
  }
});

test('--fresh refuses an entry that is no background worker; a start that fails after the end names the full start line', () => {
  const { s, w } = started();
  const reg = JSON.parse(readFileSync(s.registry, 'utf8'));
  writeFileSync(s.registry, JSON.stringify({ ...reg, workers: [{ ...w, kind: 'adopted' }] }));
  // #1136: the refusal says what to do instead.
  assert.match(run(s, ['--fresh', 'refund']).stderr, /refund was not restarted: it is an adopted session, the owner's own, and only a background worker is restarted fresh; tell refund to keep its handoff in its thread and carry on: Claude Code compacts its context itself/);
  writeFileSync(s.registry, JSON.stringify(reg));
  writeFileSync(join(s.bin, 'mode'), 'untrusted');
  const res = run(s, ['--fresh', 'refund']);
  assert.equal(res.code, 1);
  assert.match(res.stderr, /refund was ended, but its start again failed \(.*\)\. Its worktree and branch stay; start it with: node \S+worker\.mjs .*'?--destination=refunds also reach the ledger Resume from the handoff in thread:refund\.'?/);
  assert.deepEqual(workers(s), []);
  assert.ok(existsSync(join(w.worktree, 'refund.md')));
});

test('--fresh takes only a registered worker name', () => {
  const s = setup();
  assert.match(run(s, ['--fresh', 'nobody']).stderr, /no worker named nobody/);
  assert.match(run(s, ['--fresh', 'refund', '--check', 'x']).stderr, /--fresh takes only the worker name and --model/);
});

test('--inbox master names --fresh under a verified report that asks for a fresh restart', () => {
  const { s, w } = started();
  assert.equal(run(s, ['--report', 'refund', 'handoff written; restart me fresh'], { ...AS_WORKER, CLAUDE_CODE_SESSION_ID: w.session }).code, 0);
  assert.equal(run(s, ['--report', 'refund', 'restart me fresh'], { ...AS_WORKER, CLAUDE_CODE_SESSION_ID: 'not-a-known-sid' }).code, 0);
  const res = run(s, ['--inbox', 'master']);
  assert.equal(res.code, 0, res.stderr);
  assert.equal(res.stdout.match(/refund asks to restart fresh: run --fresh refund;/g)?.length, 1, 'once, for the verified report only');
});

// #996 (surviving mutants): a worker started with --role a,b is started again with both roles, not the first alone.
test('--fresh starts the worker again with its helper roles and surfaces: --role keeps every role', () => {
  const s = setup();
  roles(s, 'dev', 'product');
  const res = run(s, ['--repo', s.repo, '--name', 'refund', ...NO_THREAD, '--role', 'dev-web,product']);
  assert.equal(res.code, 0, res.stderr);
  const [w] = workers(s);
  assert.deepEqual([w.role, w.surfaces, w.helpers], ['dev', ['web'], ['product']]);
  mkdirSync(join(s.data, 'domains', 'shop-demo', 'threads'), { recursive: true });
  writeFileSync(threadFile(s, 'refund'), `---\nid: thread:refund\ndomain: shop-demo\nstatus: in-progress\nowner: ${w.session}\nwaiting_on_owner: null\n---\n# refund\n**Destination:** refunds also reach the ledger\n**Check:** ⏳\n\n## Notes\n- 2026-12-05 10:00 ${w.session}: handoff: the endpoint is done\n`);
  const again = run(s, ['--fresh', 'refund']);
  assert.equal(again.code, 0, again.stderr);
  const [n] = workers(s);
  assert.deepEqual([n.role, n.surfaces, n.helpers], ['dev', ['web'], ['product']], 'the surface comes back through its old name');
});

test('--fresh fails closed when claude agents --json cannot be read: no worker is ended', () => {
  const { s, w } = started();
  writeFileSync(join(s.bin, 'agents.json'), 'not json');
  const res = run(s, ['--fresh', 'refund']);
  assert.equal(res.code, 1);
  assert.match(res.stderr, /refund was not restarted: claude agents --json could not be read/);
  assert.deepEqual(workers(s), [w]);
  assert.equal(bgStarts(s).length, 1);
});

test('--inbox master names --fresh for no report that is unverified', () => {
  const { s } = started();
  assert.equal(run(s, ['--report', 'refund', 'restart me fresh'], { ...AS_WORKER, CLAUDE_CODE_SESSION_ID: 'not-a-known-sid' }).code, 0);
  const res = run(s, ['--inbox', 'master']);
  assert.equal(res.code, 0, res.stderr);
  assert.match(res.stdout, /unverified: written by session not-a-known-sid/);
  assert.doesNotMatch(res.stdout, /asks to restart fresh/);
});

// The master, 2026-12-15: a report that only mentions the words (an Understanding quoting the brief) named --fresh. Only
// the request form counts: the report is `restart me fresh`, or ends with it after a `:`, `;`, `.` or `,`.
test('#1130 asksFresh: the request form names --fresh, a mention of the words does not', () => {
  for (const t of ['restart me fresh', 'Restart me fresh.', 'handoff written; restart me fresh', 'context 152000: Restart me fresh', 'handoff in thread:refund, restart me fresh!']) assert.equal(asksFresh(t), true, t);
  for (const t of ['Understanding: the brief says to report restart me fresh once context passes 150k; tests first', 'do not restart me fresh yet', 'restart me fresh later, PR first', '', undefined]) assert.equal(asksFresh(t), false, String(t));
});

test('#1130 --inbox master names --fresh for no report that only mentions restart me fresh', () => {
  const { s, w } = started();
  assert.equal(run(s, ['--report', 'refund', 'Understanding: once context passes 150k I report restart me fresh; tests first'], { ...AS_WORKER, CLAUDE_CODE_SESSION_ID: w.session }).code, 0);
  const res = run(s, ['--inbox', 'master']);
  assert.equal(res.code, 0, res.stderr);
  assert.doesNotMatch(res.stdout, /asks to restart fresh/);
});

// #1136: an adopted worker is the owner's own open session, which --fresh never restarts: no hint names --fresh for it.
test('#1136 --inbox master and the inbox watch name no --fresh for an adopted worker, and say what to do instead', async () => {
  const { s, w } = started();
  const reg = JSON.parse(readFileSync(s.registry, 'utf8'));
  writeFileSync(s.registry, JSON.stringify({ ...reg, workers: [{ ...w, kind: 'adopted' }] }));
  assert.equal(run(s, ['--report', 'refund', 'handoff written; restart me fresh'], { ...AS_WORKER, CLAUDE_CODE_SESSION_ID: w.session }).code, 0);
  const watched = new Map(await inboxWatch({ D: s.data, claude: null, run: async () => ({ exitCode: 1, stdout: '', stderr: '' }), now: () => Date.now() + 3600_000 })());
  const line = [...watched.values()].find((l) => l.startsWith('report '));
  assert.ok(line, JSON.stringify([...watched]));
  assert.doesNotMatch(line, /run worker\.mjs --fresh/);
  assert.match(line, /refund is an adopted session, which --fresh never restarts: tell it to carry on/);
  const res = run(s, ['--inbox', 'master']);
  assert.equal(res.code, 0, res.stderr);
  assert.doesNotMatch(res.stdout, /run --fresh refund/);
  assert.match(res.stdout, /refund is an adopted session, which --fresh never restarts: tell it to carry on; Claude Code compacts its context itself/);
});

// #1185: a worker that went back twice restarts on a bigger tier: --fresh <name> --model <tier> records it and the new
// session starts on it; without --model the recorded tier stays; a bad tier is refused like at a start.
test('--fresh <name> --model fable records the new tier in the entry and starts the fresh session on it', () => {
  const { s } = started();
  assert.equal(workers(s)[0].model, 'opus');
  const res = run(s, ['--fresh', 'refund', '--model', 'fable']);
  assert.equal(res.code, 0, res.stderr);
  assert.equal(workers(s)[0].model, 'fable');
  const again = bgStarts(s).at(-1).argv;
  assert.equal(again[again.indexOf('--model') + 1], 'fable');
});

test('--fresh without --model keeps the recorded tier', () => {
  const { s } = started();
  assert.equal(run(s, ['--fresh', 'refund']).code, 0);
  const again = bgStarts(s).at(-1).argv;
  assert.equal(again[again.indexOf('--model') + 1], 'opus');
  assert.equal(workers(s)[0].model, 'opus');
});

// #1281: what the entry holds, over made-up files: a plain task, or one that owns a guard.
const reEntry = (s, more) => {
  const reg = JSON.parse(readFileSync(s.registry, 'utf8'));
  writeFileSync(s.registry, JSON.stringify({ ...reg, workers: [{ ...reg.workers[0], ...more }] }));
};

test('--fresh checks the model it will run on every time: given, kept or unknown', () => {
  for (const [model, args, use] of [['haiku', ['--model', 'sonnet'], 'opus'], ['sonnet', [], 'opus'], [undefined, [], 'opus']]) {
    const { s } = started();
    reEntry(s, { model, owns: 'scripts/kill-guard.mjs' });
    const before = workers(s);
    const res = run(s, ['--fresh', 'refund', ...args]);
    assert.notEqual(res.code, 0, String(model));
    assert.match(res.stderr, new RegExp(`refund was not restarted: .*use --model ${use}.*Nothing was changed`), String(model));
    assert.equal(bgStarts(s).length, 1);
    assert.deepEqual(workers(s), before);
  }
});

test('--fresh raises without --why and records it; a kept tier that is not the proposed one carries a reason into the start again', () => {
  const up = started();
  reEntry(up.s, { model: 'haiku', owns: 'src/list/**' });
  assert.equal(run(up.s, ['--fresh', 'refund', '--model', 'sonnet']).code, 0);
  assert.equal(workers(up.s)[0].why, 'raised at --fresh');
  const kept = started();
  reEntry(kept.s, { model: 'sonnet', owns: 'src/list/**' });
  writeFileSync(join(kept.s.bin, 'mode'), 'untrusted');
  const res = run(kept.s, ['--fresh', 'refund']);
  const line = /start it with: (node .*)$/m.exec(res.stderr)?.[1];
  assert.match(line ?? '', /--why=kept at --fresh/);
  assert.match(line, /--model=sonnet/);
  writeFileSync(join(kept.s.bin, 'mode'), '');
  const again = spawnSync('sh', ['-c', line.replace(/^node \S+/, `node ${quote(WORKER)}`)], { env: kept.s.env, cwd: kept.s.cwd, encoding: 'utf8' });
  assert.equal(again.status, 0, again.stderr);
  assert.equal(workers(kept.s)[0].why, 'kept at --fresh');
});

// #1281: a riskiest row (this entry owns refunds files) is never restarted on a lower tier.
test('--fresh --model below a risky proposal is refused before anything is ended', () => {
  const { s, w } = started();
  const lower = run(s, ['--fresh', 'refund', '--model', 'sonnet', '--why', 'small']);
  assert.notEqual(lower.code, 0);
  assert.match(lower.stderr, /refund was not restarted: .*never lowered.*Nothing was changed/);
  assert.equal(bgStarts(s).length, 1);
  assert.deepEqual(workers(s), [w]);
});

test('--fresh --model with a bad tier is refused before anything is ended, and no other flag joins --fresh', () => {
  const { s, w } = started();
  const bad = run(s, ['--fresh', 'refund', '--model', 'turbo']);
  assert.notEqual(bad.code, 0);
  assert.match(bad.stderr, /--model takes /);
  assert.equal(bgStarts(s).length, 1);
  assert.deepEqual(workers(s), [w]);
  const other = run(s, ['--fresh', 'refund', '--check', 'x']);
  assert.notEqual(other.code, 0);
  assert.match(other.stderr, /--fresh takes only/);
  assert.deepEqual(workers(s), [w]);
});
