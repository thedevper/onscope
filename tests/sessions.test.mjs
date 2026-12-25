// scripts/lib/sessions.mjs: one reader of Claude Code's live sessions, one pid rule and who holds a thread, on
// real-shape session files (tests/fixtures/real, Claude Code 2.1.319).
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { tempDir } from './helpers.mjs';
import { alive, liveSessions, threadHolder } from '../scripts/lib/sessions.mjs';
import { gone } from '../scripts/lib/lock.mjs';
import { psStartArgv } from '../scripts/lib/proc.mjs';
import { default as interactive } from './fixtures/real/session-interactive.ts';
import { default as bg } from './fixtures/real/session-bg.ts';

// A process of the system's own, which a user may not signal: init, or on Windows the process named System.
const SYSTEM = process.platform === 'win32' ? 4 : 1;
const endedPid = () => Number(execFileSync(process.execPath, ['-e', 'process.stdout.write(String(process.pid))'], { encoding: 'utf8' }));

test('alive: a running pid or EPERM (another user\'s process) is alive; an ended, out-of-range or non-positive pid is not', () => {
  assert.equal(alive(process.pid), true);
  assert.equal(alive(SYSTEM), true, 'the system\'s own process: kill(pid, 0) is EPERM for a user, alive');
  assert.equal(alive(endedPid()), false);
  for (const pid of [0, -1, 1.5, NaN, '123', undefined, 2 ** 31, Number.MAX_SAFE_INTEGER]) assert.equal(alive(pid), false, String(pid));
  // lock.mjs reads its holder by the same rule.
  assert.deepEqual([gone(`${process.pid} n`), gone(`${SYSTEM} n`), gone(`${endedPid()} n`), gone('0 n'), gone('x')], [false, false, true, true, true]);
});

test('liveSessions on a real-shape sessions folder: live, EPERM and unstamped sessions count; ended, reused and broken files do not', () => {
  const cfg = tempDir();
  const sessions = join(cfg, 'sessions');
  mkdirSync(sessions);
  const kid = spawn('sleep', ['30'], { stdio: 'ignore' });
  const old = spawn('sleep', ['30'], { stdio: 'ignore' });
  try {
    // Each file records its own process's start (procStart, as Claude Code writes it), but one: a file left by a
    // session whose pid was given out again since records another start, and is no live session (#455 card).
    const startOf = (pid) => execFileSync('/bin/ps', ['-o', 'lstart=', '-p', String(pid)], { encoding: 'utf8', env: { TZ: 'UTC0', LC_ALL: 'C' } }).trim();
    const put = (s, pid, sessionId, procStart = startOf(pid)) => writeFileSync(join(sessions, `${pid}.json`), JSON.stringify({ ...s, pid, sessionId, procStart, messagingSocketPath: `/tmp/cc-socks/${pid}.sock` }));
    put(interactive, kid.pid, 'live-interactive');
    put(bg, process.pid, 'live-bg');
    put(bg, 1, 'eperm-bg'); // runs, under root
    const ended = endedPid();
    put(interactive, ended, 'ended', interactive.procStart);
    put(interactive, old.pid, 'reused', 'Fri Nov  6 06:49:03 2026'); // its pid now another program's
    const { procStart, ...unstamped } = bg; // a file with no procStart cannot tell a reused pid: counted by its pid
    writeFileSync(join(sessions, `${process.ppid}.json`), JSON.stringify({ ...unstamped, pid: process.ppid, sessionId: 'no-start', messagingSocketPath: `/tmp/cc-socks/${process.ppid}.sock` }));
    writeFileSync(join(sessions, '7.json'), '{"pid": 7, "sess'); // cut off mid-write
    writeFileSync(join(sessions, 'notes.txt'), 'not a session');
    // The rule when ps answers: ps gets all the time it needs (#664: on a loaded runner ps ran past its
    // 5 s, and a start not read counts by pid, as the next test pins).
    const lib = liveSessions(cfg, { timeout: 120e3 }).map((s) => s.sessionId);
    assert.deepEqual(new Set(lib), new Set(['live-interactive', 'live-bg', 'eperm-bg', 'no-start']));

  } finally {
    kid.kill();
    old.kill();
  }
});

// #664: a start ps does not give in time counts by pid, a reused one too: the safe side for the callers (a live
// session hidden from them would lose its worktree or thread), and 5 s fits their 10 s hooks and pane calls.
test('liveSessions: a ps past its timeout counts every file by pid, a reused one too; one that answers leaves it out', () => {
  const cfg = tempDir();
  mkdirSync(join(cfg, 'sessions'));
  const kid = spawn('sleep', ['30'], { stdio: 'ignore' });
  const old = spawn('sleep', ['30'], { stdio: 'ignore' });
  try {
    const start = execFileSync('/bin/ps', ['-o', 'lstart=', '-p', String(kid.pid)], { encoding: 'utf8', env: { TZ: 'UTC0', LC_ALL: 'C' } }).trim();
    const put = (pid, sessionId, procStart) => writeFileSync(join(cfg, 'sessions', `${pid}.json`), JSON.stringify({ ...bg, pid, sessionId, procStart }));
    put(kid.pid, 'live', start);
    put(old.pid, 'reused', 'Fri Nov  6 06:49:03 2026');
    // The real ps, answering only after 2 s.
    const slow = (pids) => ['/bin/sh', '-c', 'sleep 2; exec "$@"', 'sh', ...psStartArgv(pids)];
    const ids = (o) => liveSessions(cfg, o).map((s) => s.sessionId).sort();
    assert.deepEqual(ids({ argv: slow, timeout: 200 }), ['live', 'reused'], 'ps cut off: counted by pid');
    assert.deepEqual(ids({ argv: slow, timeout: 120e3 }), ['live'], 'ps answered: the reused pid is left out');
  } finally {
    kid.kill();
    old.kill();
  }
});

