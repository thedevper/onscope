// scripts/lib/sessions.mjs: one reader of Claude Code's live sessions, one pid rule and who holds a thread, on
// real-shape session files (tests/fixtures/real, Claude Code 2.1.319). peer-guard.mjs keeps its own copy by design
// (copied to the data folder, node modules only), so it is held to the lib here on the same folder.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { copyFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { ROOT, tempDir } from './helpers.mjs';
import { alive, liveSessions, threadHolder } from '../scripts/lib/sessions.mjs';
import { gone } from '../scripts/lib/lock.mjs';
import { default as interactive } from './fixtures/real/session-interactive.ts';
import { default as bg } from './fixtures/real/session-bg.ts';

const endedPid = () => Number(execFileSync(process.execPath, ['-e', 'process.stdout.write(String(process.pid))'], { encoding: 'utf8' }));

test('alive: a running pid or EPERM (another user\'s process) is alive; an ended, out-of-range or non-positive pid is not', () => {
  assert.equal(alive(process.pid), true);
  assert.equal(alive(1), true, 'pid 1 runs as root: kill(1, 0) is EPERM for a user, alive');
  assert.equal(alive(endedPid()), false);
  for (const pid of [0, -1, 1.5, NaN, '123', undefined, 2 ** 31, Number.MAX_SAFE_INTEGER]) assert.equal(alive(pid), false, String(pid));
  // lock.mjs reads its holder by the same rule.
  assert.deepEqual([gone(`${process.pid} n`), gone('1 n'), gone(`${endedPid()} n`), gone('0 n'), gone('x')], [false, false, true, true, true]);
});

test('liveSessions and peer-guard\'s copy agree on a real-shape sessions folder', async () => {
  const cfg = tempDir();
  const sessions = join(cfg, 'sessions');
  mkdirSync(sessions);
  const kid = spawn('sleep', ['30'], { stdio: 'ignore' });
  try {
    const put = (s, pid, sessionId) => writeFileSync(join(sessions, `${pid}.json`), JSON.stringify({ ...s, pid, sessionId, messagingSocketPath: `/tmp/cc-socks/${pid}.sock` }));
    put(interactive, kid.pid, 'live-interactive');
    put(bg, process.pid, 'live-bg');
    put(bg, 1, 'eperm-bg'); // runs, under root
    const ended = endedPid();
    put(interactive, ended, 'ended');
    writeFileSync(join(sessions, '7.json'), '{"pid": 7, "sess'); // cut off mid-write
    writeFileSync(join(sessions, 'notes.txt'), 'not a session');
    const lib = liveSessions(cfg).map((s) => s.sessionId);
    assert.deepEqual(new Set(lib), new Set(['live-interactive', 'live-bg', 'eperm-bg']));

    // peer-guard as a start installs it: <config>/onscope/peer-guard.mjs, its config folder the parent.
    mkdirSync(join(cfg, 'onscope'));
    copyFileSync(join(ROOT, 'scripts', 'peer-guard.mjs'), join(cfg, 'onscope', 'peer-guard.mjs'));
    writeFileSync(join(cfg, 'onscope', 'master-settings.json'), JSON.stringify({ env: { ONSCOPE_CWD: cfg } }));
    const { fromMaster } = await import(pathToFileURL(join(cfg, 'onscope', 'peer-guard.mjs')).href);
    const guardSees = (pid) => !/no live session has the address/.test(fromMaster(`uds:/tmp/cc-socks/${pid}.sock`, { master: 'm' }).why);
    const files = { 'live-interactive': kid.pid, 'live-bg': process.pid, 'eperm-bg': 1, ended };
    for (const [id, pid] of Object.entries(files)) assert.equal(guardSees(pid), lib.includes(id), id);
  } finally {
    kid.kill();
  }
});

test('threadHolder: an unbound worker, a bg one, one resumed in its worktree, else the live owner', () => {
  const cfg = tempDir();
  const tree = join(cfg, 'tree');
  mkdirSync(tree);
  const live = () => [{ ...interactive, sessionId: 'new-id', cwd: tree }, { ...bg, sessionId: 'owner-id' }];
  const w = { name: 'w', kind: 'interactive', session: 'old-id', worktree: tree, thread: 'thread:t' };
  const holder = (workers, more = {}) => threadHolder('thread:t', { workers, live, isOwner: (s) => s.sessionId === 'owner-id', ...more });
  assert.equal(holder([w]).worker, w, 'resumed under a new id, found by its worktree');
  assert.equal(holder([{ ...w, session: null }]).worker.session, null, 'start under way');
  assert.equal(holder([{ ...w, kind: 'bg', worktree: undefined }]).worker.kind, 'bg', 'bg until closed');
  assert.equal(holder([{ ...w, thread: 't' }]).worker.name, 'w', 'a bare thread name is the same thread');
  assert.equal(holder([w], { except: (x) => x.name === 'w' }).session.sessionId, 'owner-id', 'the caller left out: the live owner');
  assert.equal(holder([{ ...w, worktree: join(cfg, 'other') }]).session.sessionId, 'owner-id', 'its session ended and nothing runs in its worktree');
  assert.equal(threadHolder('thread:t', { workers: 'bad', live: () => [] }), undefined, 'an unreadable registry counts as none');
});
