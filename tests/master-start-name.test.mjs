import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { contextOf, ROOT, tempDir } from './helpers.mjs';

// #445: only one live session holds the master's name. A master that starts (a fresh restart, a reopen, a resume)
// ends the older master sessions still carrying "onscope-master", so a worker's SendMessage to that name reaches
// the live master alone; any other session with the name is left running and named to the new master.
const NEW = '6f1c2d3e-0000-4000-8000-0000000000bb';
const START = join(ROOT, 'skills', 'master', 'scripts', 'master-start.mjs');
const lstart = (pid) => spawnSync('ps', ['-o', 'lstart=', '-p', String(pid)], { encoding: 'utf8', env: { ...process.env, LC_ALL: 'C', TZ: 'UTC0' } }).stdout.trim().split(/\s+/).join(' ');
// Every fake claude here runs 60 s at most (the STAY relay 60 s after its hook, which it cuts at 120 s), so one done()
// never kills (a run cut off) still goes (#466).
// The hook's own claude: a master-shaped command line; with SELF_ID it writes its own session file first (the
// session it was before a /clear, same process, an older id), as Claude Code does.
const RELAY = `const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
if (process.env.SELF_ID) {
  const procStart = spawnSync('ps', ['-o', 'lstart=', '-p', String(process.pid)], { encoding: 'utf8', env: { ...process.env, LC_ALL: 'C', TZ: 'UTC0' } }).stdout.trim().split(/\\s+/).join(' ');
  fs.writeFileSync(process.env.CLAUDE_CONFIG_DIR + '/sessions/' + process.pid + '.json', JSON.stringify({ pid: process.pid, sessionId: process.env.SELF_ID, kind: 'interactive', name: 'onscope-master', status: 'busy', procStart }));
}
// NEWER_ID: a master session started after this one, in a later second (ps lstart counts whole seconds), as a
// second master starting at the same time would be; its pid goes to newer.pid.
if (process.env.NEWER_ID) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1100);
  const settings = process.argv[process.argv.indexOf('--settings') + 1];
  const p = require('node:child_process').spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60_000)', '--', '--settings', settings, '--name', 'onscope-master'], { stdio: 'ignore', detached: true, argv0: '/opt/fake/bin/claude' });
  p.unref();
  const procStart = spawnSync('ps', ['-o', 'lstart=', '-p', String(p.pid)], { encoding: 'utf8', env: { ...process.env, LC_ALL: 'C', TZ: 'UTC0' } }).stdout.trim().split(/\s+/).join(' ');
  fs.writeFileSync(process.env.CLAUDE_CONFIG_DIR + '/sessions/' + p.pid + '.json', JSON.stringify({ pid: p.pid, sessionId: process.env.NEWER_ID, kind: 'interactive', name: 'onscope-master', status: 'idle', procStart }));
  fs.writeFileSync(process.env.HOME + '/newer.pid', String(p.pid));
}
// STAY: this claude runs on after its hook, as a master does: the hook's output goes to relay.out, and it waits to be killed.
if (process.env.STAY) {
  // A hook that never ends is cut at 120 s, ten times its slowest run seen under load (#905), so the test fails here.
  const r = spawnSync(process.execPath, process.argv.slice(process.argv.indexOf('--') + 1), { stdio: ['inherit', 'pipe', 'inherit'], timeout: 120_000 });
  fs.writeFileSync(process.env.HOME + '/relay.status', JSON.stringify({ status: r.status, signal: r.signal, error: r.error?.code ?? null }));
  fs.writeFileSync(process.env.HOME + '/relay.part', r.stdout ?? '');
  fs.renameSync(process.env.HOME + '/relay.part', process.env.HOME + '/relay.out');
  setTimeout(() => {}, 60_000);
} else {
  const r = spawnSync(process.execPath, process.argv.slice(process.argv.indexOf('--') + 1), { stdio: 'inherit' });
  process.exit(r.status ?? 1);
}
`;

