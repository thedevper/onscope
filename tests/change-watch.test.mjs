import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { ROOT, tempDir } from './helpers.mjs';
import { send } from '../scripts/lib/inbox.mjs';
import { STALL_SETTLE_MS } from '../scripts/lib/wake.mjs';
import { tellCarryOn } from '../skills/master/scripts/lib/inbox-watch.mjs';
import { BEAT_DAY_MS, beatState, beatStep, changeWatch, plist, repoOf, WATCH_GRACE_MS } from '../skills/master/scripts/lib/change-watch.mjs';

const MIN = 60_000;
const ok = (v) => ({ exitCode: 0, stdout: JSON.stringify(v), stderr: '' });
const keys = (pairs) => pairs.map(([k]) => k);
const ghRun = (id, workflowName, conclusion, status = 'completed') => ({ databaseId: id, status, conclusion, headSha: `${id}abcdef00`, workflowName, url: `https://github.com/acme/app/actions/runs/${id}` });
// A runner answering gh run list with `runs` and claude agents with `agents`; null fails that call.
const runner = ({ runs = [], agents = [] } = {}, calls = []) => async (argv) => {
  calls.push(argv);
  const v = argv[0] === 'gh' ? runs : agents;
  return v === null ? { exitCode: 1, stdout: '', stderr: 'HTTP 401: Bad credentials' } : ok(v);
};
const one = { repoOf: () => ({ repo: 'acme/app', branch: 'main' }) };
const clock = (t0 = 1_000_000) => {
  const c = { t: t0, now: () => c.t };
  return c;
};

test('a red default branch is one line keyed by its run; the newest finished run of each workflow decides', async () => {
  const D = tempDir();
  const calls = [];
  const runs = [ghRun(9, 'test', null, 'in_progress'), ghRun(8, 'test', 'failure'), ghRun(7, 'test', 'success'), ghRun(6, 'lint', 'success'), ghRun(5, 'lint', 'failure')];
  const out = await changeWatch({ D, run: runner({ runs }, calls), claude: null, repos: ['/x'], ...one })();
  assert.deepEqual(keys(out), ['main-red:acme/app:8']);
  assert.match(out[0][1], /^acme\/app main CI is red: test failure on 8abcdef0 \(https:\/\/github\.com\/acme\/app\/actions\/runs\/8\): /);
  // Push runs only (a PR's runs are its worker's), enough of them that each workflow's newest finished one is in.
  assert.deepEqual(calls[0], ['gh', 'run', 'list', '-R', 'acme/app', '--branch', 'main', '--event', 'push', '--limit', '20', '--json', 'databaseId,status,conclusion,headSha,workflowName,url']);
  const green = await changeWatch({ D, run: runner({ runs: [ghRun(9, 'test', 'success'), ghRun(8, 'test', 'failure')] }), claude: null, repos: ['/x'], ...one })();
  assert.deepEqual(green, [], 'a later green run clears it');
});

// #1065: a failed run whose jobs never ran a step says "did not run"; a real failure, or an unreadable job list, stays red.
test('a failed run whose job was never acquired says CI did not run; a real failure or a failed job read stays red', async () => {
  const D = tempDir();
  const withJobs = (jobs) => async (argv) => (argv[1] === 'run' && argv[2] === 'view' ? (jobs === null ? { exitCode: 1, stdout: '', stderr: 'HTTP 502' } : ok({ jobs })) : ok([ghRun(8, 'test', 'failure')]));
  const read = async (jobs) => (await changeWatch({ D, run: withJobs(jobs), claude: null, repos: ['/x'], ...one })())[0][1];
  const calls = [];
  const out = await changeWatch({ D, run: async (argv) => (calls.push(argv), withJobs([{ conclusion: 'cancelled', steps: [] }])(argv)), claude: null, repos: ['/x'], ...one })();
  assert.deepEqual(keys(out), ['main-norun:acme/app:8'], 'its own key, so a run first said red by a failed job read is corrected');
  assert.equal(out[0][1], 'acme/app main CI did not run: runner not acquired, rerun it (https://github.com/acme/app/actions/runs/8)');
  assert.deepEqual(calls[1], ['gh', 'run', 'view', '8', '-R', 'acme/app', '--json', 'jobs']);
  const red = /CI is red: test failure on 8abcdef0/;
  assert.match(await read([{ conclusion: 'failure', steps: [{ conclusion: 'success' }, { conclusion: 'failure' }] }]), red);
  assert.match(await read([{ conclusion: 'cancelled', steps: [{ conclusion: 'success' }, { conclusion: 'cancelled' }] }]), red, 'a job that ran steps then timed out is real');
  assert.match(await read([{ conclusion: 'cancelled', steps: [{ conclusion: 'cancelled' }] }]), red, 'a job hung in its first step started');
  assert.match(await read([{ conclusion: 'cancelled', steps: [] }, { conclusion: 'failure', steps: [{ conclusion: 'failure' }] }]), red);
  assert.match(await read([]), red);
  assert.match(await read(null), red, 'a failed job read never hides red');
});

