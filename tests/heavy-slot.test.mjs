import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, linkSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test as nodeTest } from 'node:test';
import { renameOver } from '../scripts/lib/io.mjs';
import { withLock } from '../scripts/lib/lock.mjs';
import { alive, readStarts } from '../scripts/lib/sessions.mjs';
import { endChild, ROOT, tempDir } from './helpers.mjs';
import { uncollected } from './lib/uncollected.mjs';

const LIB = join(ROOT, 'scripts/lib/heavy-slot.mjs');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
// A test that never settles fails at its timeout instead of holding the suite (#488).
const test = (name, fn) => nodeTest(name, { timeout: 60_000 }, fn);

// #488: a test's checks end, and are seen to end, before its temp dir is removed. A live check rewrites
// heavy-slots.json there, so the removal failed (ENOTEMPTY), and a failed after hook skipped the hooks after it: the
// check was never killed and kept this file's process, and the suite's heavy-check slot, alive for 40+ minutes.

// Each test has its own config dir, so its slots are its own and never the machine's.
function machine(t) {
  const kids = [];
  t.after(() => Promise.all(kids.map(endChild))); // before tempDir()'s hook, so it runs first
  const config = join(tempDir(), 'config');
  // The memory floor off (#1133): these tests count slots, and the machine's free memory is not theirs to set; the
  // floor's own tests set it back on and feed takeSlot the free memory they want.
  const env = { PATH: process.env.PATH, HOME: join(config, '..'), CLAUDE_CONFIG_DIR: config, ONSCOPE_HEAVY_FLOOR: '0' };
  // A check that takes a slot, prints "held" once it has one and holds it until it is sent "release" (or killed).
  // `opts` is more of takeSlot's options, as code (e.g. "freePct: () => 5").
  const check = (label, extra = {}, opts = '') => {
    const code = `const m = await import(${JSON.stringify(LIB)});
const release = await m.takeSlot({ label: ${JSON.stringify(label)}, cwd: '/w/${label}', pollMs: 50, ${opts} });
console.log('held');
process.stdin.on('data', () => { release(); console.log('released'); process.exit(0); });`;
    const k = spawn(process.execPath, ['--input-type=module', '-e', code], { env: { ...env, ...extra }, stdio: ['pipe', 'pipe', 'pipe'] });
    k.out = '';
    k.stdout.on('data', (d) => (k.out += d));
    k.stderr.on('data', (d) => (k.out += d));
    kids.push(k);
    return k;
  };
  const cli = (...args) => spawnSync(process.execPath, [LIB, ...args], { env, encoding: 'utf8' });
  // `heavy-slot.mjs run …` as a worker starts it, left running; its output gathers in .out.
  const run = (args, extra = {}, opts = {}) => {
    const k = spawn(process.execPath, [LIB, 'run', ...args], { env: { ...env, ...extra }, stdio: ['ignore', 'pipe', 'pipe'], ...opts });
    k.out = '';
    k.stdout.on('data', (d) => (k.out += d));
    k.stderr.on('data', (d) => (k.out += d));
    k.done = new Promise((res) => k.on('exit', (code) => res(code)));
    kids.push(k);
    return k;
  };
  const file = join(config, 'onscope', 'heavy-slots.json');
  // Writes the slot file as given (an object as JSON, a string as is, a function: the new state from the one in the
  // file). Under the library's lock, so no check's own write lands between, and by rename, so a check's look never
  // reads it half written (#1408).
  const seed = (st) =>
    withLock(file, () => {
      const next = typeof st === 'function' ? st(JSON.parse(readFileSync(file, 'utf8'))) : st;
      writeFileSync(`${file}.seed`, typeof next === 'string' ? next : JSON.stringify(next));
      renameOver(`${file}.seed`, file); // Windows: a look that has the file open makes it try again
    });
  return { env, check, cli, run, file, seed };
}

// An entry for this test's own process, with its real start time: alive, and its pid not given out again.
const liveEntry = (id, extra = {}) => ({ id, pid: process.pid, start: readStarts([process.pid]).get(process.pid), label: id, cwd: `/w/${id}`, since: new Date().toISOString(), ...extra });

async function until(fn, what, ms = 20000) {
  for (const deadline = Date.now() + ms; Date.now() < deadline; await wait(25)) if (fn()) return;
  assert.fail(`timed out waiting for: ${what}`);
}
const held = (k) => /held/.test(k.out);

test('seeding the slot file never empties the file a check may be reading (#1408)', (t) => {
  const m = machine(t);
  m.seed({ limit: 1 });
  linkSync(m.file, `${m.file}.before`); // the file a look has open
  m.seed({ limit: 3 });
  assert.equal(readFileSync(`${m.file}.before`, 'utf8'), '{"limit":1}');
  assert.equal(readFileSync(m.file, 'utf8'), '{"limit":3}');
});

