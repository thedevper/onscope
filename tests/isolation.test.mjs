import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { alive, readStarts } from '../scripts/lib/sessions.mjs';
import { endChild, ROOT, run, tempDir } from './helpers.mjs';
import { leftovers, PID_FILE, SWEEP_LOG, sweepStale } from './lib/isolation.mjs';

// One test file run the way npm run test:node runs one: node --import preload --test <file>, from a caller that looks
// like a master (its own HOME, config dir and ONSCOPE_*). The file reports the env it saw and may write a data folder.
function runOne(body, extra = {}) {
  const dir = tempDir();
  const out = join(dir, 'seen.json');
  const file = join(dir, 'one.test.mjs');
  writeFileSync(file, `import { test } from 'node:test';\nimport { readFileSync, writeFileSync, mkdirSync } from 'node:fs';\ntest('one', () => {\n  writeFileSync(${JSON.stringify(out)}, JSON.stringify(process.env));\n  ${body}\n});\n`);
  const home = join(dir, 'home');
  const env = { PATH: process.env.PATH, HOME: home, CLAUDE_CONFIG_DIR: join(home, 'cfg'), ONSCOPE_MASTER: join(home, 'cfg', 'onscope'), ONSCOPE_CWD: home, ONSCOPE_OTHER: 'x', ...extra };
  const res = spawnSync(process.execPath, ['--import', join(ROOT, 'tests/lib/preload.mjs'), '--test', file], { cwd: dir, env, encoding: 'utf8' });
  return { code: res.status, out: res.stdout + res.stderr, seen: existsSync(out) ? JSON.parse(readFileSync(out, 'utf8')) : null, home };
}

test('the preload moves a test run into a throwaway HOME and config dir and drops the caller ONSCOPE_*', () => {
  // #816: the root names its runner's pid, so no sweep removes it while the run lives.
  const r = runOne(`const pid = Number(readFileSync(process.env.HOME + '/run.pid', 'utf8')); if (![process.pid, process.ppid].includes(pid)) throw new Error('run.pid names ' + pid + ', not the runner');`);
  assert.equal(r.code, 0, r.out);
  assert.ok(r.seen, r.out);
  assert.ok(!r.seen.HOME.startsWith(r.home) && /onscope-suite-/.test(r.seen.HOME), r.seen.HOME);
  assert.ok(r.seen.CLAUDE_CONFIG_DIR.startsWith(r.seen.HOME));
  assert.ok(r.seen.ONSCOPE_MASTER.startsWith(r.seen.HOME), 'ONSCOPE_MASTER points at the throwaway data folder');
  assert.equal(r.seen.ONSCOPE_OTHER, undefined);
  assert.ok(!existsSync(r.seen.HOME), 'throwaway HOME removed at exit');
  assert.ok(!existsSync(join(r.home, 'cfg')), 'the caller config dir is never made');
});

test('a run already inside an isolation (its MARK names the HOME in use) keeps that env; a stray MARK does not', () => {
  const inside = runOne('', { ONSCOPE_TEST_ISOLATED: '/somewhere/else' });
  assert.ok(/onscope-suite-/.test(inside.seen.HOME), 'a MARK naming another HOME is ignored');
  const dir = tempDir();
  const nested = spawnSync(process.execPath, ['--import', join(ROOT, 'tests/lib/preload.mjs'), '-e', 'process.stdout.write(process.env.HOME)'], { env: { PATH: process.env.PATH, HOME: dir, ONSCOPE_TEST_ISOLATED: dir }, encoding: 'utf8' });
  assert.equal(nested.stdout, dir);
});

test('the preload fails the run when a test wrote the data folder it was given', () => {
  const r = runOne(`mkdirSync(process.env.CLAUDE_CONFIG_DIR + '/onscope/domains', { recursive: true });`);
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /onscope test isolation: the suite wrote the onscope data folder .*new domains/);
});