test('timed_out and startup_failure are red; a newer cancelled or skipped run does not hide a red one', async () => {
  const D = tempDir();
  const runs = [ghRun(9, 'test', 'cancelled'), ghRun(8, 'test', 'failure'), ghRun(7, 'lint', 'skipped'), ghRun(6, 'lint', 'timed_out'), ghRun(5, 'build', 'startup_failure'), ghRun(4, 'docs', 'cancelled')];
  const out = await changeWatch({ D, run: runner({ runs }), claude: null, repos: ['/x'], ...one })();
  assert.deepEqual(keys(out), ['main-red:acme/app:8', 'main-red:acme/app:6', 'main-red:acme/app:5']);
});

// #1080: a transient GitHub 5xx is retried inside the watch and wakes nobody; only a read failing for 15 minutes is said.
test('a gh 503 then a good read says nothing: it is read again after 30 s, not in everyMs', async () => {
  const D = tempDir();
  const c = clock();
  const calls = [];
  const answers = [null, [ghRun(8, 'test', 'failure')]];
  let n = 0;
  const run = async (argv) => (calls.push(argv), argv[2] === 'view' ? runner()(argv) : answers[n++] === null ? { exitCode: 1, stdout: '', stderr: 'HTTP 503: Service Unavailable' } : runner({ runs: answers[n - 1] })(argv));
  const lines = changeWatch({ D, run, claude: null, repos: ['/x'], everyMs: 5 * MIN, now: c.now, ...one });
  assert.deepEqual(await lines(), [], 'one 503 is no wake');
  c.t += 29_000;
  await lines();
  assert.equal(n, 1, 'not read again before 30 s');
  c.t += 1_000;
  assert.deepEqual(keys(await lines()), ['main-red:acme/app:8'], 'the retry reads it');
  assert.deepEqual(JSON.parse(readFileSync(join(D, 'change-watch-reads.json'), 'utf8')), {}, 'a good read ends the streak');
  c.t += 4 * MIN;
  await lines();
  assert.equal(n, 2, 'a good read goes back to everyMs');
});

test('a gh read that keeps failing is said once at 15 min under one key, across watchers, until a read works', async () => {
  const D = tempDir();
  const c = clock();
  let fail = true;
  const tries = [];
  const run = async (argv) => (fail ? (tries.push(c.t), { exitCode: 1, stdout: '', stderr: 'HTTP 504: Gateway Timeout' }) : runner({ runs: [] })(argv));
  const watch = () => changeWatch({ D, run, claude: null, repos: ['/x'], everyMs: 5 * MIN, now: c.now, ...one });
  let lines = watch();
  const t0 = c.t;
  for (; c.t < t0 + 14 * MIN; c.t += 30_000) assert.deepEqual(await lines(), [], 'under 15 min: no line');
  assert.deepEqual(tries.map((t) => (t - t0) / 1000), [0, 30, 60, 120, 240, 480, 780], 'the wait about doubles from 30 s, capped at everyMs');
  // Every --once is a new process: a new watcher on the same data folder keeps the streak's start.
  lines = watch();
  c.t = t0 + 15 * MIN;
  const out = await lines();
  assert.deepEqual(keys(out), ['main-read-failed:acme/app']);
  assert.match(out[0][1], /HTTP 504: Gateway Timeout\).*\(every read failed for 15 min, still retried\)$/);
  c.t += 5 * MIN;
  assert.deepEqual(keys(await lines()), ['main-read-failed:acme/app'], 'the same key stays open, so the broker says it once');
  fail = false;
  c.t += 5 * MIN;
  assert.deepEqual(await lines(), [], 'a read that works closes it');
  fail = true;
  c.t += 5 * MIN;
  assert.deepEqual(await lines(), [], 'a new failure starts a new streak');
  // No watch ran for an hour: the streak's old start says nothing about that hour, so a failure after it starts again.
  c.t += 60 * MIN;
  lines = watch();
  assert.deepEqual(await lines(), [], 'a gap of more than two polls starts a new streak');
  for (let i = 0; i < 2; i++) (c.t += 5 * MIN), assert.deepEqual(await lines(), []);
  c.t += 5 * MIN;
  assert.deepEqual(keys(await lines()), ['main-read-failed:acme/app'], 'and that streak is said once it is 15 min old');
});