test('two checks run at once; a third waits, says who holds the slots, and runs when a holder is killed', async (t) => {
  const m = machine(t);
  const a = m.check('a');
  const b = m.check('b');
  await until(() => held(a) && held(b), 'a and b hold');
  const c = m.check('c');
  await until(() => /c waits/.test(c.out), 'c says it waits');
  // a and b may take their slots in either order, so the holders may be listed either way.
  const ab = (x, y) => `pid \\d+ ${x} in /w/${x}, 0 min; pid \\d+ ${y} in /w/${y}, 0 min`;
  assert.match(c.out, new RegExp(`heavy-check slots: 2 of 2 in use \\((${ab('a', 'b')}|${ab('b', 'a')})\\); 0 ahead of you; c waits`));
  await wait(300);
  assert.ok(!held(c), 'c does not run while both slots are held');
  a.kill('SIGKILL');
  await until(() => held(c), 'c holds after a died');
  assert.match(c.out, /heavy-check slot taken: c runs now/);
  const st = JSON.parse(readFileSync(m.file, 'utf8'));
  assert.deepEqual(st.holders.map((e) => e.label).sort(), ['b', 'c']);
  assert.deepEqual(st.waiting, []);
});

test('waiters get the slot first come, first served; release frees it', async (t) => {
  const m = machine(t);
  const a = m.check('a', { ONSCOPE_HEAVY_SLOTS: '1' });
  await until(() => held(a), 'a holds');
  const b = m.check('b', { ONSCOPE_HEAVY_SLOTS: '1' });
  await until(() => /0 ahead of you; b waits/.test(b.out), 'b queued first');
  const c = m.check('c', { ONSCOPE_HEAVY_SLOTS: '1' });
  await until(() => /1 ahead of you; c waits/.test(c.out), 'c queued second');
  a.stdin.write('release\n');
  await until(() => held(b), 'b holds');
  await wait(300);
  assert.ok(!held(c), 'c still waits behind b');
  b.stdin.write('release\n');
  await until(() => held(c), 'c holds');
  c.stdin.write('release\n');
  await until(() => /released/.test(c.out), 'c released');
  assert.deepEqual(JSON.parse(readFileSync(m.file, 'utf8')).holders, []);
});

test('a free slot goes to the one queued first, never to a newcomer', async (t) => {
  const m = machine(t);
  // A live waiter queued ahead that has not looked again yet.
  m.seed({ limit: 1, holders: [], waiting: [liveEntry('first')] });
  const c = m.check('c');
  await until(() => /0 of 1 in use \(\); 1 ahead of you; c waits/.test(c.out), 'c queues behind first');
  await wait(300);
  assert.ok(!held(c), 'c does not jump the queue');
  const st = JSON.parse(readFileSync(m.file, 'utf8'));
  assert.deepEqual(st.waiting.map((e) => e.id).slice(0, 1), ['first']);
});

test('a waiter that stopped looking (a paused process) loses its place to the next one', async (t) => {
  const m = machine(t);
  // Alive and queued first, but its last look was a minute ago.
  m.seed({ limit: 1, holders: [], waiting: [liveEntry('paused', { seen: Date.now() - 60_000 })] });
  const c = m.check('c');
  await until(() => held(c), 'c holds the slot the paused waiter could not take');
  assert.deepEqual(JSON.parse(readFileSync(m.file, 'utf8')).waiting, []);
});

test('a lock wait that runs out under load does not fail the check; it looks again', async (t) => {
  const m = machine(t);
  m.seed({ holders: [], waiting: [] });
  // The lock held by a live process (this test) for longer than the check's lock wait.
  const lock = `${m.file}.lock`;
  writeFileSync(lock, `${process.pid} held-by-test`);
  const a = m.check('a', { ONSCOPE_LOCK_WAIT_MS: '100' });
  await wait(800);
  assert.ok(!held(a), a.out);
  assert.equal(a.exitCode, null, `the check failed instead of waiting:\n${a.out}`);
  rmSync(lock);
  await until(() => held(a), 'a holds once the lock is free');
});

test('a slot whose pid now runs another process (its start time differs) is freed', async (t) => {
  const m = machine(t);
  // This test's own pid is alive, but it did not start at this time: a pid given out again.
  m.seed({ limit: 1, holders: [liveEntry('old', { start: 'Thu Jan  1 00:00:00 1970' })], waiting: [] });
  const a = m.check('a');
  await until(() => held(a), 'a holds the freed slot');
});

test('the limit is changed on the machine with `limit <n>`; a raise lets a waiter in; 0 turns the queue off', async (t) => {
  const m = machine(t);
  assert.equal(m.cli('limit', '1').status, 0);
  const a = m.check('a');
  await until(() => held(a), 'a holds');
  const b = m.check('b');
  await until(() => /1 of 1 in use .*b waits/.test(b.out), 'b waits at limit 1');
  const shown = m.cli();
  assert.match(shown.stdout, /1 of 1 in use \(limit: .*heavy-slots\.json\)\n {2}running: pid \d+ a in \/w\/a, 0 min\n {2}waiting: pid \d+ b in \/w\/b, 0 min/);
  assert.match(m.cli('limit', '2').stdout, /[12] of 2 in use/, 'b may take the new slot before the limit command prints');
  await until(() => held(b), 'b holds after the raise');
  const e = m.check('e');
  await until(() => /2 of 2 in use .*e waits/.test(e.out), 'e waits at limit 2');
  assert.equal(m.cli('limit', '0').status, 0);
  await until(() => held(e), 'e runs once the queue is off');
  assert.deepEqual(JSON.parse(readFileSync(m.file, 'utf8')).waiting, [], 'e left the queue');
  const c = m.check('c');
  const d = m.check('d');
  await until(() => held(c) && held(d), 'c and d run with the queue off');
  assert.doesNotMatch(c.out + d.out, /waits/);
});

