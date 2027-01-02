// worker.mjs tests, part of the split of tests/worker.test.mjs (#873); the shared fakes and helpers are in tests/lib/worker-fixture.mjs.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { alive } from '../scripts/lib/sessions.mjs';
import { WORKER, setup, BASE, run, start, workers, cutOffStart, gone, terminalWorker, adopt, ownSession, listAgents, resumes, stops, endedPid, map, threadFile, NO_THREAD, realSession, PUSH_Q, approvals, inboxRows } from './lib/worker-fixture.mjs';

test('--rebrief rewrites a running worker’s brief from the current template and keeps its destination', () => {
  const s = setup();
  assert.equal(start(s, 'refund').code, 0);
  const file = workers(s)[0].brief;
  const old = readFileSync(file, 'utf8');
  writeFileSync(file, old.replace(/\*\*Your destination moves with the talk\.\*\*[^\n]*\n/, ''));
  const res = run(s, ['--rebrief', 'all']);
  assert.equal(res.code, 0, res.stderr);
  assert.match(res.stdout, /refund: brief rewritten; no live session/);
  const now = readFileSync(file, 'utf8');
  assert.match(now, /Your destination moves with the talk/);
  assert.match(now, /at your start: /);
  assert.equal(/Work on branch (\S+)/.exec(now)[1], /Work on branch (\S+)/.exec(old)[1]);
  s.session(process.pid, { sessionId: workers(s)[0].session, cwd: s.repo, name: 'demo-api-6f', status: 'idle' });
  assert.match(run(s, ['--rebrief', 'refund']).stdout, /SendMessage to "demo-api-6f"/);
  assert.notEqual(run(s, ['--rebrief', 'nobody']).code, 0);
});

test('#1201: --rebrief keeps a branch with a dot in its name', () => {
  const s = setup();
  assert.equal(start(s, 'refund').code, 0);
  const file = workers(s)[0].brief;
  const plain = readFileSync(file, 'utf8');
  for (const [said, branch] of [['fix/v0.5.3-notes,', 'fix/v0.5.3-notes'], ['fix/notes.', 'fix/notes'], ['fix/a,b.c', 'fix/a,b.c']]) {
    writeFileSync(file, plain.replace(/Work on branch \S+/, `Work on branch ${said}`));
    assert.equal(run(s, ['--rebrief', 'refund']).code, 0);
    const now = readFileSync(file, 'utf8');
    assert.ok(now.includes(`Work on branch ${branch}, created`), /Work on branch \S+/.exec(now)[0]);
    assert.ok(now.includes(`branch (${branch}), show the cause`));
  }
});

test('--who prints a worker’s current session name by its id, after a resume renamed it', () => {
  const s = setup();
  assert.equal(start(s, 'refund').code, 0);
  listAgents(s, []);
  assert.match(run(s, ['--who', 'refund']).stderr, /session ab12cd34-0000-4000-8000-refund is not running/);
  const own = { id: 'ab12cd34', pid: process.pid, sessionId: 'ab12cd34-0000-4000-8000-refund', cwd: s.repo, kind: 'interactive', name: 'demo-api-6f', status: 'idle' };
  listAgents(s, [own]);
  assert.equal(run(s, ['--who', 'refund']).stdout, 'demo-api-6f\n');
  assert.match(run(s, ['--who', 'nobody']).stderr, /no worker named nobody/);
  assert.doesNotMatch(run(s, ['--who', 'refund']).stderr, /also named/);
  listAgents(s, [own, { id: 'old', pid: process.ppid, sessionId: 'old-refund', cwd: s.repo, kind: 'interactive', name: 'demo-api-6f', status: 'idle' }]);
  const twin = run(s, ['--who', 'refund']);
  assert.equal(twin.stdout, 'ab12cd34-0000-4000-8000-refund\n', 'by id: the name is shared (master review 3)');
  assert.match(twin.stderr, /also named demo-api-6f: session old-refund/);
  // One still listed with its process ended runs nothing: no twin.
  listAgents(s, [own, { id: 'old', sessionId: 'old-refund', cwd: s.repo, kind: 'background', name: 'demo-api-6f', state: 'blocked' }]);
  assert.doesNotMatch(run(s, ['--who', 'refund']).stderr, /also named/);
  writeFileSync(join(s.bin, 'agents.json'), 'not json');
  assert.match(run(s, ['--who', 'refund']).stderr, /claude agents --json failed/);
});

// A worker resumed under a new id while workers.json keeps the old one: found as --wake finds it (scripts/lib/live.mjs
// liveAgents), so --who and --wake agree (card 2026-11-11, #203). Before, --who matched the registry id only.
test('--who finds a moved worker that runs under its live id, and reads a stopped one as not running, as --wake does', () => {
  const s = setup();
  assert.equal(start(s, 'refund').code, 0);
  const [w] = workers(s);
  const MOVED = 'ffff0000-0000-4000-8000-moved';
  const moved = { id: 'ffff0000', pid: process.pid, sessionId: MOVED, kind: 'background', name: 'refund-2', cwd: w.worktree, status: 'busy', state: 'working', startedAt: Date.now() };
  listAgents(s, [moved]);
  const res = run(s, ['--who', 'refund']);
  assert.equal(res.code, 0, res.stderr);
  assert.equal(res.stdout, 'refund-2\n');
  assert.equal(run(s, ['--wake', 'refund', 'hello']).code, 3);
  // Its process ended (listed blocked, no pid): not live for --who, and --wake wakes it.
  listAgents(s, [{ ...moved, pid: undefined, status: undefined, state: 'blocked' }]);
  const off = run(s, ['--who', 'refund']);
  assert.equal(off.code, 1);
  assert.match(off.stderr, new RegExp(`worker refund has no live session \\(session ${MOVED} has ended: wake it with --wake refund -- "<message>"\\)`));
  assert.equal(run(s, ['--wake', 'refund', 'hello']).code, 0);
  assert.deepEqual(resumes(s).map((a) => a[1]), [MOVED]);
});