// The signal a process exits by (null when it exits by itself, or never started).
const gone = (p) => once(p, 'exit').then(([, signal]) => signal, () => null);
// The waiter slowed as under heavy load (#537, #538), for NODE_OPTIONS: a file URL, so a clone path with a space works.
const SLOW = `--import=${pathToFileURL(join(ROOT, 'tests', 'fixtures', 'slow-end-when-idle.mjs')).href}`;

function setup() {
  const home = tempDir();
  const cfg = join(home, 'config');
  const data = join(cfg, 'onscope');
  mkdirSync(join(cfg, 'sessions'), { recursive: true });
  mkdirSync(data, { recursive: true });
  const settings = join(data, 'master-settings.json');
  writeFileSync(settings, JSON.stringify({ env: { ONSCOPE_MASTER: data, ONSCOPE_CWD: home } }));
  // cmux's own copy of the master settings, as a master opened in a cmux workspace runs with.
  const copy = join(home, 'cmux-copy.json');
  writeFileSync(copy, JSON.stringify({ env: { ONSCOPE_MASTER: data, ONSCOPE_CWD: home } }));
  const plain = join(home, 'own.json');
  writeFileSync(plain, JSON.stringify({ env: {} }));
  writeFileSync(join(home, 'relay.cjs'), RELAY);
  const kids = [];
  // A live claude-named process whose command line names `file` as its settings and carries the master's name, and its session file.
  const session = async (id, file, { procStart, status = 'idle' } = {}) => {
    const p = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60_000)', '--', '--settings', file, '--name', 'onscope-master'], { stdio: 'ignore', argv0: '/opt/fake/bin/claude' });
    kids.push(p);
    p.gone = gone(p);
    await new Promise((r) => p.once('spawn', r));
    writeFileSync(join(cfg, 'sessions', `${p.pid}.json`), JSON.stringify({ pid: p.pid, sessionId: id, kind: 'interactive', name: 'onscope-master', status: status ?? undefined, startedAt: Date.now(), procStart: procStart ?? lstart(p.pid) }));
    return p;
  };
  const start = (sid, env = {}) => {
    const input = JSON.stringify({ hook_event_name: 'SessionStart', session_id: sid, cwd: home, source: 'startup' });
    const r = spawnSync(process.execPath, [join(home, 'relay.cjs'), '--settings', settings, '--name', 'onscope-master', '--', START], { argv0: '/opt/fake/bin/claude', input, env: { PATH: process.env.PATH, HOME: home, CLAUDE_CONFIG_DIR: cfg, CLAUDE_PLUGIN_ROOT: ROOT, ONSCOPE_MASTER: data, ...env }, cwd: home, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    if (existsSync(join(home, 'newer.pid'))) newer = Number(readFileSync(join(home, 'newer.pid'), 'utf8'));
    return contextOf(r.stdout);
  };
  // The same start, by a claude that runs on after it (STAY): { ctx, claude }, its process killed by done().
  const startLive = async (sid, env = {}) => {
    const input = JSON.stringify({ hook_event_name: 'SessionStart', session_id: sid, cwd: home, source: 'startup' });
    const p = spawn(process.execPath, [join(home, 'relay.cjs'), '--settings', settings, '--name', 'onscope-master', '--', START], { argv0: '/opt/fake/bin/claude', env: { PATH: process.env.PATH, HOME: home, CLAUDE_CONFIG_DIR: cfg, CLAUDE_PLUGIN_ROOT: ROOT, ONSCOPE_MASTER: data, STAY: '1', ...env }, cwd: home, stdio: ['pipe', 'ignore', 'inherit'] });
    kids.push(p);
    p.gone = gone(p);
    p.stdin.end(input);
    // #905: the hook's output, or the relay's end: a 10 s cap here was passed by a hook slowed by load, and the cleanup
    // that followed closed the pipe the hook still wrote to (its EPIPE). The relay cuts a hook that never ends at 120 s.
    const out = join(home, 'relay.out');
    while (!existsSync(out) && alive(p)) await sleep(50);
    // A hook that failed or was cut off gives no context: say so here, not as a later check that reads an empty one.
    assert.deepEqual(JSON.parse(readFileSync(join(home, 'relay.status'), 'utf8')), { status: 0, signal: null, error: null }, 'the hook ended on its own, exit 0');
    return { ctx: contextOf(readFileSync(out, 'utf8')), claude: p };
  };
  const alive = (p) => p.exitCode === null && p.signalCode === null;
  // Ended by a SIGTERM (the hook's or the waiter's), waited for to its exit (#537, #538): a 5 s window here lost the
  // race to the waiter's start and poll under heavy load. A fake claude that is never ended exits by itself after
  // 60 s with no signal, so a miss fails then, never hangs; a waiter more than ~50 s late fails too.
  const ended = async (p) => (await p.gone) === 'SIGTERM';
  // Read when the start returns: tempDir's own after hook removes the folder before done() runs (#466).
  let newer;
  const newerPid = () => newer;
  const running = (pid) => {
    try {
      return process.kill(pid, 0);
    } catch {
      return false;
    }
  };
  const done = () => {
    kids.forEach((p) => alive(p) && p.kill('SIGKILL'));
    if (newer && running(newer)) process.kill(newer, 'SIGKILL');
  };
  // Claude Code rewrites a session's file as its status changes (and on /rename).
  const status = (p, value, more = {}) => {
    const f = join(cfg, 'sessions', `${p.pid}.json`);
    writeFileSync(f, JSON.stringify({ ...JSON.parse(readFileSync(f, 'utf8')), status: value, ...more }));
  };
  // The waiter itself (master-start.mjs --end-when-idle), started on `job` as nameLines starts it: its process.
  const waiter = (job, env = {}) => {
    const p = spawn(process.execPath, [START, '--end-when-idle', JSON.stringify(job)], { stdio: 'ignore', env: { ...process.env, ...env } });
    kids.push(p);
    p.gone = gone(p);
    return p;
  };
  return { home, cfg, data, settings, copy, plain, session, start, startLive, waiter, alive, ended, done, newerPid, running, status };
}

test('a starting master ends the older master sessions that still carry its name, and says so', async (t) => {
  const s = setup();
  t.after(s.done);
  const older = await s.session('aaaa0000-0000-4000-8000-0000000000a1', s.settings);
  // cmux's copy, at a path with a space, as a config folder under "Application Support" gives: ps loses the quoting.
  const spaced = join(s.home, 'cmux settings', 'copy.json');
  mkdirSync(join(s.home, 'cmux settings'));
  writeFileSync(spaced, readFileSync(s.copy));
  const inCmux = await s.session('aaaa0000-0000-4000-8000-0000000000a2', spaced);
  await sleep(1100); // older: started in an earlier second (ps lstart) than this master's own claude
  const ctx = s.start(NEW);
  assert.ok(await s.ended(older), 'the older master (the master settings) ended');
  assert.ok(await s.ended(inCmux), "the older master opened in cmux (cmux's copy of the settings) ended");
  const line = ctx.split('\n').find((l) => l.startsWith('Older master sessions'));
  assert.ok(line, ctx);
  assert.ok(line.includes('aaaa0000-0000-4000-8000-0000000000a1') && line.includes('aaaa0000-0000-4000-8000-0000000000a2'), line);
  assert.match(line, /a worker's message to onscope-master now reaches only this one/);
});

test("a session with the master's name that is not an older master of this onscope is left running and named", async (t) => {
  const s = setup();
  t.after(s.done);
  const own = await s.session('bbbb0000-0000-4000-8000-0000000000b1', s.plain);
  // A pid Claude Code recorded for another process (its start time differs): no live session, never signalled nor named.
  const reused = await s.session('bbbb0000-0000-4000-8000-0000000000b2', s.settings, { procStart: 'Thu Jan  1 00:00:00 1970' });
  await sleep(1100); // both older than this master: only what each one is keeps it running
  const ctx = s.start(NEW);
  await sleep(300);
  assert.ok(s.alive(own) && s.alive(reused), 'none is ended');
  assert.doesNotMatch(ctx, /Older master sessions|bbbb0000-0000-4000-8000-0000000000b2/);
  assert.ok(ctx.split('\n').some((l) => l.includes('bbbb0000-0000-4000-8000-0000000000b1') && /left running/.test(l) && /\/rename/.test(l)), ctx);
});

// #456: an older master that is not idle kept the name, so a worker's report was refused as ambiguous. One on a
// permission prompt or a question (status "waiting") runs no work: ended at once, its conversation kept. One in the
// middle of a turn (busy), or whose status is not written, is never cut off: it is ended once it is idle or waiting.
test('an older master on a prompt is ended at once; a busy one, or one with no status, once its turn ends', async (t) => {
  const s = setup();
  t.after(s.done);
  const waiting = await s.session('ffff0000-0000-4000-8000-0000000000f1', s.settings, { status: 'waiting' });
  const busy = await s.session('ffff0000-0000-4000-8000-0000000000f2', s.settings, { status: 'busy' });
  const unknown = await s.session('ffff0000-0000-4000-8000-0000000000f3', s.settings, { status: null });
  await sleep(1100);
  const { ctx } = await s.startLive(NEW);
  assert.ok(await s.ended(waiting), 'the older master on a prompt ended');
  const lines = ctx.split('\n');
  assert.ok(lines.some((l) => l.startsWith('Older master sessions') && l.includes('ffff0000-0000-4000-8000-0000000000f1')), ctx);
  const later = lines.find((l) => /once (?:its|each) turn ends/.test(l));
  assert.ok(later && later.includes('ffff0000-0000-4000-8000-0000000000f2') && later.includes('ffff0000-0000-4000-8000-0000000000f3'), ctx);
  await sleep(2500);
  assert.ok(s.alive(busy) && s.alive(unknown), 'a turn under way, or a status not written, is never cut off');
  s.status(busy, 'idle');
  s.status(unknown, 'waiting', { waitingFor: 'input needed' });
  assert.ok(await s.ended(busy), 'ended once its turn ended');
  assert.ok(await s.ended(unknown), "ended once it waits for the owner's input");
});

// Master review of #464: a busy master that reaches a permission prompt mid-turn reads "waiting" too; its turn is
// still under way, so the waiter keeps waiting until it waits for the owner's input.
test('a busy older master on a permission prompt mid-turn is not cut off', async (t) => {
  const s = setup();
  t.after(s.done);
  const busy = await s.session('ffff0000-0000-4000-8000-0000000000e1', s.settings, { status: 'busy' });
  await sleep(1100);
  await s.startLive(NEW);
  s.status(busy, 'waiting', { waitingFor: 'permission prompt' });
  await sleep(2500);
  assert.ok(s.alive(busy), 'a permission prompt mid-turn is never cut off');
  s.status(busy, 'waiting', { waitingFor: 'input needed' });
  assert.ok(await s.ended(busy), "ended once it waits for the owner's input");
});

// Master review of #464: isMaster's ps calls take time; a prompt the owner sends meanwhile makes the older master
// busy, and it is left to the waiter, never ended on the status read before them. This ps turns it busy as it runs.
test('an older master that turns busy while it is checked is left to the waiter', async (t) => {
  const s = setup();
  t.after(s.done);
  const older = await s.session('ffff0000-0000-4000-8000-0000000000e2', s.settings, { status: 'idle' });
  const bin = join(s.home, 'bin');
  mkdirSync(bin);
  const file = join(s.cfg, 'sessions', `${older.pid}.json`);
  writeFileSync(join(bin, 'ps'), `#!${process.execPath}
const fs = require('node:fs');
const f = ${JSON.stringify(file)};
if (process.argv.includes('command=') && process.argv.includes(${JSON.stringify(String(older.pid))})) fs.writeFileSync(f, JSON.stringify({ ...JSON.parse(fs.readFileSync(f, 'utf8')), status: 'busy' }));
const r = require('node:child_process').spawnSync('/bin/ps', process.argv.slice(2), { stdio: 'inherit' });
process.exit(r.status ?? 1);
`, { mode: 0o755 });
  await sleep(1100);
  const { ctx } = await s.startLive(NEW, { PATH: `${bin}:${process.env.PATH}` });
  await sleep(1500);
  assert.ok(s.alive(older), 'not ended on the status read before the check');
  assert.ok(ctx.split('\n').some((l) => /once (?:its|each) turn ends/.test(l) && l.includes('ffff0000-0000-4000-8000-0000000000e2')), ctx);
  s.status(older, 'idle');
  assert.ok(await s.ended(older), 'ended by the waiter once its turn ended');
});

// #537, #538: under heavy load the waiter starts late and its ps start check can come back empty (ps cut off at its
// timeout). Here the waiter (only it: tests/fixtures/slow-end-when-idle.mjs) starts 8 s late and its first two start
// checks read nothing; it signals on neither, and still ends the older master once a check reads both starts.
test('a waiter slowed by load still ends a busy older master once its turn ends', async (t) => {
  const s = setup();
  t.after(s.done);
  const cut = join(s.home, 'ps-cut');
  const busy = await s.session('ffff0000-0000-4000-8000-0000000000e9', s.settings, { status: 'busy' });
  await sleep(1100);
  await s.startLive(NEW, { NODE_OPTIONS: SLOW, ONSCOPE_TEST_PS_CUT: cut });
  s.status(busy, 'idle');
  assert.ok(await s.ended(busy), 'ended by the waiter once its turn ended, however late');
  assert.equal(readFileSync(cut, 'utf8'), 'cut\ncut\n', 'never signalled on a start check that read nothing');
});

// Master review of #464: the waiter's own guards, each on its own. `job` is what nameLines hands it; `me` stands for
// the new master's claude.
test('the waiter signals nothing when a pid runs another process than the one recorded, or the new master quit', { timeout: 120_000 }, async (t) => {
  const s = setup();
  t.after(s.done);
  writeFileSync(join(s.data, 'master-session.json'), JSON.stringify({ sessionId: NEW }));
  const job = async (id, status) => {
    const p = await s.session(id, s.settings, { status });
    const me = await s.session(`${id.slice(0, -2)}ff`, s.plain);
    return { p, me, job: { file: join(s.cfg, 'sessions', `${p.pid}.json`), pid: p.pid, procStart: lstart(p.pid), sessionId: id, D: s.data, id: NEW, me: { pid: me.pid, start: lstart(me.pid) } } };
  };
  // Waited for to its exit, as ended() is (#537): a waiter that never stops fails on the test's timeout, never on load.
  const quit = async (w) => (await w.gone, true);
  // as recorded: ended (so each case below fails on its own guard, not on the job)
  const ok = await job('eeee0000-0000-4000-8000-0000000000e1', 'idle');
  assert.ok(await quit(s.waiter(ok.job)), 'the waiter stops');
  assert.ok(await s.ended(ok.p), 'the recorded master, idle: ended');
  // its pid now another process's (the start differs)
  const reused = await job('eeee0000-0000-4000-8000-0000000000e2', 'idle');
  reused.job.procStart = 'Thu Jan  1 00:00:00 1970';
  assert.ok(await quit(s.waiter(reused.job)), 'the waiter stops');
  assert.ok(s.alive(reused.p), 'a pid that runs another process is never signalled');
  // the new master's pid now another process's
  const meReused = await job('eeee0000-0000-4000-8000-0000000000e3', 'idle');
  meReused.job.me.start = 'Thu Jan  1 00:00:00 1970';
  assert.ok(await quit(s.waiter(meReused.job)), 'the waiter stops');
  assert.ok(s.alive(meReused.p), 'not ended for a new master that is gone');
  // the new master quits while the older one is busy: the waiter stops then, not at the older one's next idle
  const busy = await job('eeee0000-0000-4000-8000-0000000000e4', 'busy');
  const w = s.waiter(busy.job);
  await sleep(1500);
  assert.ok(s.alive(w), 'waits while both run');
  busy.me.kill('SIGKILL');
  assert.ok(await quit(w), 'stops once the new master quit');
  assert.ok(s.alive(busy.p), 'the busy master runs on');
  // ps never gives a start (not allowed here, or cut off every time): the waiter gives up after 10 reads in a row,
  // never signalling, and runs no ps a second for 12 h
  const noPs = await job('eeee0000-0000-4000-8000-0000000000e5', 'idle');
  const cut = join(s.home, 'ps-cut-all');
  assert.ok(await quit(s.waiter(noPs.job, { NODE_OPTIONS: SLOW, ONSCOPE_TEST_LATE_MS: '0', ONSCOPE_TEST_PS_CUTS: '1000', ONSCOPE_TEST_PS_CUT: cut })), 'the waiter stops');
  assert.equal(readFileSync(cut, 'utf8'), 'cut\n'.repeat(10), 'ten unreadable starts, then it gave up');
  assert.ok(s.alive(noPs.p), 'never signalled on a start it could not read');
});

// The one waiting to end a busy master stops without signalling it when that master quit or was renamed meanwhile,
// or when its pid is another process's by then.
test('a busy older master renamed meanwhile is left running', async (t) => {
  const s = setup();
  t.after(s.done);
  const busy = await s.session('ffff0000-0000-4000-8000-0000000000f4', s.settings, { status: 'busy' });
  await sleep(1100);
  await s.startLive(NEW);
  s.status(busy, 'idle', { name: 'old-master' });
  await sleep(3000);
  assert.ok(s.alive(busy));
});

// Review of #456: the owner quit the new master and went back to the older one; it is never ended for a master gone.
test('a busy older master is left running when the master that waits on it quits first', async (t) => {
  const s = setup();
  t.after(s.done);
  const busy = await s.session('ffff0000-0000-4000-8000-0000000000f5', s.settings, { status: 'busy' });
  await sleep(1100);
  const { claude } = await s.startLive(NEW);
  claude.kill('SIGKILL');
  await claude.gone;
  s.status(busy, 'idle');
  await sleep(3000);
  assert.ok(s.alive(busy), 'the older master the owner went back to still runs');
});

// Review of #456: a newer master took the data folder; that one leaves its own waiter, so this one ends nothing.
test('a busy older master is left to the newest master once another master starts', async (t) => {
  const s = setup();
  t.after(s.done);
  const busy = await s.session('ffff0000-0000-4000-8000-0000000000f7', s.settings, { status: 'busy' });
  await sleep(1100);
  await s.startLive(NEW);
  const f = join(s.data, 'master-session.json');
  writeFileSync(f, JSON.stringify({ ...JSON.parse(readFileSync(f, 'utf8')), sessionId: 'ffff0000-0000-4000-8000-0000000000f8' }));
  s.status(busy, 'idle');
  await sleep(3000);
  assert.ok(s.alive(busy), 'not ended by the waiter of a master no longer the newest');
});

// Review of #456: Claude Code rewrites the session file in place; one read caught mid-write is read again.
test('a session file read mid-write does not end the wait', async (t) => {
  const s = setup();
  t.after(s.done);
  const busy = await s.session('ffff0000-0000-4000-8000-0000000000f6', s.settings, { status: 'busy' });
  await sleep(1100);
  await s.startLive(NEW);
  const f = join(s.home, 'config', 'sessions', `${busy.pid}.json`);
  const whole = readFileSync(f, 'utf8');
  writeFileSync(f, whole.slice(0, 20));
  await sleep(2500);
  writeFileSync(f, whole);
  s.status(busy, 'idle');
  assert.ok(await s.ended(busy), 'ended once its turn ended, after the torn read');
});

test('the master never ends itself: its own session id, or its own process under an older id (/clear)', async (t) => {
  const s = setup();
  t.after(s.done);
  const same = await s.session(NEW, s.settings); // the same id in another process: not an older master
  const ctx = s.start(NEW, { SELF_ID: 'cccc0000-0000-4000-8000-0000000000c1' });
  await sleep(300);
  assert.ok(s.alive(same));
  assert.doesNotMatch(ctx, /Older master sessions|cccc0000/);
});

test('a background session or one that is no master start ends nothing', async (t) => {
  const s = setup();
  t.after(s.done);
  const older = await s.session('dddd0000-0000-4000-8000-0000000000d1', s.settings);
  const input = JSON.stringify({ hook_event_name: 'SessionStart', session_id: NEW, cwd: '/', source: 'startup' });
  // No --name onscope-master on the command line: not the master's own start.
  const r = spawnSync(process.execPath, [START], { input, env: { PATH: process.env.PATH, CLAUDE_CONFIG_DIR: join(s.settings, '..', '..'), CLAUDE_PLUGIN_ROOT: ROOT, ONSCOPE_MASTER: join(s.settings, '..') }, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  await sleep(300);
  assert.ok(s.alive(older));
});

// Two masters starting together: each sees the other's session file. Only a session started before this master's own
// claude is older, so the one started later is never ended by the earlier one.
test('a master never ends one started after its own claude, so two starting together never end each other', async (t) => {
  const s = setup();
  t.after(s.done);
  const ctx = s.start(NEW, { NEWER_ID: 'eeee0000-0000-4000-8000-0000000000e1' });
  await sleep(300);
  assert.ok(s.running(s.newerPid()), 'the newer master runs');
  assert.doesNotMatch(ctx, /Older master sessions/);
  assert.match(ctx, /eeee0000-0000-4000-8000-0000000000e1.*left running|left running.*eeee0000-0000-4000-8000-0000000000e1/);
});


// #787: Claude Code writes fullscreenAutoDisabled to <config>/.claude.json after two fullscreen problems, and runs every
// later session on the main screen: the master pane then draws inline, cut short, and nothing said why. Master start
// says so in one line when the master settings ask fullscreen.
test('a master whose settings ask fullscreen is told when Claude Code auto-disabled fullscreen, with the key and how to clear it (#787)', () => {
  const home = tempDir();
  const cfg = join(home, 'config');
  const data = join(cfg, 'onscope');
  mkdirSync(data, { recursive: true });
  const run = (settings, claudeJson, source = 'startup') => {
    writeFileSync(join(data, 'master-settings.json'), JSON.stringify({ env: { ONSCOPE_MASTER: data, ONSCOPE_CWD: home }, ...settings }));
    if (claudeJson) writeFileSync(join(cfg, '.claude.json'), JSON.stringify(claudeJson));
    const input = JSON.stringify({ hook_event_name: 'SessionStart', session_id: 'sid-787', cwd: home, source });
    const r = spawnSync(process.execPath, [START], { input, env: { PATH: process.env.PATH, HOME: home, CLAUDE_CONFIG_DIR: cfg, CLAUDE_PLUGIN_ROOT: ROOT, ONSCOPE_MASTER: data }, cwd: home, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    return contextOf(r.stdout);
  };
  const off = { fullscreenAutoDisabled: { version: '9.9.9', at: 0, strikes: 2 } };
  const ctx = run({ tui: 'fullscreen' }, off);
  const line = ctx.split('\n').filter((l) => /fullscreenAutoDisabled/.test(l));
  assert.equal(line.length, 1, ctx.slice(-800));
  assert.match(line[0], /2 strikes/);
  assert.ok(line[0].includes(join(cfg, '.claude.json')), line[0]);
  assert.match(line[0], /inline/);
  assert.match(line[0], /remove .*restart the master/i);
  // Not asked for fullscreen, or the key not there: nothing said.
  assert.doesNotMatch(run({}, off), /fullscreenAutoDisabled/);
  assert.doesNotMatch(run({ tui: 'fullscreen' }, { other: 1 }), /fullscreenAutoDisabled/);
  // Said once per auto-disable: not again for the same `at`, at any start.
  for (const source of ['startup', 'resume', 'compact', 'clear']) assert.doesNotMatch(run({ tui: 'fullscreen' }, off, source), /fullscreenAutoDisabled/, source);
  // A new auto-disable is said at a resumed start too (the master starts with --resume), never at a compaction or /clear.
  for (const source of ['compact', 'clear']) assert.doesNotMatch(run({ tui: 'fullscreen' }, { fullscreenAutoDisabled: { at: 1, strikes: 2 } }, source), /fullscreenAutoDisabled/, source);
  assert.match(run({ tui: 'fullscreen' }, { fullscreenAutoDisabled: { at: 1, strikes: 2 } }, 'resume'), /fullscreenAutoDisabled/);
  assert.doesNotMatch(run({ tui: 'fullscreen' }, { fullscreenAutoDisabled: { at: 1, strikes: 2 } }, 'resume'), /fullscreenAutoDisabled/);
});