// #468: a process a test starts and leaves running fails the run, named, and is ended. Both shapes: the issue's repro
// (a detached, unref'd child that inherits the test's env) and #466's (a clean env holding only PATH and a temp HOME).
for (const [shape, env] of [['an inherited env', ''], ['a clean env with a temp HOME', `env: { PATH: process.env.PATH, HOME: require('node:os').tmpdir() }, `]]) {
  test(`the preload fails the run, naming it, when a test leaves a detached child running (${shape}), and ends it`, () => {
    const pidFile = join(tempDir(), 'child.pid');
    const r = runOne(`const require = process.getBuiltinModule('node:module').createRequire(import.meta.url);
  const c = require('node:child_process').spawn(process.execPath, ['-e', 'setTimeout(() => {}, 300000)', 'leftover-468'], { ${env}detached: true, stdio: 'ignore' });
  c.unref();
  writeFileSync(${JSON.stringify(pidFile)}, String(c.pid));`);
    const pid = Number(readFileSync(pidFile, 'utf8'));
    // A killed leftover is a zombie until launchd or init reaps it, so give that a moment.
    const end = Date.now() + 2000;
    while (alive(pid) && Date.now() < end) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
    const left = alive(pid);
    if (left) process.kill(pid, 'SIGKILL');
    assert.equal(r.code, 1, r.out);
    assert.match(r.out, new RegExp(`still running after it ended \\(now ended\\):\\n(# )?  pid ${pid}: \\S+ -e setTimeout\\(\\(\\) => \\{\\}, 300000\\) leftover-468`));
    assert.equal(left, false, 'the leftover was ended');
  });
}