test('a bad limit is refused and changes nothing', (t) => {
  const m = machine(t);
  for (const bad of ['-1', '2.5', 'two', '65', '']) {
    const r = m.cli('limit', bad);
    assert.equal(r.status, 1, bad);
    assert.match(r.stderr, /the limit must be a whole number from 0 to 64/);
  }
  assert.match(m.cli('limit').stderr, /usage: heavy-slot.mjs \[limit <n> \| floor <percent> \| run \[--label <text>\] \[--low-wait <minutes>\] -- <command> \[args…\]\]/);
  assert.match(m.cli().stdout, /0 of 2 in use \(limit: default\)/);
});

test('a slot file that is not JSON does not hold the queue shut', async (t) => {
  const m = machine(t);
  m.seed('{"holders": [');
  const a = m.check('a');
  await until(() => held(a), 'a holds');
  assert.ok(alive(a.pid));
});

test('with the queue off (ONSCOPE_HEAVY_SLOTS=0) a check runs and never makes the slot file', async (t) => {
  const m = machine(t);
  const a = m.check('a', { ONSCOPE_HEAVY_SLOTS: '0' });
  await until(() => held(a), 'a runs');
  assert.ok(!existsSync(m.file), 'no slot file was written');
});

test("a check run inside a slot holder (its child, same slot file) takes no second slot; another file's holder's child waits", async (t) => {
  const m = machine(t);
  const one = { ONSCOPE_HEAVY_SLOTS: '1' };
  const a = m.check('a', one);
  await until(() => held(a), 'a holds');
  // A role check whose test step is itself a suite: it would wait on its own parent's slot forever at limit 1.
  const inner = m.check('inner', { ...one, ONSCOPE_HEAVY_SLOT_HELD: m.file });
  await until(() => held(inner), 'inner runs at once');
  const other = m.check('other', { ...one, ONSCOPE_HEAVY_SLOT_HELD: '/elsewhere/onscope/heavy-slots.json' });
  await until(() => /other waits/.test(other.out), 'other waits');
  const st = JSON.parse(readFileSync(m.file, 'utf8'));
  assert.deepEqual(st.holders.map((e) => e.label), ['a'], 'inner holds nothing of its own');
});

// #1133: a worker ran two speech-recognition jobs of 6-7 GB at once on a 16 GB Mac; nothing queued them, swap filled
// and the desktop froze. Any heavy command now queues with `heavy-slot.mjs run -- <command>`, and a grant also needs
// free memory.

test('AC13.1 AC13.2 `run -- <command>` waits for a slot, then runs the command holding it, and exits with its code', async (t) => {
  const m = machine(t);
  const one = { ONSCOPE_HEAVY_SLOTS: '1' };
  const a = m.check('a', one);
  await until(() => held(a), 'a holds');
  // The command prints the slot file as it runs, so the test sees it ran inside its own slot.
  const job = `const fs = require('fs'); console.log('ran ' + JSON.stringify(JSON.parse(fs.readFileSync(${JSON.stringify(m.file)}, 'utf8')))); process.exit(3)`;
  const r = m.run(['--label', 'asr big.wav', '--', process.execPath, '-e', job], one);
  await until(() => /heavy-check slots: 1 of 1 in use .*0 ahead of you; asr big\.wav waits/.test(r.out), 'run says it waits');
  await wait(300);
  assert.doesNotMatch(r.out, /ran /, 'the command does not start while the slot is taken');
  a.stdin.write('release\n');
  assert.equal(await r.done, 3, r.out);
  const during = JSON.parse(/ran (.*)/.exec(r.out)[1]);
  assert.deepEqual(during.holders.map((e) => e.label), ['asr big.wav']);
  assert.deepEqual(JSON.parse(readFileSync(m.file, 'utf8')).holders, [], 'the slot is free once the command ended');
});

test('AC13.1 `run` labels a job by its command, says a command that cannot start, and refuses a call without --', async (t) => {
  const m = machine(t);
  const r = m.run(['--', process.execPath, '-e', 'console.log(JSON.stringify(process.argv.slice(1)))', 'x y']);
  assert.equal(await r.done, 0, r.out);
  assert.match(r.out, /\["x y"\]/, 'arguments reach the command as given, no shell');
  const missing = m.run(['--', '/no/such/command']);
  assert.equal(await missing.done, 127);
  assert.match(missing.out, /heavy-slot: \/no\/such\/command did not start: .*ENOENT/);
  for (const bad of [['echo', 'hi'], ['--'], ['--label'], []]) {
    const u = m.cli('run', ...bad);
    assert.equal(u.status, 1, bad.join(' '));
    assert.match(u.stderr, /usage: heavy-slot.mjs/);
  }
  assert.deepEqual(JSON.parse(readFileSync(m.file, 'utf8')).holders, []);
});