// The master in long turns: each --once sees the failure a while, with gaps longer than two polls between. The gaps add
// nothing, yet end nothing, so a failure that never ends is still said once the watches saw it fail for 15 minutes.
test('a failure seen by short watches with long gaps between is said once they saw it fail for 15 min', async () => {
  const D = tempDir();
  const c = clock();
  const run = async () => ({ exitCode: 1, stdout: '', stderr: 'HTTP 401: Bad credentials' });
  const watch = () => changeWatch({ D, run, claude: null, repos: ['/x'], everyMs: 5 * MIN, now: c.now, ...one });
  for (let i = 0; i < 3; i++) {
    const lines = watch();
    assert.deepEqual(await lines(), [], `watch ${i + 1}: first read`);
    c.t += 5 * MIN;
    assert.deepEqual(keys(await lines()), i < 2 ? [] : ['main-read-failed:acme/app'], `watch ${i + 1}: ${(i + 1) * 5} min seen failing`);
    c.t += 12 * MIN; // the master's turn: no watch runs
  }
});

test('a clone with no GitHub remote is skipped', async () => {
  const D = tempDir();
  const calls = [];
  assert.deepEqual(await changeWatch({ D, run: runner({}, calls), claude: null, repos: ['/x'], repoOf: () => null })(), []);
  assert.equal(calls.length, 0);
});

test('a red branch stays open through a failed gh read, so it is not said again once a read works', async () => {
  const D = tempDir();
  const c = clock();
  const answers = [[ghRun(8, 'test', 'failure')], null, [ghRun(8, 'test', 'failure')]];
  let n = 0;
  const run = async (argv) => {
    if (argv[2] === 'view') return runner()(argv); // the failed run's job read is no list read
    const v = answers[n++];
    return v === null ? { exitCode: 1, stdout: '', stderr: 'HTTP 502' } : runner({ runs: v })(argv);
  };
  const lines = changeWatch({ D, run, claude: null, repos: ['/x'], everyMs: 5 * MIN, now: c.now, ...one });
  assert.deepEqual(keys(await lines()), ['main-red:acme/app:8']);
  c.t += 5 * MIN;
  assert.deepEqual(keys(await lines()), ['main-red:acme/app:8'], 'a failed read keeps the red key and says nothing yet');
  c.t += 5 * MIN;
  assert.deepEqual(keys(await lines()), ['main-red:acme/app:8']);
});

test('a clone whose git read keeps failing is said after 15 min and read again; a good remote is cached', async () => {
  const D = tempDir();
  const c = clock();
  let asked = 0;
  let good = false;
  const of = async () => (asked++, good ? { repo: 'acme/app', branch: 'main' } : { error: 'timed out' });
  const lines = changeWatch({ D, run: runner({ runs: [] }), claude: null, repos: ['/tmp/example/app'], everyMs: 5 * MIN, now: c.now, repoOf: of });
  assert.deepEqual(await lines(), []);
  for (let i = 0; i < 2; i++) (c.t += 5 * MIN), assert.deepEqual(await lines(), []);
  c.t += 5 * MIN;
  const out = await lines();
  assert.deepEqual(keys(out), ['main-read-failed:/tmp/example/app']);
  assert.match(out[0][1], /timed out/);
  good = true;
  c.t += 5 * MIN;
  assert.deepEqual(await lines(), []);
  c.t += 5 * MIN;
  await lines();
  assert.equal(asked, 5, 'read again while it fails; the good answer is kept');
});

test('a dead-worker read that throws is tried again in everyMs', async () => {
  const D = tempDir();
  registry(D, [bg('refund')]);
  const c = clock();
  let fail = true;
  const calls = [];
  const run = async (argv) => {
    calls.push(argv);
    if (fail) throw new Error('boom');
    return ok([died('refund')]);
  };
  const lines = changeWatch({ D, run, claude: '/bin/claude', everyMs: 5 * MIN, now: c.now });
  await assert.rejects(lines(), /boom/);
  fail = false;
  c.t += 5 * MIN;
  await lines();
  assert.equal(calls.length, 2);
});

test('reads at most every everyMs and keeps the last lines in between', async () => {
  const D = tempDir();
  const calls = [];
  const c = clock();
  const lines = changeWatch({ D, run: runner({ runs: [ghRun(8, 'test', 'failure')] }, calls), claude: null, repos: ['/x'], everyMs: 5 * MIN, now: c.now, ...one });
  const lists = () => calls.filter((a) => a[2] === 'list').length;
  assert.equal((await lines()).length, 1);
  c.t += 4 * MIN;
  assert.equal((await lines()).length, 1);
  assert.equal(lists(), 1);
  c.t += MIN;
  await lines();
  assert.equal(lists(), 2);
});

