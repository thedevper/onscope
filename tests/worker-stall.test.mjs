// #1375: the broker watch names a worker that stopped without a word: a turn cut by an API error, or a long idle with no report.
import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { appendFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { ROOT, tempDir } from './helpers.mjs';
import { messages } from '../scripts/lib/inbox.mjs';
import { workerStallWatch } from '../skills/master/scripts/lib/worker-stall.mjs';

const BROKER = join(ROOT, 'scripts', 'broker.mjs');
const MASTER = '2ad12f4c-0000-4000-8000-00000000c0de';
const SID = 'ccd206e2-0000-4000-8000-0000000000aa';
const MIN = 60_000;

// Rows as Claude Code 2.1.358 writes them (made-up content). The error row's shape is a real one's: a synthetic assistant message.
const said = (text = 'Done for now.') => ({ type: 'assistant', isSidechain: false, message: { role: 'assistant', stop_reason: 'end_turn', content: [{ type: 'text', text }] } });
const calls = { type: 'assistant', isSidechain: false, message: { role: 'assistant', stop_reason: 'tool_use', content: [{ type: 'tool_use', name: 'Bash', input: { command: 'ls' } }] } };
const peer = { type: 'user', isMeta: true, isSidechain: false, origin: { kind: 'peer' }, message: { role: 'user', content: 'Read your inbox.' } };
const cut = (more = {}, text = 'API Error: Connection lost mid-response. The response above may be incomplete.') => ({
  type: 'assistant', isSidechain: false, isApiErrorMessage: true, error: 'server_error', apiError: 'connection_failed',
  message: { role: 'assistant', model: '<synthetic>', stop_reason: 'stop_sequence', content: [{ type: 'text', text }] }, ...more,
});
const LIMIT = cut({ error: 'rate_limit', apiError: 'usage_limit_reached' }, "You've hit your weekly limit · resets 7am (Asia/Bangkok)");
// What follows a turn's end in a real transcript: bookkeeping rows with no timestamp.
const after = [{ type: 'last-prompt' }, { type: 'custom-title' }, { type: 'permission-mode' }];

// One worker, `idle` minutes after its last row. status null: no process of it runs. reports and mail: [minutes ago, more fields].
function worker(last, { idle = 20, status = 'idle', reports = [], mail = [], started = 120, tasks = 0, waiting = 'null', queue, entry = {}, uuid = 'row-1' } = {}) {
  const cfg = join(tempDir(), 'cfg');
  const D = join(cfg, 'onscope');
  const tree = '/work/app/.claude/worktrees/app-fix';
  const proj = join(cfg, 'projects', tree.replace(/[^A-Za-z0-9]/g, '-'));
  for (const d of [proj, join(cfg, 'sessions'), join(cfg, 'jobs', 'ccd206e2'), join(D, 'inbox'), join(D, 'domains', 'app', 'threads')]) mkdirSync(d, { recursive: true });
  const now = Date.now();
  const at = (min) => new Date(now - min * MIN).toISOString();
  const end = (row, min, id) => writeFileSync(join(proj, `${SID}.jsonl`), [{ ...calls, uuid: 'row-0', timestamp: at(min + 1) }, { ...row, uuid: id, timestamp: at(min) }, ...after].map((e) => `${JSON.stringify(e)}\n`).join(''));
  end(last, idle, uuid);
  if (status) writeFileSync(join(cfg, 'sessions', `${process.pid}.json`), JSON.stringify({ pid: process.pid, sessionId: SID, kind: 'bg', name: 'app-fix', cwd: tree, jobId: 'ccd206e2', status }));
  writeFileSync(join(cfg, 'jobs', 'ccd206e2', 'state.json'), JSON.stringify({ inFlight: { tasks, kinds: [] } }));
  writeFileSync(join(D, 'workers.json'), JSON.stringify({ version: 1, workers: [{ name: 'app-fix', kind: 'bg', session: SID, master: MASTER, worktree: tree, thread: 'thread:app-fix', started: at(started), ...entry }] }));
  writeFileSync(join(D, 'broker.json'), JSON.stringify({ version: 1, prWatch: false }));
  writeFileSync(join(D, 'domains', 'app', 'threads', 'app-fix.md'), `---\nid: thread:app-fix\nwaiting_on_owner: ${waiting}\n---\n`);
  const box = (list, from) => list.map(([min, more], i) => `${JSON.stringify({ id: `m-${from}-${i}`, at: at(min), from, text: 'words', ...more })}\n`).join('');
  writeFileSync(join(D, 'inbox', '.master.jsonl'), box(reports, 'app-fix'));
  writeFileSync(join(D, 'inbox', 'app-fix.jsonl'), box(mail, 'onscope-master'));
  if (queue) writeFileSync(join(D, 'start-queue.json'), JSON.stringify({ entries: [{ id: 'q1', name: queue }] }));
  return { cfg, D, end, now, read: (more = {}) => workerStallWatch({ D, configDir: cfg, now: () => now, ...more })() };
}
const keys = (last, o) => worker(last, o).read().map(([k]) => k);
const kind = ([k]) => k.split(':').slice(0, 2).join(':');
const kinds = (last, o) => worker(last, o).read().map(kind);

test('a turn cut by a retryable API error is named within minutes, with the --wake to run', () => {
  const [[key, line], ...rest] = worker(cut(), { idle: 3 }).read();
  assert.deepEqual(rest, []);
  assert.equal(key, 'worker-cut:app-fix:row-1');
  assert.match(line, /^app-fix's turn was cut 3 min ago by an API error \(connection_failed: "API Error: Connection lost mid-response\./);
  assert.match(line, /run worker\.mjs --wake app-fix -- "[^"]*go on from where it stopped[^"]*"$/);
  assert.deepEqual(keys(cut(), { idle: 3, status: null }), ['worker-cut:app-fix:row-1'], 'its process has ended since');
  assert.deepEqual(keys(cut(), { idle: 3, status: 'shell' }), ['worker-cut:app-fix:row-1'], 'a background command does not finish the cut turn');
  assert.deepEqual(keys(cut(), { idle: 3, reports: [[10]] }), ['worker-cut:app-fix:row-1'], 'a report from before the cut does not hide it');
});

test('an error a nudge cannot fix says what it is and names no --wake for now', () => {
  const line = (row) => worker(row, { idle: 3 }).read()[0][1];
  assert.match(line(LIMIT), /stopped at the usage limit .*resets 7am.*: a nudge does nothing before the reset/);
  for (const error of ['authentication_failed', 'oauth_org_not_allowed', 'cloud_credential_error']) assert.match(line(cut({ error, apiError: undefined }, 'Please run /login')), /a login error .*: a nudge fixes nothing.*--respawn-all/, error);
  for (const error of ['billing_error', 'account_on_hold']) assert.match(line(cut({ error, apiError: undefined }, 'Credit balance is too low')), /an account error .*: a nudge fixes nothing/, error);
  for (const error of ['invalid_request', 'model_not_found']) assert.match(line(cut({ error, apiError: undefined }, 'No such model')), /a request error .*: a nudge would likely meet it again/, error);
  assert.match(line(cut({ error: 'rate_limit', apiError: undefined }, 'API Error: 429')), /--wake app-fix/, 'a passing 429 is retryable');
  assert.match(line(cut({ error: 'rate_limit', apiError: 'usage_limit_reached' }, 'API Error: 429')), /stopped at the usage limit/, 'by the kind alone');
  assert.match(line(cut({ error: 'rate_limit', apiError: undefined }, "You've hit your session limit")), /stopped at the usage limit/, 'by the words alone');
});

test('a cut turn that goes on is not named', () => {
  assert.deepEqual(keys(cut(), { idle: 0.5 }), [], 'under a minute old: Claude Code may go on by itself');
  assert.deepEqual(keys(cut(), { idle: 3, status: 'busy' }), []);
  assert.deepEqual(keys(peer, { idle: 3 }), [], 'a message came after it');
  assert.deepEqual(keys({ ...cut(), isSidechain: true }, { idle: 3 }), [], 'a subagent\'s error is its own');
});

test('a worker idle for stallMinutes with no report is named, with the --nudge to run', () => {
  const [[key, line], ...rest] = worker(said()).read();
  assert.deepEqual(rest, []);
  assert.match(key, /^worker-idle:app-fix:\d{4}-/, 'the start it owes a report for');
  assert.match(line, /^app-fix has stood idle for 20 min and sent no report since its start: run worker\.mjs --nudge app-fix$/);
  assert.match(worker(said(), { reports: [[60]], mail: [[40]] }).read()[0][1], /no report since its last message/);
  assert.deepEqual(keys(said(), { reports: [[60]], mail: [[40]] }), ['worker-idle:app-fix:m-onscope-master-0'], 'the message it owes one for');
  assert.deepEqual(keys(said(), { idle: 14 }), []);
  assert.equal(worker(said()).read({ stallMinutes: 30 }).length, 0, 'broker.json stallMinutes');
  assert.deepEqual(kinds(said(), { reports: [[100, { kind: 'plan' }]] }), ['worker-idle:app-fix'], 'the first plan report is no end');
  assert.deepEqual(kinds(said(), { reports: [[100, { kind: 'note' }]] }), ['worker-idle:app-fix'], 'a note long before the stop');
});

test('a worker that is done, waits, asks or runs is never named idle', () => {
  assert.deepEqual(keys(said(), { reports: [[21]] }), [], 'done and reported, waiting for its go');
  assert.deepEqual(keys(said(), { reports: [[90, { kind: 'blocked' }]] }), []);
  assert.deepEqual(keys(said(), { reports: [[22, { kind: 'note' }]] }), [], 'a note as it stopped');
  assert.deepEqual(keys(said(), { reports: [[60]], mail: [[40, { from: 'onscope-pr-watch' }], [40, { kind: 'carry-on' }]] }), [], 'a PR event and the carry-on note ask for no report');
  assert.deepEqual(keys(said(), { waiting: '"[อนุมัติ] push tag? [yes | not yet]"' }), []);
  assert.deepEqual(kinds(said(), { waiting: '"[รีวิว] which name? [a | b]"' }), ['worker-idle:app-fix'], 'a review question holds no work');
  for (const status of ['busy', 'shell', 'waiting']) assert.deepEqual(keys(said(), { status }), [], status);
  assert.deepEqual(keys(said(), { tasks: 1 }), [], 'background work of its own');
  assert.deepEqual(keys(said(), { queue: 'app-fix' }), [], 'its start waits in the queue');
  assert.deepEqual(keys(said(), { entry: { session: null } }), [], 'not started yet');
  for (const kind of ['adopted', 'headless']) assert.deepEqual(keys(cut(), { entry: { kind } }), [], kind);
});

test('a worker whose process ended with no word is named, unless another line of the watch has it', () => {
  assert.deepEqual(kinds(said(), { status: null }), ['worker-idle:app-fix']);
  assert.deepEqual(keys(calls, { status: null }), [], 'died mid-turn: the change watch names it');
  assert.deepEqual(keys(said(), { status: null, mail: [[60]] }), [], 'unread mail: the inbox watch names it');
  assert.deepEqual(keys(cut(), { status: null, mail: [[60]] }), [], 'cut, ended and unread mail: one line, the inbox watch\'s');
  assert.deepEqual(keys(cut(), { mail: [[60]] }), ['worker-cut:app-fix:row-1'], 'its process runs: no line of the inbox watch');
  assert.deepEqual(keys(cut(), { status: null, mail: [[60, { kind: 'carry-on' }]] }), ['worker-cut:app-fix:row-1'], 'the carry-on note is no mail the inbox watch names');
  const w = worker(said(), { status: null });
  assert.deepEqual(w.read({ inboxNames: (name) => name === 'app-fix' }), [], 'its unreported PR: the inbox watch names it');
  assert.deepEqual(worker(said()).read({ inboxNames: () => true }).map(kind), ['worker-idle:app-fix'], 'its process runs: named here');
});

test('an ended worker with a pushed branch that read a newer message and sent no report after it is named', () => {
  const w = worker(said(), { status: null, reports: [[60]], mail: [[40]] });
  appendFileSync(join(w.D, 'inbox', 'app-fix.jsonl'), `${JSON.stringify({ read: 'm-onscope-master-0', at: new Date(w.now).toISOString() })}\n`);
  const dir = pushedTree(w);
  const reg = JSON.parse(readFileSync(join(w.D, 'workers.json'), 'utf8'));
  reg.workers[0].worktree = dir;
  writeFileSync(join(w.D, 'workers.json'), JSON.stringify(reg));
  assert.deepEqual(w.read().map(([k]) => k), ['worker-idle:app-fix:m-onscope-master-0']);
});

test('another worker\'s report in the same box is not this one\'s, and the box is read once a pass', () => {
  const w = worker(said(), { reports: [[21, { from: 'app-other' }]] });
  assert.deepEqual(w.read().map(kind), ['worker-idle:app-fix']);
  const reg = JSON.parse(readFileSync(join(w.D, 'workers.json'), 'utf8'));
  writeFileSync(join(w.D, 'workers.json'), JSON.stringify({ workers: [...reg.workers, { ...reg.workers[0], name: 'app-more', worktree: '/work/app/.claude/worktrees/app-more' }] }));
  let boxes = 0;
  const read = (D, to) => (to === 'master' && boxes++, messages(D, to));
  assert.deepEqual(w.read({ messages: read }).map(kind), ['worker-idle:app-fix', 'worker-idle:app-more']);
  assert.equal(boxes, 1);
});

test('a sessions file of a process that is gone is no session', () => {
  const w = worker(said(), { status: 'busy' });
  assert.deepEqual(w.read(), []);
  const { pid } = spawnSync(process.execPath, ['-e', '']);
  rmSync(join(w.cfg, 'sessions', `${process.pid}.json`));
  writeFileSync(join(w.cfg, 'sessions', `${pid}.json`), JSON.stringify({ pid, sessionId: SID, kind: 'bg', name: 'app-fix', jobId: 'ccd206e2', status: 'busy' }));
  assert.deepEqual(w.read().map(kind), ['worker-idle:app-fix']);
});

test('a half-written session or job file judges no worker by it: its lines stay, and one that stays so is said', () => {
  for (const file of [['sessions', `${process.pid}.json`], ['jobs', 'ccd206e2', 'state.json']]) {
    const w = worker(said(), { tasks: 1 });
    const path = join(w.cfg, ...file);
    const whole = readFileSync(path, 'utf8');
    let t = w.now;
    const watch = workerStallWatch({ D: w.D, configDir: w.cfg, now: () => t });
    const read = () => ((t += MIN), watch().map(([k]) => k));
    assert.deepEqual(read(), []);
    writeFileSync(path, whole.slice(0, 20));
    assert.deepEqual(read(), [], `${file[0]}: no false alarm`);
    assert.deepEqual(read(), ['worker-stall-failed:app-fix'], 'still so a minute later');
    writeFileSync(path, whole);
    assert.deepEqual(read(), []);
  }
  const w = worker(cut(), { idle: 3 });
  let t = w.now;
  const watch = workerStallWatch({ D: w.D, configDir: w.cfg, now: () => t });
  const before = watch();
  writeFileSync(join(w.cfg, 'sessions', `${process.pid}.json`), '{"pid":');
  t += MIN;
  assert.deepEqual(watch(), before, 'the line it had');
});

test('a message just sent to an idle worker names nobody until it has stood unanswered for stallMinutes', () => {
  assert.deepEqual(keys(said(), { reports: [[21]], mail: [[1]] }), [], 'its go came a minute ago');
  assert.deepEqual(keys(said(), { reports: [[60]], mail: [[14]], idle: 50 }), []);
  assert.deepEqual(keys(said(), { reports: [[60]], mail: [[15]], idle: 50 }), ['worker-idle:app-fix:m-onscope-master-0'], 'still owed after the limit');
  assert.deepEqual(keys(said(), { started: 5 }), [], 'started again a moment ago');
});

test('one owed report is one key, whatever turn came after, until the report or a newer message', () => {
  const w = worker(said(), { reports: [[60]], mail: [[40]] });
  const watch = () => workerStallWatch({ D: w.D, configDir: w.cfg, now: () => w.now });
  const [[key]] = watch()();
  w.end(said('Nothing new.'), 16, 'row-2');
  assert.deepEqual(watch()().map(([k]) => k), [key], 'a nudge or a PR event started one more turn');
  assert.equal(watch().owed(key), true);
  assert.equal(watch().owed('worker-idle:app-fix:m-older'), false, 'a newer message is a new line');
  assert.equal(watch().owed('worker-cut:app-fix:row-1'), false);
  assert.equal(watch().owed('worker-idle:app-gone:m-1'), false);
  appendFileSync(join(w.D, 'inbox', '.master.jsonl'), `${JSON.stringify({ id: 'm-new', at: new Date(w.now).toISOString(), from: 'app-fix', text: 'done' })}\n`);
  assert.equal(watch().owed(key), false, 'reported');
  writeFileSync(join(w.D, 'workers.json'), '{');
  assert.equal(watch().owed(key), true, 'a registry that cannot be read forgets nothing said');
});

test('a watch names only the workers it looks after', () => {
  const w = worker(cut(), { idle: 3 });
  assert.deepEqual(w.read({ mine: (x) => x.master !== MASTER }), []);
  assert.equal(w.read({ mine: (x) => x.master === MASTER }).length, 1);
});

test('a worker resumed under a new session id is read by that one', () => {
  const moved = 'ccd206e2-0000-4000-8000-0000000000bb';
  const w = worker(said(), { entry: { session: moved } });
  assert.deepEqual(w.read().map(kind), ['worker-idle:app-fix'], 'found by its name');
  const gone = worker(cut(), { status: null, entry: { session: moved } });
  assert.deepEqual(gone.read(), [], 'no transcript of the id it has');
  writeFileSync(join(gone.D, 'last-live.json'), JSON.stringify([['app-fix', [moved, SID]]]));
  assert.deepEqual(gone.read().map(([k]) => k), ['worker-cut:app-fix:row-1'], 'its last live id');
});

test('each stop is its own line, read at most once a minute, and a failed read is said, never thrown', () => {
  const w = worker(cut(), { idle: 3 });
  let t = w.now;
  const read = workerStallWatch({ D: w.D, configDir: w.cfg, now: () => t });
  assert.equal(read()[0][0], 'worker-cut:app-fix:row-1');
  w.end(cut(), 2, 'row-2');
  assert.equal(read()[0][0], 'worker-cut:app-fix:row-1', 'the last lines in between');
  t += MIN;
  assert.equal(read()[0][0], 'worker-cut:app-fix:row-2');
  const bad = { name: 'bad', kind: 'bg', session: 'x', started: new Date(w.now).toISOString() };
  const reg = JSON.parse(readFileSync(join(w.D, 'workers.json'), 'utf8'));
  mkdirSync(join(w.cfg, 'projects', '-other', 'x.jsonl'), { recursive: true }); // a transcript that cannot be read
  writeFileSync(join(w.D, 'workers.json'), JSON.stringify({ workers: [bad, ...reg.workers] }));
  t += MIN;
  assert.deepEqual(read().map(([k]) => k), ['worker-stall-failed:bad', 'worker-cut:app-fix:row-2'], 'one failed read hides no other worker');
  const own = join(w.cfg, 'projects', '-work-app--claude-worktrees-app-fix', `${SID}.jsonl`);
  const text = readFileSync(own, 'utf8');
  rmSync(own);
  mkdirSync(own);
  t += MIN;
  assert.deepEqual(read().map(([k]) => k), ['worker-stall-failed:bad', 'worker-cut:app-fix:row-2', 'worker-stall-failed:app-fix'], 'a failed read keeps the line the worker had');
  rmSync(own, { recursive: true });
  writeFileSync(own, text);
  t += MIN;
  read();
  writeFileSync(join(w.D, 'workers.json'), '{');
  t += MIN;
  assert.deepEqual(read().map(([k]) => k), ['worker-cut:app-fix:row-2', 'worker-stall-failed']);
  rmSync(join(w.D, 'workers.json'));
  t += MIN;
  assert.deepEqual(read(), [], 'no registry: no workers');
});

// A branch with an upstream that is no GitHub repo, as a worker's pushed worktree: its folder.
function pushedTree(w) {
  const dir = join(w.cfg, '..', 'tree');
  const git = (...a) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...a], { stdio: 'pipe' });
  git('init', '-q', '--bare', `${dir}.git`);
  git('init', '-q', '-b', 'fix/x', dir);
  git('-C', dir, 'commit', '-q', '--allow-empty', '-m', 'x');
  git('-C', dir, 'remote', 'add', 'origin', `${dir}.git`);
  git('-C', dir, 'push', '-q', '-u', 'origin', 'fix/x');
  return dir;
}
// The broker's own watch as a process, run by session `as`.
const watching = (w, secs, as = MASTER, bin = '') => new Promise((res) => {
  const env = { PATH: `${bin && `${bin}:`}/usr/bin:/bin`, HOME: join(w.cfg, '..'), CLAUDE_CONFIG_DIR: w.cfg, CLAUDE_CODE_SESSION_ID: as, CLAUDE_PID: String(process.pid), ...(as === MASTER ? { ONSCOPE_MASTER: w.D } : {}) };
  const child = spawn(process.execPath, [BROKER, '--watch', '--once', '--for', String(secs)], { env });
  let out = '';
  child.stdout.on('data', (d) => (out += d));
  child.stderr.on('data', (d) => (out += d));
  child.on('close', () => res(out));
});

