import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { contextOf, ROOT, tempDir } from './helpers.mjs';

// #445: only one live session holds the master's name. A master that starts (a fresh restart, a reopen, a resume)
// ends the older master sessions still carrying "onscope-master", so a worker's SendMessage to that name reaches
// the live master alone; any other session with the name is left running and named to the new master.
const NEW = '6f1c2d3e-0000-4000-8000-0000000000bb';
const START = join(ROOT, 'skills', 'master', 'scripts', 'master-start.mjs');
const lstart = (pid) => spawnSync('ps', ['-o', 'lstart=', '-p', String(pid)], { encoding: 'utf8', env: { ...process.env, LC_ALL: 'C', TZ: 'UTC0' } }).stdout.trim().split(/\s+/).join(' ');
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
  const p = require('node:child_process').spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)', '--', '--settings', settings, '--name', 'onscope-master'], { stdio: 'ignore', detached: true, argv0: '/opt/fake/bin/claude' });
  p.unref();
  const procStart = spawnSync('ps', ['-o', 'lstart=', '-p', String(p.pid)], { encoding: 'utf8', env: { ...process.env, LC_ALL: 'C', TZ: 'UTC0' } }).stdout.trim().split(/\s+/).join(' ');
  fs.writeFileSync(process.env.CLAUDE_CONFIG_DIR + '/sessions/' + p.pid + '.json', JSON.stringify({ pid: p.pid, sessionId: process.env.NEWER_ID, kind: 'interactive', name: 'onscope-master', status: 'idle', procStart }));
  fs.writeFileSync(process.env.HOME + '/newer.pid', String(p.pid));
}
const r = spawnSync(process.execPath, process.argv.slice(process.argv.indexOf('--') + 1), { stdio: 'inherit' });
process.exit(r.status ?? 1);
`;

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
    const p = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)', '--', '--settings', file, '--name', 'onscope-master'], { stdio: 'ignore', argv0: '/opt/fake/bin/claude' });
    kids.push(p);
    p.gone = new Promise((r) => p.once('exit', r));
    await new Promise((r) => p.once('spawn', r));
    writeFileSync(join(cfg, 'sessions', `${p.pid}.json`), JSON.stringify({ pid: p.pid, sessionId: id, kind: 'interactive', name: 'onscope-master', status: status ?? undefined, startedAt: Date.now(), procStart: procStart ?? lstart(p.pid) }));
    return p;
  };
  const start = (sid, env = {}) => {
    const input = JSON.stringify({ hook_event_name: 'SessionStart', session_id: sid, cwd: home, source: 'startup' });
    const r = spawnSync(process.execPath, [join(home, 'relay.cjs'), '--settings', settings, '--name', 'onscope-master', '--', START], { argv0: '/opt/fake/bin/claude', input, env: { PATH: process.env.PATH, HOME: home, CLAUDE_CONFIG_DIR: cfg, CLAUDE_PLUGIN_ROOT: ROOT, ONSCOPE_MASTER: data, ...env }, cwd: home, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    return contextOf(r.stdout);
  };
  const alive = (p) => p.exitCode === null && p.signalCode === null;
  const ended = (p) => Promise.race([p.gone.then(() => true), sleep(5000).then(() => false)]);
  const newerPid = () => Number(readFileSync(join(home, 'newer.pid'), 'utf8'));
  const running = (pid) => {
    try {
      return process.kill(pid, 0);
    } catch {
      return false;
    }
  };
  const done = () => {
    kids.forEach((p) => alive(p) && p.kill('SIGKILL'));
    if (existsSync(join(home, 'newer.pid')) && running(newerPid())) process.kill(newerPid(), 'SIGKILL');
  };
  return { home, settings, copy, plain, session, start, alive, ended, done, newerPid, running };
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
  // A pid Claude Code recorded for another process (its start time differs): never signalled.
  const reused = await s.session('bbbb0000-0000-4000-8000-0000000000b2', s.settings, { procStart: 'Thu Jan  1 00:00:00 1970' });
  // An older master in the middle of a turn: never cut off.
  const busy = await s.session('bbbb0000-0000-4000-8000-0000000000b3', s.settings, { status: 'busy' });
  // One on a permission prompt or a question (Claude Code writes status "waiting"), and one whose status is not
  // written: the owner may be about to answer it, so only a plainly idle one is ended.
  const waiting = await s.session('bbbb0000-0000-4000-8000-0000000000b4', s.settings, { status: 'waiting' });
  const unknown = await s.session('bbbb0000-0000-4000-8000-0000000000b5', s.settings, { status: null });
  await sleep(1100); // all older than this master: only what each one is keeps it running
  const ctx = s.start(NEW);
  await sleep(300);
  assert.ok(s.alive(own) && s.alive(reused) && s.alive(busy) && s.alive(waiting) && s.alive(unknown), 'none is ended');
  assert.doesNotMatch(ctx, /Older master sessions/);
  for (const id of ['bbbb0000-0000-4000-8000-0000000000b1', 'bbbb0000-0000-4000-8000-0000000000b2', 'bbbb0000-0000-4000-8000-0000000000b3', 'bbbb0000-0000-4000-8000-0000000000b4', 'bbbb0000-0000-4000-8000-0000000000b5']) {
    assert.ok(ctx.split('\n').some((l) => l.includes(id) && /left running/.test(l) && /\/rename/.test(l)), `${id} named: ${ctx}`);
  }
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