const registry = (D, workers) => writeFileSync(join(D, 'workers.json'), JSON.stringify({ version: 1, workers }));
const bg = (name) => ({ name, kind: 'bg', session: `sid-${name}` });
const listed = (name, extra) => ({ sessionId: `sid-${name}`, kind: 'background', name, state: 'working', status: 'busy', pid: 42, ...extra });
const died = (name) => listed(name, { pid: null, status: null });

test('a worker that died mid-turn is named after the settle time; a running one and one with unread mail are not', async () => {
  const D = tempDir();
  registry(D, [bg('refund'), bg('search'), bg('mail'), bg('told'), { name: 'mine', kind: 'adopted', session: 'sid-mine' }]);
  send(D, 'mail', { from: 'onscope-master', text: 'go' });
  tellCarryOn(D, 'told'); // #1278: the inbox watch names nobody for this note alone, so this one must
  const c = clock();
  const agents = [died('refund'), listed('search'), died('mail'), died('told'), died('mine')];
  const lines = changeWatch({ D, run: runner({ agents }), claude: '/bin/claude', everyMs: 5 * MIN, now: c.now });
  assert.deepEqual(await lines(), [], 'a session starting lists the same shape for ~2 s');
  c.t += STALL_SETTLE_MS;
  const out = await lines();
  assert.deepEqual(keys(out), ['dead:refund:sid-refund', 'dead:told:sid-told']);
  assert.match(out[0][1], /^refund's session died mid-turn .*worker\.mjs --nudge refund$/);
});

test('the settle re-read lists the sessions again without reading CI again', async () => {
  const D = tempDir();
  registry(D, [bg('refund')]);
  const c = clock();
  const calls = [];
  const lines = changeWatch({ D, run: runner({ runs: [ghRun(8, 'test', 'failure')], agents: [died('refund')] }, calls), claude: '/bin/claude', repos: ['/x'], everyMs: 5 * MIN, now: c.now, ...one });
  assert.deepEqual(keys(await lines()), ['main-red:acme/app:8']);
  c.t += STALL_SETTLE_MS;
  assert.deepEqual(keys(await lines()), ['main-red:acme/app:8', 'dead:refund:sid-refund']);
  assert.deepEqual(calls.filter((a) => a[2] !== 'view').map((a) => a[0]).sort(), ['/bin/claude', '/bin/claude', 'gh'], 'gh list once, the listing twice');
});

test('a worker back to running before the settle time is not named', async () => {
  const D = tempDir();
  registry(D, [bg('refund')]);
  const c = clock();
  const agents = [died('refund')];
  const lines = changeWatch({ D, run: runner({ agents }), claude: '/bin/claude', now: c.now });
  await lines();
  agents[0] = listed('refund');
  c.t += STALL_SETTLE_MS;
  assert.deepEqual(await lines(), []);
  agents[0] = died('refund');
  c.t += STALL_SETTLE_MS;
  assert.deepEqual(await lines(), [], 'its settle time starts again');
});

// #1122: a failed listing is debounced like a failed CI read: one failure is no wake; 15 min of failures is, across watchers.
test('a listing that keeps failing is said at 15 min, read again sooner; no bg worker runs no listing', async () => {
  const D = tempDir();
  registry(D, [bg('refund')]);
  const c = clock();
  const calls = [];
  const watch = () => changeWatch({ D, run: runner({ agents: null }, calls), claude: '/bin/claude', everyMs: 5 * MIN, now: c.now });
  const first = watch();
  assert.deepEqual(await first(), [], 'one failed listing says nothing');
  c.t += 31_000;
  await first();
  assert.equal(calls.length, 2, 'a failed listing is read again after 30 s, not in everyMs');
  for (const min of [5, 10]) {
    c.t += 5 * MIN;
    assert.deepEqual(await watch()(), [], `failing for ${min} min: nothing yet`);
  }
  const lines = watch();
  c.t += 5 * MIN;
  const [[key, line]] = await lines();
  assert.equal(key, 'dead-list-failed');
  assert.match(line, /every read failed for 16 min/);
  registry(D, []);
  const none = [];
  assert.deepEqual(await changeWatch({ D, run: runner({}, none), claude: '/bin/claude' })(), []);
  assert.equal(none.length, 0);
});

// #1122 (master review): short --once runs with master turns of 12 min between them, one listing read each, so no gap is
// within two polls: a listing that always fails is still said once its reads span 15 min, never sooner.
test('a listing failing in short watches with 12 min gaps between is said once its reads span 15 min', async () => {
  const D = tempDir();
  registry(D, [bg('refund')]);
  const c = clock();
  const t0 = c.t;
  const watch = () => changeWatch({ D, run: runner({ agents: null }), claude: '/bin/claude', everyMs: 5 * MIN, now: c.now });
  for (;;) {
    const out = await watch()();
    if (out.length) {
      assert.deepEqual(keys(out), ['dead-list-failed']);
      break;
    }
    assert.ok(c.t - t0 < 15 * MIN, `failing for ${(c.t - t0) / MIN} min: said by now`);
    c.t += 12 * MIN;
  }
  assert.ok(c.t - t0 >= 15 * MIN, 'not before 15 min');
});

// #1001 item 1: a failed listing between two reads must not drop an open dead: key (the same worker would be announced again).
test('a failed listing keeps the dead worker already named, so it is not announced twice', async () => {
  const D = tempDir();
  registry(D, [bg('refund')]);
  const c = clock();
  let agents = [died('refund')];
  const run = async (argv) => (argv[0] === 'gh' ? ok([]) : agents === null ? { exitCode: 1, stdout: '', stderr: 'boom' } : ok(agents));
  const lines = changeWatch({ D, run, claude: '/bin/claude', everyMs: 5 * MIN, now: c.now });
  await lines();
  c.t += STALL_SETTLE_MS;
  assert.deepEqual(keys(await lines()), ['dead:refund:sid-refund']);
  agents = null;
  c.t += 5 * MIN;
  assert.deepEqual(keys(await lines()), ['dead:refund:sid-refund'], 'the open key stays through the failed read');
  registry(D, [bg('other')]);
  c.t += 5 * MIN;
  assert.deepEqual(keys(await lines()), [], 'a worker no longer registered is not carried over');
  registry(D, [bg('refund')]);
  agents = [listed('refund')];
  c.t += 5 * MIN;
  assert.deepEqual(await lines(), [], 'a read that works and shows it running closes it');
});

// #1122: every --once is a new process, so the verdict is saved in D; a job read that is not JSON keeps it too (the
// catch branch); a run no longer red drops its verdict, so the file does not grow.
test('a run said did not run stays so through a failed or garbled job read in a new watcher; a green branch drops it', async () => {
  const D = tempDir();
  let view = ok({ jobs: [{ conclusion: 'cancelled', steps: [] }] });
  let runs = [ghRun(8, 'test', 'failure')];
  const run = async (argv) => (argv[2] === 'view' ? view : ok(runs));
  const watch = () => changeWatch({ D, run, claude: null, repos: ['/x'], ...one });
  assert.deepEqual(keys(await watch()()), ['main-norun:acme/app:8']);
  view = { exitCode: 1, stdout: '', stderr: 'HTTP 502' };
  assert.deepEqual(keys(await watch()()), ['main-norun:acme/app:8'], 'a new watcher keeps the saved verdict');
  view = { exitCode: 0, stdout: 'not json', stderr: '' };
  assert.deepEqual(keys(await watch()()), ['main-norun:acme/app:8'], 'a garbled read keeps it too');
  const saved = () => JSON.parse(readFileSync(join(D, 'change-watch-runs.json'), 'utf8'));
  assert.deepEqual(saved(), { 'acme/app:8': true });
  runs = [ghRun(9, 'test', 'success'), ghRun(8, 'test', 'failure')];
  assert.deepEqual(await watch()(), []);
  assert.deepEqual(saved(), {}, 'a run no longer red drops its verdict');
});

// #1122 (master review): a new watcher whose first run list fails has read no red runs yet, so it must not prune the
// saved verdicts, or a third watcher whose job read fails says the run red.
test('a watcher whose run list fails keeps the saved did-not-run verdicts for the next one', async () => {
  const D = tempDir();
  let list = ok([ghRun(8, 'test', 'failure')]);
  let view = ok({ jobs: [{ conclusion: 'cancelled', steps: [] }] });
  const run = async (argv) => (argv[2] === 'view' ? view : list);
  const watch = () => changeWatch({ D, run, claude: null, repos: ['/x'], ...one });
  assert.deepEqual(keys(await watch()()), ['main-norun:acme/app:8']);
  list = { exitCode: 1, stdout: '', stderr: 'HTTP 502' };
  assert.deepEqual(await watch()(), [], 'one failed list read says nothing');
  assert.deepEqual(JSON.parse(readFileSync(join(D, 'change-watch-runs.json'), 'utf8')), { 'acme/app:8': true });
  list = ok([ghRun(8, 'test', 'failure')]);
  view = { exitCode: 1, stdout: '', stderr: 'HTTP 502' };
  assert.deepEqual(keys(await watch()()), ['main-norun:acme/app:8'], 'not flipped to red');
});

// #1069: a failed gh run view on a run already said "did not run" must not turn it red for one refresh.
test('a failed job read keeps the run already said did not run; a run never read stays red', async () => {
  const D = tempDir();
  const c = clock();
  let jobs = [{ conclusion: 'cancelled', steps: [] }];
  const run = async (argv) => (argv[1] === 'run' && argv[2] === 'view' ? (jobs === null ? { exitCode: 1, stdout: '', stderr: 'HTTP 502' } : ok({ jobs })) : ok([ghRun(8, 'test', 'failure')]));
  const lines = changeWatch({ D, run, claude: null, repos: ['/x'], everyMs: 5 * MIN, now: c.now, ...one });
  assert.deepEqual(keys(await lines()), ['main-norun:acme/app:8']);
  jobs = null;
  c.t += 5 * MIN;
  assert.deepEqual(keys(await lines()), ['main-norun:acme/app:8'], 'no flip to red on a failed read');
  jobs = [{ conclusion: 'failure', steps: [{ conclusion: 'failure' }] }];
  c.t += 5 * MIN;
  assert.deepEqual(keys(await lines()), ['main-red:acme/app:8'], 'a read that works decides again');
});

test('beatState: up, down, and unknown when a read failed', () => {
  const agents = [{ sessionId: 'm1', pid: 7 }, { sessionId: 'm2', pid: null }];
  assert.deepEqual(beatState({ agents, session: 'm1', ps: 'node /p/broker.mjs --watch --once\n' }), { master: 'up', watch: 'up' });
  assert.deepEqual(beatState({ agents, session: 'm2', ps: 'zsh\n' }), { master: 'down', watch: 'down' });
  assert.deepEqual(beatState({ agents: undefined, session: 'm1', ps: undefined }), { master: 'unknown', watch: 'unknown' });
  assert.deepEqual(beatState({ agents, session: undefined, ps: '' }), { master: 'unknown', watch: 'down' });
  // Lines that only name the watch are not it (shapes seen in ps on the developer Mac, paths made up).
  const shell = "/bin/zsh -c source /tmp/example/snapshot.sh && eval 'node /tmp/example/scripts/broker.mjs --watch --once' < /dev/null\ngrep broker.mjs --watch\npgrep -f broker.mjs --watch\n";
  assert.equal(beatState({ agents, session: 'm1', ps: shell }).watch, 'down');
  assert.equal(beatState({ agents, session: 'm1', ps: `${shell}/opt/homebrew/bin/node /tmp/example/scripts/broker.mjs --watch\n` }).watch, 'up');
  // node with a flag, and a plugin path with a space, are the watch too.
  assert.equal(beatState({ agents, session: 'm1', ps: 'node --no-warnings /tmp/Example Support/scripts/broker.mjs --watch --once\n' }).watch, 'up');
});

test('beatStep: silent on the same state, says a change, and a heartbeat once a day', () => {
  const up = { master: 'up', watch: 'up' };
  const t = 10 * BEAT_DAY_MS;
  const a = beatStep(undefined, up, t);
  assert.deepEqual(a.say, [], 'a first beat all up says nothing');
  assert.deepEqual(beatStep(a.save, up, t + 5 * MIN).say, []);
  assert.deepEqual(beatStep(a.save, up, t + BEAT_DAY_MS).say, ['heartbeat: change watch alive; master up, watch up'], 'a day on: the heartbeat');
  const down = beatStep(a.save, { master: 'down', watch: 'up' }, t + 10 * MIN);
  assert.deepEqual(down.say, ['the onscope master session is down (was up)']);
  assert.equal(down.save.beatAt, t + 10 * MIN);
  assert.deepEqual(beatStep(down.save, { master: 'down', watch: 'up' }, t + 15 * MIN).say, [], 'still down: said once');
  assert.deepEqual(beatStep(down.save, up, t + 20 * MIN).say, ['the onscope master session is up (was down)']);
  assert.deepEqual(beatStep(down.save, { master: 'down', watch: 'up' }, t + 10 * MIN + BEAT_DAY_MS).say, ['heartbeat: change watch alive; master down, watch up']);
  assert.deepEqual(beatStep(undefined, { master: 'unknown', watch: 'up' }, t).say, ['the onscope master session is unknown (it could not be read)']);
});

test('beatStep: the watch gone between a wake and its re-arm is not down; gone past the grace it is, once', () => {
  const up = { master: 'up', watch: 'up' };
  const gone = { master: 'up', watch: 'down' };
  const t = 10 * BEAT_DAY_MS;
  let s = beatStep(undefined, up, t).save;
  const brief = beatStep(s, gone, t + 5 * MIN);
  assert.deepEqual(brief.say, []);
  assert.equal(brief.save.watchGoneAt, t + 5 * MIN, 'the grace start is saved though nothing is said');
  assert.deepEqual(beatStep(brief.save, up, t + 10 * MIN).save.watchGoneAt, undefined, 'back: the grace ends');
  s = brief.save;
  s = beatStep(s, gone, t + 5 * MIN + WATCH_GRACE_MS - 1).save;
  assert.equal(s.state.watch, 'up');
  const late = beatStep(s, gone, t + 5 * MIN + WATCH_GRACE_MS);
  assert.deepEqual(late.say, ["the master's broker watch is down (was up)"]);
  assert.deepEqual(beatStep(late.save, gone, t + 5 * MIN + WATCH_GRACE_MS + 5 * MIN).say, [], 'said once');
  // A ps read that failed in the grace keeps its start: gone past the grace from the first down beat is down.
  const blip = beatStep(brief.save, { master: 'up', watch: 'unknown' }, t + 10 * MIN).save;
  assert.equal(blip.watchGoneAt, t + 5 * MIN);
  assert.deepEqual(beatStep(blip, gone, t + 5 * MIN + WATCH_GRACE_MS).say, ["the master's broker watch is down (was unknown)"]);
});

test('repoOf reads the GitHub repo and default branch through the runner; plist runs --beat every 5 minutes', async () => {
  const git = (url, head) => async (argv) => (argv.includes('get-url') ? url : head);
  const calls = [];
  const spy = async (argv) => (calls.push(argv), { exitCode: 0, stdout: argv.includes('get-url') ? 'git@github.com:acme/app.git\n' : 'origin/trunk\n', stderr: '' });
  assert.deepEqual(await repoOf(spy, '/x'), { repo: 'acme/app', branch: 'trunk' });
  assert.deepEqual(calls[0].slice(0, 7), ['git', '-c', 'core.hooksPath=/dev/null', '-c', 'core.fsmonitor=false', '-C', '/x']);
  assert.equal(await repoOf(git({ exitCode: 0, stdout: 'https://gitlab.com/a/b.git\n', stderr: '' }), '/x'), null);
  assert.equal(await repoOf(git({ exitCode: 2, stdout: '', stderr: "error: No such remote 'origin'\n" }), '/x'), null);
  // No origin/HEAD: GitHub's default branch, or a failed read, never a guessed main.
  const noHead = (view) => async (argv) => (argv[0] === 'gh' ? view : argv.includes('get-url') ? { exitCode: 0, stdout: 'https://github.com/acme/app\n', stderr: '' } : { exitCode: 128, stdout: '', stderr: 'not a symbolic ref' });
  assert.deepEqual(await repoOf(noHead({ exitCode: 0, stdout: 'master\n', stderr: '' }), '/x'), { repo: 'acme/app', branch: 'master' });
  assert.deepEqual(await repoOf(noHead({ exitCode: 1, stdout: '', stderr: 'HTTP 401: Bad credentials\n' }), '/x'), { error: 'no origin/HEAD and gh repo view failed (HTTP 401: Bad credentials)' });
  assert.deepEqual(await repoOf(git({ exitCode: 128, stdout: '', stderr: 'fatal: not a git repository\n' }), '/x'), { error: 'fatal: not a git repository' });
  assert.deepEqual(await repoOf(git(undefined), '/x'), { error: 'git did not run or ran past 10 s' });
  const p = plist('/tmp/example/.claude', { PATH: '/tmp/example/bin:/usr/bin', HOME: '/tmp/example' });
  assert.match(p, /<key>EnvironmentVariables<\/key>\s*<dict>\s*<key>PATH<\/key><string>\/tmp\/example\/bin:\/usr\/bin<\/string>\s*<\/dict>/, 'launchd PATH has no claude');
  assert.match(p, /<key>StartInterval<\/key><integer>300<\/integer>/);
});

// #1013: the job found the installed copy and node when it was printed, so a plugin update or brew upgrade left it on a
// removed path. Now both are found at each run, as scripts/morning-report.plist does.
test('plist names no versioned plugin cache or node path, and runs the copy the install record names at run time', () => {
  const config = join(tempDir(), "it's config"); // a quote in the path stays one shell word
  const install = (v) => {
    const root = join(config, 'plugins', 'cache', 'onscope', 'onscope', v);
    mkdirSync(join(root, 'skills', 'master', 'scripts', 'lib'), { recursive: true });
    writeFileSync(join(root, 'skills', 'master', 'scripts', 'lib', 'change-watch.mjs'), `console.log('ran ${v}', process.argv.slice(2).join(' '))\n`);
    writeFileSync(join(config, 'plugins', 'installed_plugins.json'), JSON.stringify({ plugins: { 'onscope@onscope': [{ scope: 'project', installPath: '/tmp/example/elsewhere' }, { scope: 'user', installPath: root }] } }));
  };
  install('9.9.1');
  const p = plist(config, { PATH: '/tmp/example/bin:/usr/bin:/bin' });
  assert.doesNotMatch(p, /\d+\.\d+\.\d+/, 'no version in the job');
  assert.doesNotMatch(p, new RegExp(process.execPath.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')), 'no node path pinned');
  if (process.platform === 'darwin') execFileSync('plutil', ['-lint', '-'], { input: p }); // launchd's own parser (macOS only)
  const sh = /<string>-c<\/string>\s*<string>([^<]*)<\/string>/.exec(p)[1].replaceAll('&gt;', '>').replaceAll('&lt;', '<').replaceAll('&amp;', '&');
  const run = () => execFileSync('/bin/sh', ['-c', sh], { encoding: 'utf8', env: { PATH: `${dirname(process.execPath)}:/usr/bin:/bin` } });
  assert.equal(run(), 'ran 9.9.1 --beat\n');
  install('9.9.2'); // a plugin update: the same job runs the new copy
  assert.equal(run(), 'ran 9.9.2 --beat\n');
  assert.doesNotMatch(p.replace(/<!DOCTYPE[^>]*>/, '').replace(/<!--([\s\S]*?)-->/g, (_, c) => (c.includes('--') ? '<BAD>' : '')), /<BAD>/, 'no -- inside an XML comment');
});

// gemini review of #1014: the job names the script through the install record's path, which may run through a link,
// while node loads the module by its real path; the entry check compared the two as written, so it ran nothing.
test('change-watch.mjs run through a linked folder still runs', () => {
  const link = join(tempDir(), 'link');
  symlinkSync(ROOT, link);
  const out = execFileSync(process.execPath, [join(link, 'skills/master/scripts/lib/change-watch.mjs'), '--plist'], { encoding: 'utf8' });
  assert.match(out, /<key>Label<\/key><string>com\.onscope\.change-watch<\/string>/);
});

// The broker's seen file (code-review on PR #1001): a --once that ends before its first change read lands keeps the
// red key the master already saw, so the next --once does not wake it on that red branch again; a read that landed
// and found it green drops it.
test('broker --watch --once keeps a seen red key its change read has not reached, and drops one a read found green', () => {
  const clone = tempDir();
  const git = (...a) => execFileSync('git', ['-C', clone, ...a], { stdio: 'ignore', env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' } });
  git('init', '-q', '-b', 'main');
  git('remote', 'add', 'origin', 'https://github.com/acme/app.git');
  git('symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/main');
  const once = (ghSleep, saved = ['main-red:acme/app:8']) => {
    const cfg = tempDir();
    const data = join(cfg, 'onscope');
    const bin = join(cfg, 'bin');
    mkdirSync(data, { recursive: true });
    mkdirSync(bin);
    writeFileSync(join(bin, 'gh'), `#!/bin/sh\nsleep ${ghSleep}\necho '[]'\n`);
    chmodSync(join(bin, 'gh'), 0o755);
    writeFileSync(join(data, 'broker.json'), JSON.stringify({ version: 1, repos: [clone] }));
    writeFileSync(join(data, 'workers.json'), JSON.stringify({ version: 1, workers: [] }));
    writeFileSync(join(data, 'watch-seen.json'), JSON.stringify(saved));
    const env = { PATH: `${bin}:${process.env.PATH}`, HOME: cfg, CLAUDE_CONFIG_DIR: cfg, CLAUDE_CODE_SESSION_ID: '2ad12f4c-0000-4000-8000-0000000000ab', ONSCOPE_MASTER: data };
    const r = spawnSync(process.execPath, [join(ROOT, 'scripts', 'broker.mjs'), '--watch', '--once', '--for', '2'], { env, encoding: 'utf8', timeout: 20_000 });
    assert.equal(r.status, 0, r.stderr);
    return JSON.parse(readFileSync(join(data, 'watch-seen.json'), 'utf8'));
  };
  assert.deepEqual(once(5),['main-red:acme/app:8'], 'gh still reading at the end: kept');
  assert.deepEqual(once(0), [], 'gh read green: dropped');
  // #1122: the change watch's failed-read keys are its lines too; dropped before a read lands, the next --once says them again.
  const failed = [`main-read-failed:${clone}`, 'dead-list-failed'];
  assert.deepEqual(once(5, failed), failed, 'failed-read keys a read has not reached: kept');
  // Master review of #1173: "CI did not run" is a red line too; dropped, the next --once says it again.
  assert.deepEqual(once(5, ['main-norun:acme/app:8']), ['main-norun:acme/app:8'], 'a did-not-run key a read has not reached: kept');
});