test('broker --watch --once names a cut worker once per stop', async () => {
  const w = worker(cut(), { idle: 3 });
  assert.match(await watching(w, 20), /^app-fix's turn was cut 3 min ago/);
  assert.match(await watching(w, 2), /^onscope broker: watch stopped after 2 s/, 'told once');
  w.end(cut(), 2, 'row-2');
  assert.match(await watching(w, 20), /^app-fix's turn was cut 2 min ago/, 'a new stop');
});

test('broker --watch --once names one owed report once, also when the worker ran again in between', async () => {
  const w = worker(said());
  const session = join(w.cfg, 'sessions', `${process.pid}.json`);
  const idle = readFileSync(session, 'utf8');
  assert.match(await watching(w, 20), /^app-fix has stood idle for 20 min/);
  writeFileSync(session, idle.replace('"idle"', '"busy"'));
  assert.match(await watching(w, 2), /^onscope broker: watch stopped after 2 s/);
  writeFileSync(session, idle);
  w.end(said('Nothing new.'), 16, 'row-2');
  assert.match(await watching(w, 2), /^onscope broker: watch stopped after 2 s/, 'told once');
});

test('broker --watch leaves the workers of a recorded session that runs to it, and has those of one that is gone', async () => {
  const other = '3bd12f4c-0000-4000-8000-00000000c0de';
  const w = worker(cut(), { idle: 3, status: null, entry: { master: other } });
  writeFileSync(join(w.D, 'master-session.json'), JSON.stringify({ sessionId: MASTER }));
  mkdirSync(join(w.D, 'masters'));
  writeFileSync(join(w.D, 'masters', `${other}.json`), JSON.stringify({ session: true, sessionId: other }));
  const live = join(w.cfg, 'sessions', `${process.pid}.json`);
  writeFileSync(live, JSON.stringify({ pid: process.pid, sessionId: other, kind: 'interactive', entrypoint: 'cli', status: 'idle' }));
  assert.match(await watching(w, 2), /^onscope broker: watch stopped after 2 s/, 'its session runs');
  assert.match(await watching(w, 20, other), /^app-fix's turn was cut 3 min ago/, 'its own session\'s watch');
  rmSync(join(w.D, 'watch-seen.json'));
  rmSync(live);
  assert.match(await watching(w, 20), /^app-fix's turn was cut 3 min ago/, 'its session is gone');
  writeFileSync(join(w.D, 'masters', `${MASTER}.json`), JSON.stringify({ session: true, sessionId: MASTER }));
  rmSync(join(w.D, 'watch-seen.json'));
  assert.match(await watching(w, 20), /^app-fix's turn was cut 3 min ago/, 'the one master, whatever record its id has');
  const third = '4bd12f4c-0000-4000-8000-00000000c0de';
  writeFileSync(join(w.D, 'masters', `${third}.json`), JSON.stringify({ session: true, sessionId: third }));
  writeFileSync(live, JSON.stringify({ pid: process.pid, sessionId: third, kind: 'interactive', entrypoint: 'cli', status: 'idle' }));
  assert.match(await watching(w, 2, third), /^onscope broker: watch stopped after 2 s/, 'another recorded session\'s');
});

// A folder with a `claude` that runs `sh`.
function claudeThat(w, sh) {
  const bin = join(w.cfg, '..', 'bin');
  mkdirSync(bin, { recursive: true });
  writeFileSync(join(bin, 'claude'), `#!/bin/sh\n${sh}\n`, { mode: 0o755 });
  return bin;
}

test('broker --watch --once that ends before its first inbox read keeps what was told', async () => {
  const w = worker(cut(), { idle: 3, status: null });
  const reg = JSON.parse(readFileSync(join(w.D, 'workers.json'), 'utf8'));
  reg.workers[0].worktree = pushedTree(w);
  writeFileSync(join(w.D, 'workers.json'), JSON.stringify(reg));
  assert.match(await watching(w, 20), /^app-fix's turn was cut/);
  // A claude that outlasts the watch, then ends with it: the test leaves no process behind (#468).
  const bin = claudeThat(w, 'i=0; while [ $i -lt 100 ] && kill -0 $PPID 2>/dev/null; do sleep 0.1; i=$((i+1)); done');
  assert.match(await watching(w, 1, MASTER, bin), /^onscope broker: watch stopped/);
  const left = () => spawnSync('pgrep', ['-f', join(bin, 'claude')], { encoding: 'utf8' });
  const until = Date.now() + 15_000;
  while (left().status === 0 && Date.now() < until) await new Promise((res) => setTimeout(res, 50));
  assert.equal(left().status, 1, 'its claude has ended');
  assert.deepEqual(JSON.parse(readFileSync(join(w.D, 'watch-seen.json'), 'utf8')), ['worker-cut:app-fix:row-1']);
});

test('broker --watch: an ended worker whose unreported PR the inbox watch names gets that line alone', async () => {
  const w = worker(said(), { status: null });
  const reg = JSON.parse(readFileSync(join(w.D, 'workers.json'), 'utf8'));
  reg.workers[0].worktree = pushedTree(w);
  writeFileSync(join(w.D, 'workers.json'), JSON.stringify(reg));
  const out = await watching(w, 20, MASTER, claudeThat(w, 'echo "[]"'));
  assert.match(out, /^app-fix's session is listed no more with branch fix\/x pushed and no report/);
  assert.doesNotMatch(out, /stood idle/);
});