// #472: a SIGTERM to npm test killed the runner alone; node --test and its test files ran on, reparented, and finish()
// never ran. The runner is started on one slow test file that starts a child in its group and, for SIGTERM, a detached
// one too (which leaves the group, so only finish()'s leftover check ends it), each naming the run's HOME. For SIGINT the
// second child ignores the signal and stays in the group, so the runner's SIGKILL to the group ends it before finish();
// that run leaves nothing behind, so its non-zero exit (130) can only come from the stop itself.
for (const [sig, detached] of [['SIGTERM', true], ['SIGINT', false]]) {
  test(`a ${sig} to the npm test runner stops the whole suite, runs finish() and exits non-zero`, async (t) => {
    let runner;
    t.after(() => runner && endChild(runner, { signal: 'SIGTERM' })); // before tempDir()'s hook: the runner's HOME is that dir
    const dir = tempDir();
    const ready = join(dir, 'ready.json');
    const file = join(dir, 'slow.test.mjs');
    writeFileSync(file, `import { test } from 'node:test';
import { spawn } from 'node:child_process';
import { renameSync, writeFileSync } from 'node:fs';
test('slow', async () => {
  const loop = (detached, code = '') => spawn(process.execPath, ['-e', code + 'setTimeout(() => {}, 300000)', process.env.HOME], { detached, stdio: 'ignore' });
  const kids = [loop(false).pid, ${detached ? 'loop(true).pid' : 'loop(false, "process.on(\'SIGINT\', () => {});").pid'}];
  writeFileSync(${JSON.stringify(ready + '.part')}, JSON.stringify({ home: process.env.HOME, pids: [process.pid, process.ppid, ...kids] }));
  renameSync(${JSON.stringify(ready + '.part')}, ${JSON.stringify(ready)});
  await new Promise((r) => setTimeout(r, 120000));
});
`);
    // TMPDIR keeps the inner run's HOME inside this run's, so this run's own leftover check sees what it leaves.
    const env = { PATH: process.env.PATH, HOME: dir, ...(process.env.TMPDIR && { TMPDIR: process.env.TMPDIR }) };
    runner = spawn(process.execPath, [join(ROOT, 'tests/lib/isolated.mjs'), file], { cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    runner.stdout.on('data', (d) => (out += d));
    runner.stderr.on('data', (d) => (out += d));
    const exited = new Promise((r) => runner.on('exit', (code, signal) => r({ code, signal })));
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    while (!existsSync(ready) && runner.exitCode === null) await wait(50); // the file appears whole: written, then renamed
    assert.ok(existsSync(ready), `the slow test never started:\n${out}`);
    const { home, pids } = JSON.parse(readFileSync(ready, 'utf8'));
    runner.kill(sig);
    const { code, signal } = await exited;
    // The signal itself stopped node --test, not the 5 s SIGKILL fallback.
    assert.doesNotMatch(out, /ended by SIGKILL/, 'node --test ended on the forwarded signal');
    assert.doesNotMatch(out, /stopped from outside/, 'the runner stopped it itself, and says so');
    for (let end = Date.now() + 3000; pids.some(alive) && Date.now() < end; ) await wait(50);
    const left = pids.filter(alive);
    // Command line or environment, read the way the runner's own leftover check reads them (ps -E is BSD-only, #938).
    const named = leftovers([home]);
    for (const pid of left) {
      try {
        process.kill(pid, 'SIGKILL');
      } catch {
        // it ended between the check and the kill
      }
    }
    assert.deepEqual(left, [], `still alive after the runner ended:\n${out}`);
    assert.deepEqual(named, [], 'no process names the run HOME');
    assert.equal(signal, null, 'the runner exits by itself, not killed by the signal');
    if (detached) {
      assert.ok(code !== 0, `non-zero exit, got ${code}:\n${out}`);
      assert.match(out, /still running after it ended \(now ended; the run had already failed: exit 143\)/, 'finish() ran its leftover check');
    } else {
      assert.equal(code, 130, `128 + SIGINT, got ${code}:\n${out}`);
      assert.doesNotMatch(out, /still running after it ended/);
    }
    assert.ok(!existsSync(home), 'finish() removed the run HOME');
  });
}

// #613: a node --test step stopped from outside (a SIGTERM to it alone, not to the runner) exits 1 with no summary, and
// its slow test's detached child is left for finish() to find. The log then ended on the isolation line alone and read
// like a passed run. The runner must say the step was cut, and the isolation line that the run had already failed.
test('a node --test step stopped from outside before its summary is named, and the isolation line says the run had already failed', { timeout: 60_000 }, async (t) => {
  let runner;
  t.after(() => runner && endChild(runner, { signal: 'SIGTERM' })); // before tempDir()'s hook: the runner's HOME is that dir
  const dir = tempDir();
  const ready = join(dir, 'ready.json');
  const file = join(dir, 'cut.test.mjs');
  writeFileSync(file, `import { test } from 'node:test';
import { spawn } from 'node:child_process';
import { renameSync, writeFileSync } from 'node:fs';
test('slow', async () => {
  const kid = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 300000)', process.env.HOME], { detached: true, stdio: 'ignore' });
  writeFileSync(${JSON.stringify(ready + '.part')}, JSON.stringify({ step: process.ppid, kid: kid.pid }));
  renameSync(${JSON.stringify(ready + '.part')}, ${JSON.stringify(ready)});
  await new Promise((r) => setTimeout(r, 120000));
});
`);
  const env = { PATH: process.env.PATH, HOME: dir, ...(process.env.TMPDIR && { TMPDIR: process.env.TMPDIR }) };
  runner = spawn(process.execPath, [join(ROOT, 'tests/lib/isolated.mjs'), file], { cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  runner.stdout.on('data', (d) => (out += d));
  runner.stderr.on('data', (d) => (out += d));
  const exited = once(runner, 'exit');
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  while (!existsSync(ready) && runner.exitCode === null) await wait(50); // the file appears whole: written, then renamed
  assert.ok(existsSync(ready), `the slow test never started:\n${out}`);
  const { step, kid } = JSON.parse(readFileSync(ready, 'utf8'));
  process.kill(step, 'SIGTERM'); // node --test alone
  const [code] = await exited;
  if (alive(kid)) process.kill(kid, 'SIGKILL');
  assert.equal(code, 1, out);
  assert.match(out, /\nnpm test: node --test exited 1 before its summary \(stopped from outside\?\)\n/);
  assert.match(out, /still running after it ended \(now ended; the run had already failed: exit 1\):\n/);
});

// #613: a passing run prints no step line and no "already failed"; a failing run that reached its summary names the
// step and its exit code, without "before its summary".
test('a passing run prints no step line; a failed run with its summary names the step and exit code only', () => {
  const dir = tempDir();
  for (const [name, body, status, line] of [
    ['pass', '', 0, null],
    ['fail', "throw new Error('no');", 1, /\nnpm test: node --test exited 1\n/],
  ]) {
    const file = join(dir, `${name}.test.mjs`);
    writeFileSync(file, `import { test } from 'node:test';\ntest('${name}', () => { ${body} });\n`);
    const r = run('tests/lib/isolated.mjs', { args: [file], cwd: ROOT, env: { HOME: dir, ...(process.env.TMPDIR && { TMPDIR: process.env.TMPDIR }) } });
    const out = r.stdout + r.stderr;
    assert.equal(r.code, status, out);
    if (line) assert.match(r.stderr, line);
    else assert.doesNotMatch(out, /npm test: node/);
    assert.doesNotMatch(out, /before its summary|already failed/);
  }
});

// #613: a failed run whose test also wrote the data folder it was given says, on that isolation line, that the run had
// already failed.
test('a failed run that also wrote the data folder says on that line that the run had already failed', () => {
  const dir = tempDir();
  const file = join(dir, 'writes.test.mjs');
  writeFileSync(file, `import { test } from 'node:test';
import { writeFileSync } from 'node:fs';
test('writes', () => {
  writeFileSync(process.env.CLAUDE_CONFIG_DIR + '/onscope/stray.json', '{}');
  throw new Error('no');
});
`);
  const r = run('tests/lib/isolated.mjs', { args: [file], cwd: ROOT, env: { HOME: dir, ...(process.env.TMPDIR && { TMPDIR: process.env.TMPDIR }) } });
  assert.equal(r.code, 1, r.stdout + r.stderr);
  assert.match(r.stderr, /the suite wrote the onscope data folder it was given \([^)]*\): new stray\.json \(the run had already failed: exit 1\)\n/);
});

// #488: a test file whose process never ends (its test passed, but a child it started still runs on its pipes) once held
// two runs, and their heavy-check slots, for 40+ minutes. Past the run limit the runner stops it as on a SIGTERM.
test('a run still going past its run limit (a test file that never ends) is stopped, names the file, fails and leaves nothing', { timeout: 60_000 }, async (t) => {
  let runner;
  t.after(() => runner && endChild(runner, { signal: 'SIGTERM' })); // before tempDir()'s hook: the runner's HOME is that dir
  const dir = tempDir();
  const file = join(dir, 'stuck.test.mjs');
  const mark = `stuck-488-${process.pid}-${Date.now()}`;
  writeFileSync(file, `import { test } from 'node:test';
import { spawn } from 'node:child_process';
test('passes, but leaves a check running', () => {
  spawn(process.execPath, ['-e', 'setTimeout(() => {}, 300000)', ${JSON.stringify(mark)}], { stdio: 'pipe' });
});
`);
  const env = { PATH: process.env.PATH, HOME: dir, ONSCOPE_TEST_RUN_LIMIT_S: '3', ...(process.env.TMPDIR && { TMPDIR: process.env.TMPDIR }) };
  runner = spawn(process.execPath, [join(ROOT, 'tests/lib/isolated.mjs'), file], { cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  runner.stdout.on('data', (d) => (out += d));
  runner.stderr.on('data', (d) => (out += d));
  const t0 = Date.now();
  const [code] = await once(runner, 'exit');
  assert.ok(Date.now() - t0 < 30000, `the run limit ended it (took ${Date.now() - t0} ms)`);
  assert.equal(code, 143, `stopped as on a SIGTERM, got ${code}:\n${out}`);
  assert.match(out, /npm test: still running after the 3 s run limit; test files still running: \S*\/stuck\.test\.mjs, stopping the suite/);
  const left = () => {
    const ps = spawnSync('ps', ['-A', '-ww', '-o', 'pid=,command='], { encoding: 'utf8' });
    assert.equal(ps.status, 0, ps.stderr);
    return ps.stdout.split('\n').filter((l) => l.includes(mark));
  };
  for (let i = 0; i < 30 && left().length; i++) await new Promise((r) => setTimeout(r, 100));
  assert.deepEqual(left(), [], 'the stuck check was ended');
});

test('a run limit that is not 1..2147483 seconds is ignored, and the run says so', () => {
  const file = join(tempDir(), 'quick.test.mjs');
  writeFileSync(file, "import { test } from 'node:test';\ntest('quick', () => {});\n");
  for (const bad of ['abc', '0', '3000000']) {
    const r = spawnSync(process.execPath, [join(ROOT, 'tests/lib/isolated.mjs'), file], { cwd: ROOT, env: { PATH: process.env.PATH, HOME: join(file, '..'), ONSCOPE_TEST_RUN_LIMIT_S: bad, ...(process.env.TMPDIR && { TMPDIR: process.env.TMPDIR }) }, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.match(r.stderr, new RegExp(`ONSCOPE_TEST_RUN_LIMIT_S="${bad}" ignored \\(not a number of seconds from 1 to 2147483\\); the run limit is 3600 s`));
  }
});

test('a run that ends its children passes the leftover check', () => {
  const r = runOne(`process.getBuiltinModule('node:child_process').spawnSync(process.execPath, ['-e', '0']);`);
  assert.equal(r.code, 0, r.out);
});

// #481: the whole suite waits for a machine-wide heavy-check slot; a run of named files does not. The slots are full
// (limit 1, held by a live process that started at its recorded time), so the full run must say it waits and start
// nothing: no throwaway HOME is made while it waits, and a SIGTERM then ends it at once.
test('npm test waits for a heavy-check slot when they are all held, saying so; a file run does not wait', async (t) => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const holder = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 300000)'], { stdio: 'ignore' });
  let runner;
  // Before tempDir()'s hook: the runner's HOME is that dir. SIGTERM, not SIGKILL: a runner that wrongly started the
  // suite stops all of it on SIGTERM (#472).
  t.after(() => Promise.all([endChild(holder), runner && endChild(runner, { signal: 'SIGTERM' })]));
  const home = tempDir();
  const config = join(home, 'config');
  const tmp = join(home, 'tmp');
  mkdirSync(join(config, 'onscope'), { recursive: true });
  mkdirSync(tmp);
  for (let end = Date.now() + 5000; !readStarts([holder.pid]).get(holder.pid) && Date.now() < end; ) await wait(25);
  const entry = { id: 'h', pid: holder.pid, start: readStarts([holder.pid]).get(holder.pid), label: 'build', cwd: '/w/app', since: new Date().toISOString() };
  writeFileSync(join(config, 'onscope', 'heavy-slots.json'), JSON.stringify({ limit: 1, holders: [entry], waiting: [] }));
  const env = { PATH: process.env.PATH, HOME: home, CLAUDE_CONFIG_DIR: config, TMPDIR: tmp };
  runner = spawn(process.execPath, [join(ROOT, 'tests/lib/isolated.mjs')], { cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  runner.stdout.on('data', (d) => (out += d));
  runner.stderr.on('data', (d) => (out += d));
  const exited = new Promise((r) => runner.on('exit', (code, signal) => r({ code, signal })));
  for (let end = Date.now() + 20000; !/npm test waits/.test(out) && Date.now() < end; ) await wait(25);
  assert.match(out, new RegExp(`heavy-check slots: 1 of 1 in use \\(pid ${holder.pid} build in /w/app, 0 min\\); 0 ahead of you; npm test waits`));
  await wait(500);
  assert.deepEqual(readdirSync(tmp), [], 'nothing started while it waits');
  runner.kill('SIGTERM');
  assert.equal((await exited).signal, 'SIGTERM');
  const file = join(tempDir(), 'one.test.mjs');
  writeFileSync(file, "import { test } from 'node:test';\ntest('one', () => {});\n");
  const one = spawnSync(process.execPath, [join(ROOT, 'tests/lib/isolated.mjs'), file], { cwd: ROOT, env, encoding: 'utf8', timeout: 30000 });
  assert.equal(one.status, 0, one.stdout + one.stderr);
  assert.doesNotMatch(one.stderr, /waits/);
});

// #845: the sweep keeps an old root only while the pid in its run.pid is alive. pid 1 answers kill(pid, 0) with EPERM
// (alive, not ours) and must be kept; an empty, zero or negative pid names no run (0 and -1 would signal a whole group),
// so its root is a leftover. Each removal leaves one line in the sweep log (#816's data, if it happens again).
test('the sweep removes an old root unless its run.pid names a live process, logging each removal', () => {
  const dir = tempDir();
  const old = (Date.now() - 7 * 3600e3) / 1000;
  const roots = { 'onscope-pid1': '1', 'onscope-self': String(process.pid), 'onscope-empty': '', 'onscope-zero': '0', 'onscope-minus': '-1', 'onscope-nopid': null, 'onscope-young': null };
  for (const [name, pid] of Object.entries(roots)) {
    mkdirSync(join(dir, name));
    if (pid !== null) writeFileSync(join(dir, name, PID_FILE), pid);
    if (name !== 'onscope-young') utimesSync(join(dir, name), old, old);
  }
  sweepStale(dir);
  const kept = Object.keys(roots).filter((n) => existsSync(join(dir, n)));
  assert.deepEqual(kept, ['onscope-pid1', 'onscope-self', 'onscope-young']);
  const lines = readFileSync(join(dir, SWEEP_LOG), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.deepEqual(lines.map((l) => [l.root, l.pid, l.failed]).sort(), [['onscope-empty', ''], ['onscope-minus', '-1'], ['onscope-nopid', null], ['onscope-zero', '0']].map(([n, p]) => [join(dir, n), p, undefined]));
  for (const l of lines) {
    assert.equal(l.sweeper, process.pid);
    assert.ok(Math.abs(Date.parse(l.mtime) - old * 1000) < 2000, `the root's own mtime: ${l.mtime}`);
    assert.ok(Math.abs(Date.parse(l.at) - Date.now()) < 60_000 && !Number.isNaN(Date.parse(l.birthtime)), JSON.stringify(l)); // a file system without birth times gives the epoch
  }
});

// A removal that stops part way (a folder it may not empty) still leaves its line, with the error. #943: root removes a
// read-only folder's files all the same, so nothing stops the removal there.
test('a sweep removal that stops part way still logs its line, with the error', { skip: process.getuid?.() === 0 && 'run as root: the folder\'s permission bits do not stop root\'s removal' }, () => {
  const dir = tempDir();
  const old = (Date.now() - 7 * 3600e3) / 1000;
  const stuck = join(dir, 'onscope-stuck', 'ro');
  mkdirSync(stuck, { recursive: true });
  writeFileSync(join(stuck, 'f'), '');
  chmodSync(stuck, 0o500);
  utimesSync(join(dir, 'onscope-stuck'), old, old);
  // Leftovers on both sides of it in the folder still go: one failed removal does not end the sweep.
  for (const n of ['onscope-a', 'onscope-z']) {
    mkdirSync(join(dir, n));
    utimesSync(join(dir, n), old, old);
  }
  try {
    sweepStale(dir);
  } finally {
    chmodSync(stuck, 0o700);
  }
  const lines = readFileSync(join(dir, SWEEP_LOG), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.deepEqual(lines.map((l) => [l.root, l.pid, Boolean(l.failed)]).sort(), [[join(dir, 'onscope-a'), null, false], [join(dir, 'onscope-stuck'), null, true], [join(dir, 'onscope-z'), null, false]]); // EACCES or ENOTEMPTY, by system
  assert.ok(!existsSync(join(dir, 'onscope-a')) && !existsSync(join(dir, 'onscope-z')), 'the sweep went on past the failed removal');
  assert.ok(existsSync(join(stuck, 'f')), 'the removal stopped part way');
});

// #845: a run whose HOME was swept fails on that alone, with nothing left running and no test failed.
test('a run whose own HOME was removed fails on that alone', () => {
  const r = runOne(`process.getBuiltinModule('node:fs').rmSync(process.env.HOME, { recursive: true, force: true });`);
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /this run's HOME \(\S+\) was removed while the run lived/);
  assert.doesNotMatch(r.out, /still running|could not list the processes|wrote the onscope data folder|the run had already failed/, r.out);
});

// The leftover check still runs: a child naming only the resolved spelling of the removed HOME is found and ended, so
// both spellings are taken while the HOME exists. The run's temp dir is a link to a folder of another name, so the
// resolved spelling does not contain the linked one (/private/var/… contains /var/… and would hide the case).
test('a run whose own HOME was removed while it ran says so and names the sweep log', () => {
  const dir = tempDir();
  const pidFile = join(dir, 'child.pid');
  mkdirSync(join(dir, 'real-tmp'));
  symlinkSync(join(dir, 'real-tmp'), join(dir, 'link-tmp'));
  const r = runOne(`const { rmSync, realpathSync } = process.getBuiltinModule('node:fs');
  const c = process.getBuiltinModule('node:child_process').spawn(process.execPath, ['-e', 'setTimeout(() => {}, 300000)', realpathSync.native(process.env.HOME) + '/swept-845'], { env: { PATH: process.env.PATH }, detached: true, stdio: 'ignore' });
  c.unref();
  writeFileSync(${JSON.stringify(pidFile)}, String(c.pid));
  rmSync(process.env.HOME, { recursive: true, force: true });
  mkdirSync(process.env.HOME + '/.cache', { recursive: true }); // a later test made part of it again`, { TMPDIR: join(dir, 'link-tmp') });
  const pid = Number(readFileSync(pidFile, 'utf8'));
  const end = Date.now() + 2000;
  while (alive(pid) && Date.now() < end) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
  const left = alive(pid);
  if (left) process.kill(pid, 'SIGKILL');
  assert.equal(left, false, 'the leftover was ended');
  assert.match(r.out, new RegExp(`pid ${pid}: .*swept-845`));
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /this run's HOME \(\S+link-tmp\/onscope-suite-\S+\) was removed while the run lived; each sweep removal is logged in \S+onscope-sweep\.log/);
  assert.doesNotMatch(r.out, /could not list the processes|wrote the onscope data folder/, 'the removal is the one cause named');
});

// #1201: a green job went red when the last step's rm met a folder a cancelled run's child still wrote to.
test("the workflow's cleanup frees the job's folder name, retries, and leaves a busy folder with a warning", () => {
  const yml = readFileSync(join(ROOT, '.github/workflows/test.yml'), 'utf8');
  const script = /<<'CLEAR'\n([\s\S]*?)\n *CLEAR\n/.exec(yml)[1].replace(/^ {10}/gm, '');
  assert.equal(yml.match(/bash "\$RUNNER_TEMP\/clear\.sh"/g).length, 2, 'the first and the last step');
  const dir = tempDir();
  const tmp = join(dir, 'ci-x');
  writeFileSync(join(dir, 'clear.sh'), script);
  const clear = (env) => spawnSync('bash', ['-e', join(dir, 'clear.sh'), tmp], { encoding: 'utf8', env: { PATH: process.env.PATH, CLEAR_WAIT: '0.05', ...env } });
  assert.deepEqual([clear().status, readdirSync(dir)], [0, ['clear.sh']], 'nothing to clear');
  mkdirSync(join(tmp, 'a', 'b'), { recursive: true });
  assert.deepEqual([clear().status, readdirSync(dir)], [0, ['clear.sh']]);
  // A leftover link that leads nowhere holds the name too.
  symlinkSync(join(dir, 'gone'), tmp);
  assert.deepEqual([clear().status, readdirSync(dir)], [0, ['clear.sh']]);
  // Emptied at the fifth try: no warning.
  mkdirSync(tmp);
  const bin = tempDir();
  writeFileSync(join(bin, 'rm'), `#!/bin/sh\necho x >> '${bin}/tries'\n[ "$(wc -l < '${bin}/tries')" -ge 5 ] && exec /bin/rm "$@"\nexit 1\n`, { mode: 0o755 });
  const late = clear({ PATH: `${bin}:${process.env.PATH}` });
  assert.deepEqual([late.status, late.stdout, readdirSync(dir)], [0, '', ['clear.sh']]);
  // A folder that cannot be emptied stands for one still written to: the name is free, the job goes on.
  mkdirSync(join(tmp, 'busy'), { recursive: true });
  writeFileSync(join(tmp, 'busy', 'f'), '');
  chmodSync(join(tmp, 'busy'), 0o500);
  const r = clear();
  for (const d of readdirSync(dir)) if (d.startsWith('ci-x')) chmodSync(join(dir, d, 'busy'), 0o700);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /^::warning::.*ci-x\.old\.\S+ is still in use/m);
  assert.equal(existsSync(tmp), false);
  assert.deepEqual([clear().status, readdirSync(dir)], [0, ['clear.sh']], 'the next run clears it');
});