// #500: a worker that reported done, its PR open, then stopped (no longer listed: SendMessage says "No agent named
// … is reachable"). --who named no --wake, so the master ended it and started a second worker only for the go line.
// --who points to --wake, and --wake resumes the same session with the go line: no --end, no new worker.
test('a worker that reported done and stopped: --who names --wake, and --wake gives it the go line in its own session (#500)', () => {
  const s = setup();
  assert.equal(start(s, 'refund').code, 0);
  const [w] = workers(s);
  assert.equal(run(s, ['--reported', 'refund']).code, 0);
  listAgents(s, []);
  const who = run(s, ['--who', 'refund']);
  assert.equal(who.code, 1);
  assert.match(who.stderr, new RegExp(`worker refund has no live session \\(session ${w.session} is not running: wake it with --wake refund -- "<message>"\\)`));
  // #969: a go line goes out only on a go recorded for the worker (here as --go writes it).
  writeFileSync(join(s.data, 'approvals.jsonl'), `${JSON.stringify({ at: new Date().toISOString(), worker: 'refund', id: 'go-1', kind: 'go', head: 'a'.repeat(40), deploys: 'no', by: 'master' })}\n`, { flag: 'a' });
  const go = run(s, ['--wake', 'refund', '--', 'go: merge PR #7 by the squash-and-fast-forward rule']);
  assert.equal(go.code, 0, go.stderr);
  assert.deepEqual(resumes(s).map((a) => a[1]), [w.session], 'its own session, no second worker');
  assert.match(inboxRows(s, 'refund').at(-1).text, /go: merge PR #7/);
  assert.deepEqual(stops(s), []);
  assert.deepEqual(workers(s).map((x) => x.name), ['refund'], 'still registered: no --end');
  // A moved worker stopped since: --who names the id --wake will wake, the last live one the pane wrote.
  const MOVED = 'ffff0000-0000-4000-8000-moved';
  writeFileSync(join(s.data, 'last-live.json'), JSON.stringify([['refund', [w.session, MOVED]]]));
  assert.match(run(s, ['--who', 'refund']).stderr, new RegExp(`session ${MOVED} is not running: wake it with --wake refund`));
});

test('the brief names the fixed master name, not the master session’s current name', () => {
  const s = setup();
  s.session(process.ppid, { sessionId: 'mmmm1111-master', cwd: s.cwd, name: 'master-session-a6', status: 'busy' });
  writeFileSync(join(s.data, 'master-session.json'), JSON.stringify({ sessionId: 'mmmm1111-master' }));
  assert.equal(start(s, 'refund', ['--master', 'mmmm1111-master']).code, 0);
  const brief = readFileSync(join(s.data, 'briefs', 'refund.md'), 'utf8');
  assert.match(brief, /Your master is the session "onscope-master"/);
  assert.doesNotMatch(brief, /master-session-a6/);
});

test('a start killed outright while it waits can still be bound to its session in the worktree', async () => {
  const s = setup();
  // Killed while claude --bg is still starting (bin/held), which outlived the start and wrote into this test's temp dir
  // as it was removed (ENOTEMPTY, 2026-11-08): the start and what it spawned are killed as one process group.
  writeFileSync(join(s.bin, 'mode'), 'silent hold');
  const { spawn } = await import('node:child_process');
  const child = spawn(process.execPath, [WORKER, '--repo', s.repo, '--name', 'refund', ...BASE], { env: { ...s.env, ONSCOPE_LOOKUP_TRIES: '200' }, cwd: s.cwd, detached: true });
  const exited = new Promise((r) => child.on('exit', r));
  while (!existsSync(join(s.bin, 'held')) && child.exitCode === null && child.signalCode === null) await new Promise((r) => setTimeout(r, 50));
  assert.ok(existsSync(join(s.bin, 'held')), 'claude --bg is still starting when the start is killed');
  process.kill(-child.pid, 'SIGKILL');
  await exited;
  assert.equal(workers(s)[0].session, null);
  const wt = join(s.repo, '.claude', 'worktrees', 'refund');
  mkdirSync(wt, { recursive: true });
  s.session(process.pid, { sessionId: 'late-refund', cwd: wt, name: 'refund', status: 'busy' });
  const res = run(s, ['--bind', 'refund']);
  assert.equal(res.code, 0, res.stderr);
  assert.equal(workers(s)[0].session, 'late-refund');
});

// The start alone SIGKILLed (not its process group) while claude --bg is still starting: claude goes on as an orphan.
// Ending the worker stops it, whether it is still starting (it would start a job after the entry went) or has started.
test('a start killed alone while claude --bg starts leaves no unregistered background job once the worker is ended', async () => {
  for (const started of [false, true]) {
    const s = setup();
    const orphan = await cutOffStart(s);
    // A start again under the name says the way out.
    assert.match(start(s, 'refund').stderr, /already registered, its start cut off before it bound a session: --bind refund to its session, or --end refund, which stops what that start left running/);
    // started: it went on and started its job before the worker was ended.
    if (started) {
      writeFileSync(join(s.bin, 'release'), '');
      assert.ok(await gone(orphan));
    } else assert.ok(alive(orphan), 'claude --bg is still starting when --end runs: it never goes on by itself (#380)');
    const res = run(s, ['--end', 'refund']);
    assert.equal(res.code, 0, res.stderr);
    assert.match(res.stdout, started ? /stopped what refund's cut-off start left running \(job ab12cd34; its worktree stays\) and removed refund/ : /stopped what refund's cut-off start left running \(claude --bg pid \d+; its worktree stays\) and removed refund/);
    writeFileSync(join(s.bin, 'release'), '');
    assert.ok(await gone(orphan), 'claude --bg ended');
    const dir = join(s.cfg, 'sessions');
    const left = (existsSync(dir) ? readdirSync(dir) : []).map((f) => JSON.parse(readFileSync(join(dir, f), 'utf8'))).filter((x) => x.kind === 'bg' && x.name === 'refund');
    assert.deepEqual(left, [], `${started ? 'started' : 'still starting'}: no background job of refund runs unregistered`);
    assert.deepEqual(workers(s), []);
  }
});

// #478: under load the SIGTERM round's ps failed (cut off by its timeout), so the SIGKILL round ended the claude --bg and
// --end reported nothing stopped. ONSCOPE_PS is a ps that fails on its first run and is /bin/ps after.
test('--end reports a cut-off start\'s claude --bg as stopped when the first ps fails and the SIGKILL round ends it', async () => {
  const s = setup();
  const ps = join(s.bin, 'ps-once');
  writeFileSync(ps, '#!/bin/sh\nif [ ! -e "$0.failed" ]; then : > "$0.failed"; exit 1; fi\nexec /bin/ps "$@"\n');
  chmodSync(ps, 0o755);
  const orphan = await cutOffStart(s);
  const res = run(s, ['--end', 'refund'], { ONSCOPE_PS: ps });
  assert.equal(res.code, 0, res.stderr);
  assert.ok(existsSync(`${ps}.failed`), 'the first ps failed');
  assert.match(res.stdout, new RegExp(`^stopped what refund's cut-off start left running \\(claude --bg pid ${orphan}; its worktree stays\\) and removed refund`));
  assert.ok(await gone(orphan), 'claude --bg ended');
  assert.deepEqual(workers(s), []);
});

// The lookup cannot be read (a later Claude Code prints other output): the entry stays, and the refusal names the way
// out. A ps that cannot list processes is refused with the same way out.
test('--end of an unbound background worker whose lookup cannot be read keeps it and names the way out; --stopped takes it as read', () => {
  const s = setup();
  writeFileSync(s.registry, JSON.stringify({ version: 1, workers: [{ name: 'refund', kind: 'bg', session: null, master: 'master-sid', repo: 'demo-api', repoPath: s.repo, owns: 'api/refunds/**', thread: 'thread:shop-demo/refund-flow', brief: join(s.data, 'briefs', 'refund.md'), started: '2026-11-08T10:00:00+07:00' }] }));
  writeFileSync(join(s.bin, 'agents.json'), 'Error: not json');
  const res = run(s, ['--end', 'refund']);
  assert.equal(res.code, 1);
  assert.match(res.stderr, /claude agents --json could not be read .*so a job it started could not be looked for: stop any job named refund in claude agents by hand, then run --end refund --stopped, which skips what cannot be read; refund stays in the registry\n$/);
  assert.equal(workers(s).length, 1);
  // --stopped: what can still be read is still stopped (a live session of it), the unreadable listing counts as nothing left.
  realSession(s, process.ppid, { sessionId: 'ab12cd34-0000-4000-8000-refund', cwd: s.repo, kind: 'bg', name: 'refund' });
  const skip = run(s, ['--end', 'refund', '--stopped']);
  assert.equal(skip.code, 0, skip.stderr);
  assert.equal(skip.stdout, "stopped what refund's cut-off start left running (job ab12cd34; its worktree stays) and took what claude agents --json could not show as stopped by hand (--stopped) and removed refund from the worker registry\n");
  assert.match(run(s, ['--stopped']).stderr, /--stopped goes with --end <name>/);
  assert.deepEqual(s.claudeCalls().map((c) => c.argv).filter((a) => a[0] === 'stop'), [['stop', 'ab12cd34']]);
  assert.deepEqual(workers(s), []);
});

test('a start stopped while it waits for the session leaves no entry behind', async () => {
  const s = setup();
  writeFileSync(join(s.bin, 'mode'), 'silent');
  const { spawn } = await import('node:child_process');
  const child = spawn(process.execPath, [WORKER, '--repo', s.repo, '--name', 'refund', ...BASE], { env: { ...s.env, ONSCOPE_LOOKUP_TRIES: '200' }, cwd: s.cwd });
  for (let i = 0; i < 100 && !workers(s).length; i++) await new Promise((r) => setTimeout(r, 50));
  assert.equal(workers(s).length, 1, 'reserved');
  child.kill('SIGTERM');
  await new Promise((r) => child.on('exit', r));
  assert.deepEqual(workers(s), []);
});

// 2026-11-05: two workers started on one thread; the first owned it, so the second's questions never reached the pane.
test('a start on a thread a live worker holds is refused; an old terminal worker whose session has ended holds nothing', () => {
  const s = setup();
  assert.equal(start(s, 'refund').code, 0);
  terminalWorker(s);
  s.session(process.pid, { sessionId: workers(s)[0].session, cwd: s.repo, name: 'refund', status: 'idle' });
  const twin = start(s, 'refund-two');
  assert.equal(twin.code, 1);
  assert.match(twin.stderr, /thread:shop-demo\/refund-flow is held by worker refund \(session ab12cd34-0000-4000-8000-refund, running\);.*Start refund-two on its own thread: --thread refund-two --parent thread:shop-demo\/refund-flow, or move refund with --rethread refund --thread <thread>/);
  assert.deepEqual(workers(s).map((w) => w.name), ['refund'], 'nothing registered');
  // A bare name and its thread: id are one thread.
  assert.equal(run(s, ['--repo', s.repo, '--name', 'refund-three', ...BASE.map((a) => a.replace('shop-demo/refund-flow', 'thread:shop-demo/refund-flow'))]).code, 1);
  assert.equal(start(s, 'other', ['--thread', 'shop-demo/other']).code, 0, 'another thread is free');
  // A start records its own pid (`starter`); session null holds the thread while that start runs.
  const reg = JSON.parse(readFileSync(s.registry, 'utf8'));
  assert.equal(typeof reg.workers[0].starter, 'number', 'the start recorded its pid');
  const set = (fields) => (Object.assign(reg.workers[0], fields), writeFileSync(s.registry, JSON.stringify(reg)));
  set({ session: null, starter: process.pid });
  assert.match(start(s, 'refund-two').stderr, /its session not bound yet, its start or its job still running: --bind or --end it/);
  // 2026-11-06 (master review of #62): session null blocked its thread until --bind or --end. Its start has ended and
  // no job of it runs (the live session named refund is no background one): the thread is free.
  set({ starter: endedPid() });
  const wt = join(s.repo, '.claude', 'worktrees', 'refund');
  mkdirSync(wt, { recursive: true });
  // A session the owner opened by hand in its worktree is not the worker: it holds nothing for it.
  set({ session: 'gone-session' });
  s.session(process.ppid, { sessionId: 'hand-opened', cwd: wt, status: 'idle' });
  assert.equal(start(s, 'refund-two').code, 0, 'its own session is gone: the thread is free');
});

test('a start cut off before it bound a session frees its thread once the start is over, but not while its job runs', async () => {
  const s = setup();
  assert.equal(start(s, 'refund').code, 0);
  // As a start killed outright after claude --bg started the job leaves it: session null, the start's pid ended.
  const reg = JSON.parse(readFileSync(s.registry, 'utf8'));
  Object.assign(reg.workers[0], { session: null, starter: endedPid() });
  writeFileSync(s.registry, JSON.stringify(reg));
  // The fake claude --bg left its session file (bg, named refund) under the start's pid, now gone; give it a live one:
  // the job runs.
  const [file] = readdirSync(join(s.cfg, 'sessions'));
  const job = JSON.parse(readFileSync(join(s.cfg, 'sessions', file), 'utf8'));
  assert.equal(job.kind, 'bg');
  rmSync(join(s.cfg, 'sessions', file));
  s.session(process.pid, { ...job, pid: process.pid });
  assert.match(start(s, 'refund-two').stderr, /held by worker refund \(its session not bound yet/, 'its job runs: never two live workers on one thread');
  assert.deepEqual(workers(s).map((w) => w.name), ['refund']);
  rmSync(join(s.cfg, 'sessions', `${process.pid}.json`));
  // A job no session file shows still holds it: one stopped between answers (claude agents lists it, not done) ...
  const agents = join(s.bin, 'agents.json');
  writeFileSync(agents, JSON.stringify([{ id: 'ab12cd34', kind: 'background', name: 'refund', state: 'blocked', startedAt: Date.now() }]));
  assert.match(start(s, 'refund-two').stderr, /held by worker refund \(its session not bound yet/, 'a job stopped between answers');
  writeFileSync(agents, JSON.stringify([{ id: 'ab12cd34', kind: 'background', name: 'refund', state: 'done', startedAt: Date.now() }]));
  // ... and its claude --bg still starting (ps finds it by its last argument, the prompt naming its brief).
  const { spawn } = await import('node:child_process');
  const prompt = `Read your onscope worker brief at ${reg.workers[0].brief} and start.`;
  const starting = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 30000)', '--', '--bg', prompt], { stdio: 'ignore' });
  try {
    for (let i = 0; i < 50 && !spawnSync('/bin/ps', ['-p', String(starting.pid), '-o', 'command=']).stdout?.toString().includes(prompt); i++) await new Promise((r) => setTimeout(r, 20));
    assert.match(start(s, 'refund-two').stderr, /held by worker refund \(its session not bound yet/, 'its claude --bg still starting');
  } finally {
    starting.kill();
  }
  await new Promise((r) => starting.on('exit', r));
  assert.equal(start(s, 'refund-two').code, 0, 'start over and job gone: the thread is free');
});

test('--rethread moves a worker to its own thread in the registry and its brief, and prints the line to send it', () => {
  const s = setup();
  assert.equal(start(s, 'refund').code, 0);
  assert.equal(start(s, 'other', ['--thread', 'shop-demo/other']).code, 0);
  const [, other] = workers(s);
  for (const w of workers(s)) s.session(w.name === 'refund' ? process.pid : process.ppid, { sessionId: w.session, cwd: s.repo, name: w.name, status: 'idle' });
  assert.match(run(s, ['--rethread', 'other']).stderr, /--rethread needs --thread/);
  assert.match(run(s, ['--rethread', 'nobody', '--thread', 'x']).stderr, /no worker named nobody/);
  assert.match(run(s, ['--rethread', 'other', '--thread', 'shop-demo/other']).stderr, /is on thread:shop-demo\/other already/);
  assert.match(run(s, ['--rethread', 'other', '--thread', 'shop-demo/refund-flow']).stderr, /held by worker refund/, 'never onto a held thread');
  // A $ pattern in the id is written as it is, never read as a replacement pattern.
  assert.equal(run(s, ['--rethread', 'other', '--thread', 'shop-demo/a$&b']).code, 0);
  assert.match(readFileSync(other.brief, 'utf8'), /^\*\*Thread:\*\* thread:shop-demo\/a\$&b\. Read it first/m);
  const res = run(s, ['--rethread', 'other', '--thread', 'shop-demo/other-own']);
  assert.equal(res.code, 0, res.stderr);
  assert.equal(workers(s)[1].thread, 'thread:shop-demo/other-own');
  assert.match(readFileSync(other.brief, 'utf8'), /^\*\*Thread:\*\* thread:shop-demo\/other-own\. Read it first/m);
  // Only the id changes: more said on that line stays.
  writeFileSync(other.brief, readFileSync(other.brief, 'utf8').replace('other-own. ', 'other-own (part of thread:shop-demo/plan, read that too). '));
  assert.equal(run(s, ['--rethread', 'other', '--thread', 'shop-demo/fourth']).code, 0);
  assert.match(readFileSync(other.brief, 'utf8'), /^\*\*Thread:\*\* thread:shop-demo\/fourth \(part of thread:shop-demo\/plan, read that too\)\. Read it first/m);
  assert.match(res.stdout, /^other moved to thread:shop-demo\/other-own; its brief says so\. Send with SendMessage to "other": Your onscope thread is now thread:shop-demo\/other-own, not thread:shop-demo\/a\$&b: only the questions of a thread.s owner reach the user. Read .*other\.md again\./);
  // It runs from a normal session too, like --scope.
  const plain = run(s, ['--rethread', 'other', '--thread', 'shop-demo/third'], { ONSCOPE_MASTER: '' });
  assert.equal(plain.code, 0, plain.stderr);
});

// #689: an ended worker's thread stayed open, so the pane showed a closed session's card a day after its PR merged.
test('--end marks a reported, ended worker\'s thread done, and leaves a thread another session owns (#689)', () => {
  const REVIEW = '[รีวิว] name the field pushAsks? [yes | no]';
  const GATE = '[อนุมัติ] merge PR #7? [merge | wait]';
  const MID_REVIEW = 'which region? see the [รีวิว] notes [eu | us]';
  const local = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}T${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
  // later: a thread write after the report (follow-up work). Without it the report follows the thread's last write
  // inside the same minute, as #689's own worker did (it wrote "Done; PR merged", then the master marked it reported).
  // owner: 'master' (another session took the thread) or 'none' (no owner).
  const ended = ({ waiting, reported = false, owner = '', later = false, status = 'waiting', twin = false, open = false, agents = '', readOnly = false }) => {
    const s = setup();
    map(s, ['init', 'shop-demo']);
    assert.equal(start(s, 'refund', ['--thread', 'refund']).code, 0);
    const [w] = workers(s);
    map(s, ['thread', 'shop-demo', 'refund', '--session', w.session, '--status', status, ...waiting.flatMap((q) => ['--waiting', q])]);
    if (owner) writeFileSync(threadFile(s, 'refund'), readFileSync(threadFile(s, 'refund'), 'utf8').replace(/^owner: .*$/m, owner === 'none' ? 'owner:' : 'owner: master-sid'));
    const wrote = statSync(threadFile(s, 'refund')).mtimeMs;
    if (reported) assert.equal(run(s, ['--reported', 'refund']).code, 0);
    const at = Date.parse(workers(s)[0].reported) || Date.now();
    if (later) map(s, ['thread', 'shop-demo', 'refund', '--session', 'other-sid', '--note', 'follow-up work']);
    else {
      // The write and the report in one minute: `updated` alone could not order them. Reported: the report at the
      // write's very time (a whole second, which utimes keeps exactly), the boundary that still counts.
      writeFileSync(threadFile(s, 'refund'), readFileSync(threadFile(s, 'refund'), 'utf8').replace(/^updated: .*$/m, `updated: ${local(at)}`));
      const T = reported ? Math.floor(at / 1000) * 1000 : Math.min(wrote, at);
      utimesSync(threadFile(s, 'refund'), T / 1000, T / 1000);
      if (reported) { const reg = JSON.parse(readFileSync(join(s.data, 'workers.json'), 'utf8')); writeFileSync(join(s.data, 'workers.json'), JSON.stringify({ ...reg, workers: reg.workers.map((x) => ({ ...x, reported: new Date(T).toISOString() })) })); }
    }
    // Another registered worker on the same thread.
    if (twin) { const reg = JSON.parse(readFileSync(join(s.data, 'workers.json'), 'utf8')); writeFileSync(join(s.data, 'workers.json'), JSON.stringify({ ...reg, workers: [...reg.workers, { ...reg.workers[0], name: 'refund-two', session: 'cdcd3434-0000-4000-8000-two' }] })); }
    // Its session open as the owner's own terminal: --end leaves it running.
    if (open) s.session(process.pid, { sessionId: w.session, cwd: w.worktree, kind: 'interactive', name: 'refund', status: 'idle' });
    if (agents) writeFileSync(join(s.bin, 'agents.json'), agents);
    const before = readFileSync(threadFile(s, 'refund'), 'utf8');
    if (readOnly) chmodSync(dirname(threadFile(s, 'refund')), 0o555);
    const res = run(s, ['--end', 'refund']);
    if (readOnly) chmodSync(dirname(threadFile(s, 'refund')), 0o755);
    assert.equal(res.code, 0, res.stderr);
    const t = readFileSync(threadFile(s, 'refund'), 'utf8');
    return { res, t, before, front: (k) => new RegExp(`^${k}: (.*)$`, 'm').exec(t)?.[1] };
  };
  // Reported with only a review item left: done.
  const l = ended({ waiting: [REVIEW], reported: true });
  assert.match(l.res.stdout, /^marked it done in refund's thread refund$/m);
  assert.equal(l.front('status'), 'done');
  assert.equal(l.front('waiting_on_owner'), REVIEW);
  // An [อนุมัติ] question, or a plain one with [รีวิว] inside its text, keeps it from done.
  for (const q of [GATE, MID_REVIEW]) assert.equal(ended({ waiting: [q], reported: true }).front('status'), 'waiting', q);
  // A done report from before the thread's last write is no word on the work since.
  assert.equal(ended({ waiting: [REVIEW], reported: true, later: true }).front('status'), 'waiting');
  // A parked thread stays parked.
  assert.equal(ended({ waiting: [REVIEW], reported: true, status: 'parked' }).front('status'), 'parked');
  // Not reported; another session (the master) owns the thread; another registered worker is on it; its session left
  // open as the owner's own terminal; claude agents --json unreadable: untouched.
  for (const o of [{}, { owner: 'master' }, { twin: true }, { open: true }, { agents: 'not json' }]) {
    const r = ended({ waiting: [REVIEW], reported: !!Object.keys(o).length, ...o });
    assert.equal(r.t, r.before, JSON.stringify(o));
  }
  // A thread with no owner is any session's to write.
  assert.equal(ended({ waiting: [REVIEW], reported: true, owner: 'none' }).front('status'), 'done');
  // A map write that fails is told, with the take that clears it; the end stands.
  const o = ended({ waiting: [REVIEW], reported: true, readOnly: true });
  assert.match(o.res.stdout, /^refund's thread refund was left as it was \(.+\); take the thread with map\.mjs thread shop-demo refund --session <yours> --take to mark it done$/m);
  assert.equal(o.t, o.before);
  // An adopted worker's session is the owner's own again: its thread is never touched.
  const s = setup();
  ownSession(s);
  map(s, ['init', 'shop-demo']);
  assert.equal(adopt(s, 'mbp-own').code, 0);
  assert.equal(workers(s)[0].thread, 'thread:refund');
  const own = 'abab1212-0000-4000-8000-owner';
  map(s, ['thread', 'shop-demo', 'refund', '--session', own, '--waiting', REVIEW]);
  const was = readFileSync(threadFile(s, 'refund'), 'utf8');
  const end = run(s, ['--end', 'refund']);
  assert.equal(end.code, 0, end.stderr);
  assert.equal(readFileSync(threadFile(s, 'refund'), 'utf8'), was);
});

test('a start on a thread the master owns in the map is refused in one line naming it; its destination stays', () => {
  const s = setup();
  map(s, ['init', 'shop-demo']);
  map(s, ['thread', 'shop-demo', 'umbrella', '--session', 'master-sid', '--destination', 'the umbrella plan', '--next', 'card two']);
  realSession(s, process.pid, { sessionId: 'master-sid', name: 'onscope-master' });
  const before = readFileSync(threadFile(s, 'umbrella'), 'utf8');
  const res = start(s, 'refund', ['--thread', 'umbrella']);
  assert.equal(res.code, 1);
  assert.equal(res.stderr.trim().split('\n').length, 1, 'one line');
  assert.match(res.stderr, /thread:umbrella is held by the master \(session master-sid, onscope-master\);.*Start refund on its own thread: --thread refund --parent thread:umbrella$/m);
  assert.deepEqual(workers(s), []);
  assert.equal(readFileSync(threadFile(s, 'umbrella'), 'utf8'), before);
  // The --master session holds it even when its session file is not found.
  s.session(process.pid, { sessionId: 'someone-else', name: 'x' });
  assert.match(start(s, 'refund', ['--thread', 'umbrella']).stderr, /held by the master \(session master-sid\)/);
});

test('a thread another live session owns in the map is held; one whose owner has ended is free', () => {
  const s = setup();
  map(s, ['init', 'shop-demo']);
  map(s, ['thread', 'shop-demo', 'mine', '--session', 'aaaa1111-0000-4000-8000-owner', '--destination', "the owner's own work"]);
  realSession(s, process.ppid, { sessionId: 'aaaa1111-0000-4000-8000-owner', name: 'owner-own' });
  assert.match(start(s, 'refund', ['--thread', 'mine']).stderr, /thread:mine is held by session owner-own \(aaaa1111-0000-4000-8000-owner\), which owns it in the map/);
  // Its own name's thread held: never suggested back to it.
  map(s, ['thread', 'shop-demo', 'solo', '--session', 'aaaa1111-0000-4000-8000-owner', '--destination', 'an old solo']);
  assert.match(run(s, ['--repo', s.repo, '--name', 'solo', ...NO_THREAD]).stderr, /thread:solo is held by session owner-own .*Give solo another --thread, or end that session first$/m);
  s.session(process.ppid, { sessionId: 'another', name: 'owner-own' });
  const res = start(s, 'refund', ['--thread', 'mine']);
  assert.equal(res.code, 0, res.stderr);
});

test('a registered worker in the real workers.json shape holds its thread while its background session lives', () => {
  const s = setup();
  const wt = join(s.repo, '.claude', 'worktrees', 'other-work');
  mkdirSync(wt, { recursive: true });
  writeFileSync(s.registry, JSON.stringify({ version: 1, workers: [{ name: 'other-work', kind: 'bg', session: 'cdcd5678-0000-4000-8000-other', master: 'master-sid', repo: 'demo-api', repoPath: s.repo, owns: 'api/other/**', worktree: wt, thread: 'thread:other-work', brief: join(s.data, 'briefs', 'other-work.md'), started: '2026-11-06T20:48:06+07:00' }] }, null, 2));
  realSession(s, process.ppid, { sessionId: 'cdcd5678-0000-4000-8000-other', cwd: wt, kind: 'bg', name: 'other-work' });
  const res = start(s, 'refund', ['--thread', 'other-work']);
  assert.equal(res.code, 1);
  assert.match(res.stderr, /thread:other-work is held by worker other-work \(session cdcd5678-.*Start refund on its own thread: --thread refund --parent thread:other-work, or move other-work with --rethread other-work --thread <thread>$/m);
});

test('no --thread: the worker gets its own thread, named after it, with --parent noted there and in its brief', () => {
  const s = setup();
  map(s, ['init', 'shop-demo']);
  map(s, ['thread', 'shop-demo', 'umbrella', '--session', 'master-sid', '--destination', 'the umbrella plan']);
  const before = readFileSync(threadFile(s, 'umbrella'), 'utf8');
  const res = run(s, ['--repo', s.repo, '--name', 'refund', ...NO_THREAD, '--parent', 'umbrella']);
  assert.equal(res.code, 0, res.stderr);
  assert.match(res.stdout, /Its thread thread:refund notes its parent, thread:umbrella\./);
  const w = workers(s).find((x) => x.name === 'refund');
  assert.equal(w.thread, 'thread:refund');
  assert.equal(w.parent, 'thread:umbrella');
  assert.match(readFileSync(w.brief, 'utf8'), /^\*\*Thread:\*\* thread:refund \(part of thread:umbrella, read that too\)\. Read it first/m);
  const own = readFileSync(threadFile(s, 'refund'), 'utf8');
  assert.match(own, /^id: thread:refund$/m);
  assert.match(own, /^owner: ?$/m, 'the worker takes it with its first write');
  assert.match(own, /parent: thread:umbrella/);
  assert.equal(readFileSync(threadFile(s, 'umbrella'), 'utf8'), before, 'the parent is untouched');
  // A rebrief keeps the parent on the Thread line.
  assert.equal(run(s, ['--rebrief', 'refund']).code, 0);
  assert.match(readFileSync(w.brief, 'utf8'), /^\*\*Thread:\*\* thread:refund \(part of thread:umbrella, read that too\)\./m);
  // Without --parent: its own thread, nothing written to the map.
  const plain = run(s, ['--repo', s.repo, '--name', 'solo', ...NO_THREAD]);
  assert.equal(plain.code, 0, plain.stderr);
  assert.equal(workers(s).find((x) => x.name === 'solo').thread, 'thread:solo');
  assert.equal(existsSync(threadFile(s, 'solo')), false);
  assert.match(run(s, ['--repo', s.repo, '--name', 'bad', ...NO_THREAD, '--parent', 'bad']).stderr, /--parent is the worker's own thread/);
  assert.match(run(s, ['--repo', s.repo, '--name', 'bad', ...NO_THREAD, '--parent', 'shop-demo/refund-flow']).stderr, /--parent must be a map thread id/);
});

test('--rethread onto a thread the master owns is refused, naming the master; --rethread to its own still works', () => {
  const s = setup();
  map(s, ['init', 'shop-demo']);
  map(s, ['thread', 'shop-demo', 'umbrella', '--session', 'master-sid', '--destination', 'the umbrella plan']);
  realSession(s, process.pid, { sessionId: 'master-sid', name: 'onscope-master' });
  assert.equal(start(s, 'refund').code, 0);
  const res = run(s, ['--rethread', 'refund', '--thread', 'umbrella']);
  assert.equal(res.code, 1);
  assert.match(res.stderr, /thread:umbrella is held by the master .*Move refund to its own thread instead: --rethread refund --thread refund$/m);
  // Its own name's thread held too: the advice is never the command that was just refused.
  map(s, ['thread', 'shop-demo', 'refund', '--session', 'master-sid', '--destination', 'the master\'s']);
  assert.match(run(s, ['--rethread', 'refund', '--thread', 'refund']).stderr, /Give refund another --thread, or end that session first$/m);
  // Now owned by a session that has ended (--take cannot do it while the master runs, so the file is written as one would read).
  writeFileSync(threadFile(s, 'refund'), readFileSync(threadFile(s, 'refund'), 'utf8').replace(/^owner: .*$/m, 'owner: gone-sid'));
  assert.equal(run(s, ['--rethread', 'refund', '--thread', 'refund']).code, 0);
  // A master that has ended holds nothing, though the registry still records it as the worker's master.
  s.session(process.pid, { sessionId: 'someone-else', name: 'x' });
  assert.equal(run(s, ['--rethread', 'refund', '--thread', 'umbrella']).code, 0);
});

test('--pending lists each worker\'s broker request and [อนุมัติ] question with an id, never a plain question', () => {
  const s = setup();
  const a = approvals(s);
  const res = run(s, ['--pending']);
  assert.equal(res.code, 0, res.stderr);
  assert.match(res.stdout, /^refund 1763300000000-4242 request Bash: git push -u origin feat\/refund \(its wait ends at \d\d:\d\d, then it is denied\)$/m);
  assert.match(res.stdout, a.qid);
  assert.doesNotMatch(res.stdout, /which region/);
  assert.equal(res.stdout.trim().split('\n').length, 3);
  // #679: a request the broker queued with why push auto asks leads its parentheses with it.
  writeFileSync(join(s.data, 'queue', `${a.req.id}.json`), JSON.stringify({ ...a.req, pushAsks: 'push.followTags is true, so the push sends tags too' }));
  assert.match(run(s, ['--pending']).stdout, /^refund 1763300000000-4242 request Bash: git push -u origin feat\/refund \(push auto asks: push\.followTags is true, so the push sends tags too; its wait ends at \d\d:\d\d/m);
});

// #605: a thread's [อนุมัติ] question the owner already answered kept being listed after its hour passed unused, so the
// master sent the owner to a pane with nothing to press.
test('--pending closes an answered thread question as the pane does: hidden for the hour, then marked expired unused; unstamped, an old answer counts for nothing (#605)', () => {
  const s = setup();
  const a = approvals(s);
  const id = a.qid.exec(run(s, ['--pending']).stdout)[1];
  const iso = (ago) => new Date(Date.now() - ago).toISOString();
  const answer = (ago) => writeFileSync(join(s.data, 'approvals.jsonl'), `${JSON.stringify({ kind: 'question', worker: 'refund', id, what: PUSH_Q, decision: 'allow', choice: 'push', by: 'owner', via: 'master', at: iso(ago) })}\n`);
  const stamp = (at) => writeFileSync(threadFile(s, 'refund'), readFileSync(threadFile(s, 'refund'), 'utf8').replace(/^waiting_(?:at|stamps): .*\n/gm, '').replace(/^waiting_on_owner: .*$/m, (l) => `${l}\nwaiting_at: ${at}\nwaiting_stamps: ${at} ;; ${at}`));
  const open = new RegExp(`^refund ${id} question `, 'm');
  // Unstamped: an answer within the hour closes it; an older one may answer an earlier ask of the same words: open.
  answer(10 * 60_000);
  assert.doesNotMatch(run(s, ['--pending']).stdout, new RegExp(id), 'answered, the hour not over: not pending');
  answer(2 * 3600_000);
  assert.match(run(s, ['--pending']).stdout, open, 'unstamped, answered 2 h ago: the pane shows it again, so it is open');
  // Stamped 3 h ago, answered 2 h ago: closed for good in the pane, so marked, never listed as open.
  stamp(iso(3 * 3600_000));
  const old = run(s, ['--pending']).stdout;
  assert.match(old, new RegExp(`^refund ${id} answered allow \\(push\\) at \\d\\d:\\d\\d, expired unused: \\[อนุมัติ\\] push feat/refund`, 'm'));
  assert.doesNotMatch(old, open);
  // Its wake failed: listed at once with what to press, as the pane draws it (ส่งซ้ำ); open again after the hour.
  // Only a wake record of this worker, of this decision, with its text counts.
  const wake = (ago, over = {}) => {
    answer(ago);
    const rec = readFileSync(join(s.data, 'approvals.jsonl'), 'utf8');
    writeFileSync(join(s.data, 'approvals.jsonl'), `${rec}${JSON.stringify({ at: iso(ago - 5), worker: 'refund', kind: 'wake', of: JSON.parse(rec).at, what: PUSH_Q, why: 'no session', text: 'push', ...over })}\n`);
    return run(s, ['--pending']).stdout;
  };
  const failed = new RegExp(`^refund ${id} answered allow \\(push\\) at \\d\\d:\\d\\d, wake failed: run --wake refund -- "node \\S+ --approved refund ${id}": \\[อนุมัติ\\] push`, 'm');
  assert.match(wake(10 * 60_000), failed, 'inside the hour: shown at once, never hidden');
  for (const over of [{ worker: 'other' }, { of: iso(3600_000) }, { text: undefined }]) assert.doesNotMatch(wake(10 * 60_000, over), new RegExp(id), JSON.stringify(over));
  assert.match(wake(2 * 3600_000), open, 'its wake failed, the hour over: open again');
  for (const over of [{ worker: 'other' }, { of: iso(3600_000) }]) assert.doesNotMatch(wake(2 * 3600_000, over), open, JSON.stringify(over));
  answer(2 * 3600_000);
  // Asked again (stamped) after that answer: open again.
  stamp(new Date().toISOString());
  assert.match(run(s, ['--pending']).stdout, open);
});

for (const [how, over] of [['typed', {}], ['sent while Claude was busy, as remote control sends it (queued)', { promptSource: 'queued' }]]) {
  test(`--approve allow passes a broker request on the owner's own yes in the master, ${how}, and records who and when`, () => {
    const s = setup();
    const a = approvals(s);
    a.say([a.reply(`refund asks to run git push (1763300000000-4242). อนุมัติไหม?`), a.prompt('อนุมัติครับ', over)]);
    const res = run(s, ['--approve', 'refund', a.req.id, 'allow']);
    assert.equal(res.code, 0, res.stderr);
    assert.equal(a.decision(), `allow ${a.req.nonce}`, 'the broker\'s own decision line, with the request\'s nonce, as the pane writes it');
    assert.deepEqual(readdirSync(join(s.data, 'queue')).filter((f) => f.endsWith('.tmp')), [], 'the temp file is gone');
    const [r] = a.records();
    assert.equal(r.decision, 'allow');
    assert.equal(r.by, 'owner');
    assert.equal(r.worker, 'refund');
    assert.equal(r.prompt, 'อนุมัติครับ');
    assert.equal(r.promptSource, over.promptSource ?? 'typed');
    assert.ok(Date.parse(r.at) && Date.parse(r.promptAt));
  });
}

test('--approve allow is refused unless the owner\'s latest prompt in the master says yes to that id', () => {
  const s = setup();
  const a = approvals(s);
  const shown = a.reply('refund asks to run git push (1763300000000-4242). อนุมัติไหม?');
  const peer = { type: 'user', isMeta: true, origin: { kind: 'peer', from: 'uds:/tmp/cc-socks/1.sock' }, promptSource: 'system', message: { role: 'user', content: 'อนุมัติ 1763300000000-4242' }, timestamp: new Date().toISOString() };
  for (const [why, rows, said] of [
    ['a peer\'s message alone', [shown, peer], /holds no prompt/],
    ['a suggestion the owner accepted (Claude\'s own text)', [shown, a.prompt('yes', { promptSource: 'suggestion_accepted' })], /promptSource suggestion_accepted/],
    // #425: a notification is skipped when the latest prompt is looked for, and it never is the yes itself.
    ['a task notification', [shown, a.prompt('yes', { origin: { kind: 'task-notification' }, promptSource: 'system' })], /holds no prompt/],
    ['a no', [shown, a.prompt('ไม่อนุมัติ 1763300000000-4242')], /not a plain yes/],
    ['a yes to something the reply did not show', [a.reply('merge PR #3?'), a.prompt('yes')], /neither the owner's latest prompt nor the master's reply/],
    ['a yes older than 15 minutes', [shown, a.prompt('yes', { timestamp: new Date(Date.now() - 16 * 60_000).toISOString() })], /older than 15 minutes/],
  ]) {
    a.say(rows);
    const res = run(s, ['--approve', 'refund', a.req.id, 'allow']);
    assert.equal(res.code, 1, why);
    assert.match(res.stderr, said, why);
    assert.equal(a.decision(), null, why);
    assert.deepEqual(a.records(), [], why);
  }
  // #763: for typed answers that cannot be read the refusal names the AskUserQuestion form up front.
  a.say([shown, a.prompt('maybe')]);
  assert.match(run(s, ['--approve', 'refund', a.req.id, 'allow']).stderr, /the words to type \(พิมพ์: อนุมัติ 1763300000000-4242\).* Only if typed answers cannot be read, ask it with AskUserQuestion whose question starts "refund \(1763300000000-4242\)"/);
  // #763: a peer's message after the owner's yes, a notification after it or not, does not hide the yes.
  a.say([shown, a.prompt('yes'), peer, a.prompt('<task-notification>done</task-notification>', { origin: { kind: 'task-notification' }, promptSource: 'system' })]);
  const after = run(s, ['--approve', 'refund', a.req.id, 'allow']);
  assert.equal(after.code, 0, after.stderr);
  assert.equal(a.records()[0].prompt, 'yes');
  rmSync(join(s.data, 'queue', `${a.req.id}.decision`));
  rmSync(join(s.data, 'approvals.jsonl'));
  // The owner naming the id in the prompt is enough without the reply showing it.
  a.say([a.reply('two requests wait.'), a.prompt('อนุมัติ 1763300000000-4242')]);
  assert.equal(run(s, ['--approve', 'refund', a.req.id, 'allow']).code, 0);
});