// Windows has no ps: a running session is never hidden there, and an ended one still is.
test('liveSessions with no ps at all: a running pid counts, an ended one does not', () => {
  const cfg = tempDir();
  mkdirSync(join(cfg, 'sessions'));
  for (const [pid, sessionId] of [[process.pid, 'live'], [endedPid(), 'ended']]) writeFileSync(join(cfg, 'sessions', `${pid}.json`), JSON.stringify({ ...bg, pid, sessionId }));
  assert.deepEqual(liveSessions(cfg, { argv: () => ['onscope-no-such-ps'] }).map((s) => s.sessionId), ['live']);
});

test('threadHolder: a worker while its session runs (by id only), a bg one until closed, an unbound one while its start or job runs, else the live owner', () => {
  const cfg = tempDir();
  const tree = join(cfg, 'tree');
  mkdirSync(tree);
  // The owner's own session, opened by hand in the worker's worktree, and the live map owner.
  const hand = { ...interactive, sessionId: 'hand-id', cwd: tree };
  let sessions = [hand, { ...bg, sessionId: 'owner-id' }];
  const live = () => sessions;
  const w = { name: 'w', kind: 'interactive', session: 'old-id', worktree: tree, thread: 'thread:t', started: new Date().toISOString() };
  const holder = (workers, more = {}) => threadHolder('thread:t', { workers, live, isOwner: (s) => s.sessionId === 'owner-id', ...more });
  // 2026-11-06 (master review of #62): a session opened by hand in a worker's worktree is not that worker.
  assert.equal(holder([w]).session.sessionId, 'owner-id', 'its session ended; a hand session in its worktree holds nothing for it');
  assert.equal(holder([{ ...w, session: 'hand-id' }]).worker.name, 'w', 'its bound session runs');
  assert.equal(holder([{ ...w, kind: 'bg', worktree: undefined }]).worker.kind, 'bg', 'bg until closed');
  assert.equal(holder([{ ...w, session: 'hand-id', thread: 't' }]).worker.name, 'w', 'a bare thread name is the same thread');
  assert.equal(holder([{ ...w, session: 'hand-id' }], { except: (x) => x.name === 'w' }).session.sessionId, 'owner-id', 'the caller left out: the live owner');

  // Session null (its start never bound one): it holds while its start runs or a job of its name started since runs.
  const unbound = { ...w, kind: 'bg', session: null };
  const hourAgo = new Date(Date.now() - 3600e3).toISOString();
  assert.equal(holder([{ ...unbound, starter: process.pid }]).worker.session, null, 'start under way: its process runs');
  assert.equal(holder([unbound]).worker.session, null, 'start under way: an entry from before `starter`, just started');
  assert.equal(holder([{ ...unbound, starter: endedPid() }]).session.sessionId, 'owner-id', 'its start ended and no job of it runs');
  assert.equal(holder([{ ...unbound, starter: process.pid, started: hourAgo }]).session.sessionId, 'owner-id', 'started an hour ago: no start lasts that long (pid reuse)');
  assert.equal(holder([{ ...unbound, started: 'not a time' }]).session.sessionId, 'owner-id', 'an unreadable start time is no start under way');
  assert.equal(holder([{ ...unbound, started: new Date(Date.now() + 864e5).toISOString() }]).session.sessionId, 'owner-id', 'nor is one a day ahead');
  // Its job runs unbound (the start was killed after claude --bg started it): still a live worker on the thread.
  const job = { ...bg, sessionId: 'job-id', name: 'w', startedAt: Date.now() };
  sessions = [job, { ...bg, sessionId: 'owner-id' }];
  assert.equal(holder([{ ...unbound, starter: endedPid() }]).worker.name, 'w', 'its job runs');
  assert.equal(holder([{ ...unbound, starter: endedPid(), name: 'other' }]).session.sessionId, 'owner-id', 'a job of another name is not its job');
  sessions = [{ ...job, startedAt: Date.now() - 7200e3 }, { ...bg, sessionId: 'owner-id' }];
  assert.equal(holder([{ ...unbound, starter: endedPid(), started: hourAgo }]).session.sessionId, 'owner-id', 'a session of its name started before it is not its job');
  sessions = [{ ...job, kind: 'interactive' }, { ...bg, sessionId: 'owner-id' }];
  assert.equal(holder([{ ...unbound, starter: endedPid() }]).session.sessionId, 'owner-id', 'only a background session is a job');
  assert.equal(threadHolder('thread:t', { workers: 'bad', live: () => [] }), undefined, 'an unreadable registry counts as none');
});
