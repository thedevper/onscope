import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test as nodeTest } from 'node:test';
import { alive, readStarts } from '../scripts/lib/sessions.mjs';
import { endChild, ROOT, tempDir } from './helpers.mjs';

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
  const env = { PATH: process.env.PATH, HOME: join(config, '..'), CLAUDE_CONFIG_DIR: config };
  // A check that takes a slot, prints "held" once it has one and holds it until it is sent "release" (or killed).
  const check = (label, extra = {}) => {
    const code = `const m = await import(${JSON.stringify(LIB)});
const release = await m.takeSlot({ label: ${JSON.stringify(label)}, cwd: '/w/${label}', pollMs: 50 });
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
  const file = join(config, 'onscope', 'heavy-slots.json');
  // Writes the slot file as given (an object as JSON, a string as is).
  const seed = (st) => {
    mkdirSync(join(file, '..'), { recursive: true });
    writeFileSync(file, typeof st === 'string' ? st : JSON.stringify(st));
  };
  return { env, check, cli, file, seed };
}

// An entry for this test's own process, with its real start time: alive, and its pid not given out again.
const liveEntry = (id, extra = {}) => ({ id, pid: process.pid, start: readStarts([process.pid]).get(process.pid), label: id, cwd: `/w/${id}`, since: new Date().toISOString(), ...extra });

async function until(fn, what, ms = 20000) {
  for (const deadline = Date.now() + ms; Date.now() < deadline; await wait(25)) if (fn()) return;
  assert.fail(`timed out waiting for: ${what}`);
}
const held = (k) => /held/.test(k.out);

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
  assert.match(m.cli('limit').stderr, /usage: heavy-slot.mjs \[limit <n>\]/);
  assert.match(m.cli().stdout, /0 of 2 in use \(limit: default\)/);
  const r = spawnSync(process.execPath, [LIB], { env: { ...m.env, ONSCOPE_HEAVY_SLOTS: 'many' }, encoding: 'utf8' });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /ONSCOPE_HEAVY_SLOTS must be a whole number from 0 to 64; got "many"/);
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