test('AC13.3 two jobs started together (one worker, two in parallel): the second waits until the first has settled', async (t) => {
  const m = machine(t);
  const on = { ONSCOPE_HEAVY_FLOOR: '15' };
  // 5 s: far more than b's start takes under a loaded suite, so b always looks while a is still settling.
  const opts = 'freePct: () => 50, settleMs: 5000';
  const a = m.check('a', on, opts);
  await until(() => held(a), 'a holds');
  const b = m.check('b', on, opts);
  await until(() => /1 of 2 in use .*0 ahead of you; b waits for the newest job's memory to settle/.test(b.out), 'b waits for a to settle');
  await wait(500);
  assert.ok(!held(b), 'b does not start in the same breath as a');
  await until(() => held(b), 'b holds once a has run 5 s');
  const st = JSON.parse(readFileSync(m.file, 'utf8'));
  const [x, y] = st.holders.map((e) => Date.parse(e.since));
  assert.ok(y - x >= 5000, `b took its slot ${y - x} ms after a`);
});

test('AC13.4 a job waits while free memory is under the floor, and runs once the floor is lowered with `floor <n>`', async (t) => {
  const m = machine(t);
  const on = { ONSCOPE_HEAVY_FLOOR: '' }; // unset: the file's floor, else the default 15
  const a = m.check('a', on, 'freePct: () => 50, settleMs: 0');
  await until(() => held(a), 'a holds');
  const b = m.check('b', on, 'freePct: () => 9, settleMs: 0');
  await until(() => /heavy-check slots: 1 of 2 in use .*0 ahead of you; b waits for free memory \(9% free, floor 15%\)/.test(b.out), 'b waits on memory');
  await wait(300);
  assert.ok(!held(b), 'b does not run under the floor though a slot is free');
  const show = () => spawnSync(process.execPath, [LIB], { env: { ...m.env, ...on }, encoding: 'utf8' }).stdout;
  assert.match(show(), /\n {2}free memory floor: 15% \(default\), now \d+% free/);
  assert.equal(m.cli('floor', '5').status, 0);
  await until(() => held(b), 'b runs under the lower floor');
  assert.match(show(), /free memory floor: 5% \(.*heavy-slots\.json\)/);
  for (const bad of ['-1', '101', '7.5', 'low', '']) {
    const r = m.cli('floor', bad);
    assert.equal(r.status, 1, bad);
    assert.match(r.stderr, /the floor must be a whole percent from 0 to 100 \(0 turns it off\)/);
  }
  assert.equal(JSON.parse(readFileSync(m.file, 'utf8')).floor, 5);
});

test('AC13.4 the floor reads the real free memory: at floor 100 a `run` waits for memory and its command does not start', async (t) => {
  const m = machine(t);
  const r = m.run(['--label', 'encode', '--', process.execPath, '-e', 'console.log("ran")'], { ONSCOPE_HEAVY_FLOOR: '100' });
  await until(() => /encode waits for free memory \(\d+% free, floor 100%\)/.test(r.out), 'run waits on the real reading');
  await wait(300);
  assert.doesNotMatch(r.out, /ran/);
});

test('run --low-wait sets how long this one run waits on low memory (the review lens\'s own Bash limit is shorter)', async (t) => {
  const m = machine(t);
  // A clock 60 times as fast: the one minute is a second, the default ten would be ten.
  const fast = 'const now = Date.now.bind(Date), from = now(); Date.now = () => from + (now() - from) * 60;';
  const from = Date.now();
  const r = m.run(['--label', 'lens', '--low-wait', '1', '--', '/bin/echo', 'ran'], { ONSCOPE_HEAVY_FLOOR: '100', NODE_OPTIONS: `--import data:text/javascript,${encodeURIComponent(fast)}` });
  assert.equal(await r.done, 0, r.out);
  assert.match(r.out, /slot taken: free memory still \d+%.*; lens runs now\n[^]*ran/);
  assert.ok(Date.now() - from < 9000, 'the default wait');
  for (const bad of ['x', '0', '-1', '1.5']) assert.match(m.cli('run', '--low-wait', bad, '--', 'true').stderr, /usage/, bad);
});

test('AC13.5 a job alone in the queue that waited out the low-memory limit runs and says why; one behind a holder never does', async (t) => {
  const m = machine(t);
  const on = { ONSCOPE_HEAVY_FLOOR: '15' };
  const a = m.check('a', on, 'freePct: () => 5, lowWaitMs: 3000');
  await until(() => /a waits for free memory \(5% free, floor 15%\)/.test(a.out), 'a waits on memory');
  await wait(300);
  assert.ok(!held(a), 'a waits before the limit');
  await until(() => held(a), 'a runs after the limit');
  assert.match(a.out, /heavy-check slot taken: free memory still 5%, under the 15% floor, with no other heavy job running; a runs now/);
  const b = m.check('b', on, 'freePct: () => 5, lowWaitMs: 100, settleMs: 0');
  await until(() => /b waits for free memory/.test(b.out), 'b waits on memory');
  await wait(600);
  assert.ok(!held(b), 'b waits on: a heavy job of ours holds memory, and its end frees it');
});

// #1343: a review lens's mutation runs timed out one after the other; each left its worker pool alive, free memory fell
// to 0% and the slot tool still started the next run ("runs now"), until the Mac rebooted.

test('AC13.7 under the hard minimum a job never starts: it waits, then ends with one line that says why', async (t) => {
  const m = machine(t);
  const on = { ONSCOPE_HEAVY_FLOOR: '15' };
  const a = m.check('a', on, 'freePct: () => 4, lowWaitMs: 1000');
  const ended = new Promise((res) => a.on('exit', res));
  await until(() => /a waits for free memory \(4% free, floor 15%\)/.test(a.out), 'a waits first');
  assert.equal(await ended, 75, a.out);
  assert.match(a.out, /^heavy-check slot refused: free memory is 4%, under the 5% minimum; a does not run\. Leftover processes .*$/m);
  assert.ok(!held(a), a.out);
  const st = JSON.parse(readFileSync(m.file, 'utf8'));
  assert.deepEqual([st.holders, st.waiting], [[], []], 'it left the queue');
  // At the minimum the forced start stays, an unreadable value holds nothing back, and a floor under the minimum does not lower it.
  const at = m.check('at', on, 'freePct: () => 5, lowWaitMs: 300, settleMs: 0');
  await until(() => held(at), 'at runs at exactly the minimum');
  at.stdin.write('release\n');
  await until(() => /released/.test(at.out), 'at released');
  const blind = m.check('blind', on, 'freePct: () => null, settleMs: 0');
  await until(() => held(blind), 'blind runs');
  blind.stdin.write('release\n');
  await until(() => /released/.test(blind.out), 'blind released');
  const low = m.check('low', { ONSCOPE_HEAVY_FLOOR: '2' }, 'freePct: () => 3, lowWaitMs: 300, settleMs: 0');
  await until(() => low.exitCode !== null, 'low ends');
  assert.equal(low.exitCode, 75, low.out);
});

test('AC13.7 `run` under the minimum (here 100, on the real reading) exits 75 and its command never starts', async (t) => {
  const m = machine(t);
  const fast = 'const now = Date.now.bind(Date), from = now(); Date.now = () => from + (now() - from) * 60;';
  const env = { ONSCOPE_HEAVY_FLOOR: '100', ONSCOPE_HEAVY_MIN: '100', NODE_OPTIONS: `--import data:text/javascript,${encodeURIComponent(fast)}` };
  const r = m.run(['--label', 'lens', '--low-wait', '1', '--', '/bin/echo', 'ran'], env);
  assert.equal(await r.done, 75, r.out);
  assert.match(r.out, /slot refused: free memory is \d+%, under the 100% minimum; lens does not run/);
  assert.doesNotMatch(r.out, /^ran$/m);
});

// The real reading faked at 3% (macOS asks sysctl, Linux os.freemem), and a clock 600 times as fast for the 10 min wait.
const LOW = `import cp from 'node:child_process'; import os from 'node:os'; import { syncBuiltinESMExports } from 'node:module';
const real = cp.spawnSync; cp.spawnSync = (c, ...a) => (c === '/usr/sbin/sysctl' ? { status: 0, stdout: '3\\n' } : real(c, ...a));
os.freemem = () => os.totalmem() * 0.03; syncBuiltinESMExports();
const now = Date.now.bind(Date), from = now(); Date.now = () => from + (now() - from) * 600;`;
const ROLE = `const m = await import(${JSON.stringify(join(ROOT, 'plugins/dev/scripts/lib/slot.mjs'))}); await m.takeSlot('dev check', '/w'); console.log('check runs');`;

test('AC13.7 a bad ONSCOPE_HEAVY_MIN is said and reads as 5, and a role check under it still never starts', async (t) => {
  const m = machine(t);
  const env = { ...m.env, ONSCOPE_HEAVY_FLOOR: '15', ONSCOPE_HEAVY_MIN: '5%', NODE_OPTIONS: `--import data:text/javascript,${encodeURIComponent(LOW)}` };
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', ROLE], { env, encoding: 'utf8', timeout: 30_000 });
  assert.equal(r.status, 75, r.stdout + r.stderr);
  assert.equal(r.stderr.match(/^ONSCOPE_HEAVY_MIN must be a whole percent from 0 to 100; got "5%", so the default 5 is used$/gm)?.length, 1, r.stderr);
  assert.match(r.stderr, /free memory is 3%, under the 5% minimum; dev check does not run/);
  assert.doesNotMatch(r.stdout, /check runs/);
  assert.match(spawnSync(process.execPath, [LIB], { env, encoding: 'utf8' }).stdout, /hard minimum 5%/);
});

// #1353: a bad value once made takeSlot throw, and a role check then ran with no slot and no memory check.
test('AC13.9 a bad ONSCOPE_HEAVY_FLOOR or ONSCOPE_HEAVY_SLOTS is said once and a role check under it still never starts on low memory', (t) => {
  const m = machine(t);
  for (const [name, bad, line] of [
    ['ONSCOPE_HEAVY_FLOOR', 'lots', 'ONSCOPE_HEAVY_FLOOR must be a whole percent from 0 to 100; got "lots", so the default 15 is used'],
    ['ONSCOPE_HEAVY_SLOTS', 'many', 'ONSCOPE_HEAVY_SLOTS must be a whole number from 0 to 64; got "many", so the default 2 is used'],
  ]) {
    const env = { ...m.env, ONSCOPE_HEAVY_FLOOR: '', [name]: bad, NODE_OPTIONS: `--import data:text/javascript,${encodeURIComponent(LOW)}` };
    const r = spawnSync(process.execPath, ['--input-type=module', '-e', ROLE], { env, encoding: 'utf8', timeout: 30_000 });
    assert.equal(r.status, 75, r.stdout + r.stderr);
    assert.equal(r.stderr.split('\n').filter((l) => l === line).length, 1, r.stderr);
    assert.match(r.stderr, /free memory is 3%, under the 5% minimum; dev check does not run/);
    assert.doesNotMatch(r.stdout, /check runs/);
  }
});

test('AC13.9 every shape of a bad value reads as the one in the file, else the default', (t) => {
  const m = machine(t);
  const show = (extra) => {
    const r = spawnSync(process.execPath, [LIB], { env: { ...m.env, ONSCOPE_HEAVY_FLOOR: '', ...extra }, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    return r.stdout;
  };
  for (const [seed, limit, floor, from] of [[{}, 2, 15, 'default'], [{ limit: 1, floor: 40 }, 1, 40, m.file]]) {
    m.seed(seed);
    const used = (n) => (from === 'default' ? `so the default ${n} is used` : `so the ${n} in ${m.file} is used`);
    for (const bad of ['-1', '2.5', '5%', ' ', '1 ', '1e1', '0x1', '101']) {
      const slots = show({ ONSCOPE_HEAVY_SLOTS: bad });
      assert.ok(slots.includes(`0 of ${limit} in use (limit: ${from})`), slots);
      assert.ok(slots.includes(`got "${bad}", ${used(limit)}`), slots);
      const low = show({ ONSCOPE_HEAVY_FLOOR: bad });
      assert.ok(low.includes(`free memory floor: ${floor}% (${from})`), low);
      assert.ok(low.includes(`got "${bad}", ${used(floor)}`), low);
      const min = show({ ONSCOPE_HEAVY_MIN: bad });
      assert.ok(min.includes('hard minimum 5%'), min);
      assert.ok(min.includes(`ONSCOPE_HEAVY_MIN must be a whole percent from 0 to 100; got "${bad}", so the default 5 is used`), min);
    }
    const empty = show({ ONSCOPE_HEAVY_SLOTS: '' });
    assert.ok(empty.includes(`0 of ${limit} in use (limit: ${from})`), empty);
    assert.doesNotMatch(empty, /must be/);
  }
  const good = show({ ONSCOPE_HEAVY_SLOTS: '64', ONSCOPE_HEAVY_FLOOR: '100' });
  assert.match(good, /0 of 64 in use \(limit: ONSCOPE_HEAVY_SLOTS\)[^]*floor: 100% \(ONSCOPE_HEAVY_FLOOR\)/);
  assert.doesNotMatch(good, /must be/);
});

test('AC13.9 a check that waits under two bad values says each once, not at every look', async (t) => {
  const m = machine(t);
  m.seed({ limit: 1, holders: [liveEntry('h', { since: new Date(Date.now() - 60_000).toISOString() })] });
  const bad = { ONSCOPE_HEAVY_SLOTS: 'many', ONSCOPE_HEAVY_FLOOR: 'lots' };
  const a = m.check('a', bad, 'freePct: () => 3');
  await until(() => /a waits/.test(a.out), 'a waits for the one slot in the file');
  m.seed((st) => ({ ...st, holders: [] }));
  await until(() => /a waits for free memory \(3% free, floor 15%\)/.test(a.out), 'a waits for memory');
  await wait(500); // about ten looks
  assert.equal(a.out.match(/ONSCOPE_HEAVY_SLOTS must be/g)?.length, 1, a.out);
  assert.equal(a.out.match(/ONSCOPE_HEAVY_FLOOR must be/g)?.length, 1, a.out);
  assert.ok(!held(a), a.out);
});

// In the command line of each process of a pool, and of no other process on the machine.
const POOL_MARK = `pool-of-${process.pid}-${Date.now()}`;
// A stand-in that idles, and ends by itself `ms` on: a run that is killed hard runs no cleanup (#1490).
const idle = (ms = 300_000) => `setTimeout(() => {}, ${ms})`;
// A command that starts three children, prints their pids, then does `then`. `kid` is what each child runs.
const POOL = (then, kid = idle()) => `const { spawn } = require('child_process');
const kids = [1, 2, 3].map(() => spawn(process.execPath, ['-e', ${JSON.stringify(kid)} + ';console.log(1) // ${POOL_MARK}'], { stdio: ['ignore', 'pipe', 'ignore'] }));
Promise.all(kids.map((k) => new Promise((r) => k.stdout.once('data', r)))).then(() => {
  console.log('pool ' + [process.pid, ...kids.map((k) => k.pid)].join(' ') + ' .');
  ${then}
});`;
const poolOf = (out) => (/pool ([\d ]+) \./.exec(out)?.[1] ?? '').split(' ').filter(Boolean).map(Number);
// `run` over a pool; what the pool leaves is ended after the test, or its open pipes would hold this file.
function runPool(t, m, args, extra, opts) {
  const r = m.run(args, extra, opts);
  t.after(() => running(poolOf(r.out)).forEach((p) => process.kill(p, 'SIGKILL')));
  return r;
}
// The guard processes of the run with this pid, as ps lines that start with the guard's own pid.
const guards = (pid) => spawnSync('ps', ['-A', '-ww', '-o', 'pid=,command='], { encoding: 'utf8' }).stdout.split('\n').filter((l) => l.includes(`heavy-slot-guard-${pid} `));
// Those of `pids` that still run a pool's code. A pid that answers signal 0 is not enough (#1473): one that has ended keeps
// its pid until it is collected (state Z), just after its group reads as gone, and a pid may be given out again.
function running(pids) {
  const r = spawnSync('ps', ['-ww', '-o', 'pid=,stat=,command=', '-p', [...pids, process.pid].join(',')], { encoding: 'utf8' });
  const rows = new Map(r.stdout.split('\n').map((l) => /^\s*(\d+)\s+(\S+)\s+(.*)$/.exec(l)).filter(Boolean).map((m) => [Number(m[1]), m]));
  assert.ok(rows.has(process.pid), `ps could not be read: ${r.stderr}`);
  return pids.filter((p) => rows.has(p) && !rows.get(p)[2].startsWith('Z') && rows.get(p)[3].includes(POOL_MARK));
}
// The pool's processes still alive.
function survivors(out) {
  const pids = poolOf(out);
  assert.equal(pids.length, 4, out);
  return running(pids);
}

test('AC13.8 a survivor is a process that runs the pool\'s code: not one that has ended and is not collected yet, nor another with its pid (#1473)', async (t) => {
  const pool = [process.execPath, '-e', `${idle()}; // ${POOL_MARK}`];
  const live = spawn(pool[0], pool.slice(1), { stdio: 'ignore' });
  t.after(() => endChild(live));
  const { pid, parent } = await uncollected([process.execPath, '-e', `// ${POOL_MARK}`], { holdMs: 60_000 });
  t.after(() => endChild(parent));
  await until(() => spawnSync('ps', ['-o', 'stat=', '-p', String(pid)], { encoding: 'utf8' }).stdout.startsWith('Z'), 'it has ended');
  assert.ok(alive(pid), 'its pid still answers');
  assert.deepEqual(running([live.pid, pid, process.pid]), [live.pid]);
});

test('#1490 stand-ins whose parent is killed hard end by themselves at their bound', async (t) => {
  const parent = spawn(process.execPath, ['-e', POOL(`${idle(3000)};`, idle(3000))], { stdio: ['ignore', 'pipe', 'ignore'] });
  let out = '';
  parent.stdout.on('data', (d) => (out += d));
  t.after(() => running(poolOf(out)).forEach((p) => process.kill(p, 'SIGKILL')));
  await until(() => poolOf(out).length, 'the pool runs');
  await endChild(parent);
  assert.equal(survivors(out).length, 3, 'the stand-ins outlive their parent');
  await until(() => !survivors(out).length, 'they end by themselves', 10_000);
});

test('AC13.8 a caller whose spawnSync times out over `run` leaves no worker pool alive', (t) => {
  const m = machine(t);
  const r = spawnSync(process.execPath, [LIB, 'run', '--', process.execPath, '-e', POOL(`${idle()};`)], { env: m.env, encoding: 'utf8', timeout: 4000 });
  assert.equal(r.error?.code, 'ETIMEDOUT');
  t.after(() => running(poolOf(r.stdout)).forEach((p) => process.kill(p, 'SIGKILL')));
  assert.deepEqual(survivors(r.stdout), []);
  assert.deepEqual(JSON.parse(readFileSync(m.file, 'utf8')).holders, [], 'the slot is free');
});

test('AC13.8 `run` ends what its command left running when the command exits, and keeps its exit code', async (t) => {
  const m = machine(t);
  for (const code of [0, 3]) {
    const r = runPool(t, m, ['--', process.execPath, '-e', POOL(`process.exit(${code});`)]);
    assert.equal(await r.done, code, r.out);
    assert.deepEqual(survivors(r.out), []);
  }
});

test('AC13.8 a SIGINT, SIGTERM, SIGHUP or SIGQUIT to `run` ends the whole pool', async (t) => {
  const m = machine(t);
  for (const [sig, n] of [['SIGINT', 2], ['SIGTERM', 15], ['SIGHUP', 1], ['SIGQUIT', 3]]) {
    const r = runPool(t, m, ['--', process.execPath, '-e', POOL(`${idle()};`)]);
    await until(() => poolOf(r.out).length, 'the pool runs');
    r.kill(sig);
    assert.equal(await r.done, 128 + n, `${sig}: ${r.out}`);
    assert.deepEqual(survivors(r.out), [], sig);
  }
});

// Ends that no handler sees, and what ignores SIGTERM. Each waits out the grace or a kill, so they run at the same time.
const IDLE = idle();
const DEAF = `process.on('SIGTERM', () => {}); ${IDLE}`;
// The command's trap is set before the pool line: a SIGTERM that lands first ends it with 143, not 137 (#1361).
const DEAF_POOL = `process.on('SIGTERM', () => {});\n${POOL(`${IDLE};`, DEAF)}`;
const NESTED = [process.execPath, LIB, 'run', '--'];
const ENDS = [
  { name: 'a command and children that ignore SIGTERM are killed', end: (r) => r.kill('SIGTERM'), pool: DEAF_POOL, code: 137 },
  { name: 'a leftover that ignores SIGTERM is killed after a normal exit, which keeps its code', pool: POOL('process.exit(0);', DEAF), code: 0 },
  { name: 'a run inside a run, SIGTERM ignored', pre: NESTED, end: (r) => r.kill('SIGTERM'), pool: DEAF_POOL, code: 137 },
  { name: 'a run inside a run, SIGTERM ignored, with the queue off', pre: NESTED, end: (r) => r.kill('SIGTERM'), pool: DEAF_POOL, code: 137, extra: { ONSCOPE_HEAVY_SLOTS: '0' } },
  { name: 'a SIGKILL to the run alone', end: (r) => r.kill('SIGKILL'), pool: POOL(`${IDLE};`), code: null },
  { name: 'a SIGKILL to the whole group the run is in, as combine.mjs ends its check', own: true, end: (r) => process.kill(-r.pid, 'SIGKILL'), pool: POOL(`${IDLE};`), code: null },
  { name: 'a SIGKILL to a run around a run', pre: NESTED, end: (r) => r.kill('SIGKILL'), pool: POOL(`${IDLE};`), code: null },
];
nodeTest('AC13.8 nothing is left alive, however the run ends', { timeout: 60_000, concurrency: true }, (t) => Promise.all(ENDS.map((c) => t.test(c.name, async (t) => {
  const m = machine(t);
  const r = runPool(t, m, ['--', ...(c.pre ?? []), process.execPath, '-e', c.pool], c.extra, { detached: Boolean(c.own) });
  await until(() => poolOf(r.out).length, 'the pool runs');
  c.end?.(r);
  assert.equal(await r.done, c.code, r.out);
  // A guard acts once its run is gone, so just after it.
  await until(() => !survivors(r.out).length, 'the pool ended', 5000);
  await until(() => !guards(r.pid).length, 'no guard left', 5000);
}))));

// The guard is stopped, so it cannot end by itself: with the run and its pool gone, the caller's pipes close only if the
// guard holds neither of them.
test('AC13.8 the guard holds no output of the caller', async (t) => {
  const m = machine(t);
  const r = runPool(t, m, ['--', process.execPath, '-e', POOL(`${IDLE};`)]);
  let closed = false;
  r.on('close', () => (closed = true));
  await until(() => poolOf(r.out).length, 'the pool runs');
  const guard = parseInt(guards(r.pid)[0], 10);
  t.after(() => alive(guard) && process.kill(guard, 'SIGKILL'));
  process.kill(guard, 'SIGSTOP');
  r.kill('SIGKILL');
  await r.done;
  for (const p of poolOf(r.out)) process.kill(p, 'SIGKILL');
  await until(() => closed, "the caller's pipes close", 5000);
  assert.equal(guards(r.pid).length, 1, 'the guard is still there');
});

test('AC13.8 the guard is there while the command runs and is gone after every end', async (t) => {
  const m = machine(t);
  const live = runPool(t, m, ['--', process.execPath, '-e', POOL(`${IDLE};`)]);
  await until(() => poolOf(live.out).length, 'the pool runs');
  assert.equal(guards(live.pid).length, 1);
  live.kill('SIGTERM');
  await live.done;
  assert.deepEqual(guards(live.pid), [], 'after a signal');
  for (const [cmd, code] of [['process.exit(0)', 0], ['process.exit(3)', 3], [null, 127]]) {
    const r = m.run(['--', ...(cmd ? [process.execPath, '-e', cmd] : ['/no/such/command'])]);
    assert.equal(await r.done, code, r.out);
    assert.deepEqual(guards(r.pid), [], `after exit ${code}`);
  }
});

// The start gate's reading (skills/master/scripts/lib/start-gate.mjs), with the machine's figures given.
test('startRoom: free memory and CPU load each hold a start back with their figures, a failed read holds nothing back and says so', (t) => {
  const m = machine(t);
  const ask = (opts, env = {}) => {
    const code = `const m = await import(${JSON.stringify(LIB)}); console.log(JSON.stringify([m.startRoom({ cores: 8, load: 1, freePct: () => 60, ${opts} }), Math.ceil(m.SESSION_BYTES * 100 / (await import('node:os')).totalmem())]));`;
    const r = spawnSync(process.execPath, ['--input-type=module', '-e', code], { env: { ...m.env, ONSCOPE_HEAVY_FLOOR: '15', ...env }, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    return JSON.parse(r.stdout);
  };
  assert.deepEqual(ask('')[0], { short: [], notes: [] });
  const [low, one] = ask('freePct: () => 15');
  assert.deepEqual(low.short, [`free memory is 15%, and a start needs ${15 + one}% (floor 15%)`], 'at the floor there is no room for one more session');
  // The starts of the last minute are not in the reading yet, so each asks for its own room on top.
  assert.equal(ask(`freePct: () => ${15 + one}`)[0].short.length, 0);
  assert.match(ask(`freePct: () => ${15 + one}, recent: 9`)[0].short[0], /9 other starts in the last minute/);
  assert.equal(ask('load: 12')[0].short.length, 0);
  assert.deepEqual(ask('load: 12.1')[0].short, ['CPU load is 12.1 on 8 cores, over 12.0']);
  assert.equal(ask('load: 12.1, freePct: () => 1')[0].short.length, 2);
  assert.deepEqual(ask('freePct: () => null, load: NaN')[0], { short: [], notes: ['free memory could not be read, so it held nothing back', 'the CPU load could not be read, so it held nothing back'] });
  assert.equal(ask('load: 99, freePct: () => 1', { ONSCOPE_HEAVY_SLOTS: '0' })[0].short.length, 0, 'the queue off turns the gate off');
  assert.match(ask('load: 99, freePct: () => 1', { ONSCOPE_HEAVY_FLOOR: '0' })[0].short.join(), /^CPU load/);
  assert.match(ask('load: 99, freePct: () => 1', { ONSCOPE_START_LOAD: '0' })[0].short.join(), /^free memory/);
  assert.match(ask('load: 99', { ONSCOPE_START_LOAD: 'x' })[0].notes.join(), /ONSCOPE_START_LOAD must be a number, 0 or more; got "x", so the default 1\.5 is used/);
});
