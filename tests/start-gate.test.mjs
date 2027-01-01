// The start gate (skills/master/scripts/lib/start-gate.mjs): a start with too little free memory or too much CPU load waits
// in D/start-queue.json and starts by itself. "No room" here is a floor of 100 percent in the test's own heavy-slots.json,
// "room" a floor of 0; the CPU part is off (its own cases are in heavy-slot.test.mjs), so a busy machine changes nothing.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { inboxFile, messages } from '../scripts/lib/inbox.mjs';
import { create, withLock } from '../scripts/lib/lock.mjs';
import { alive, readStarts } from '../scripts/lib/sessions.mjs';
import { ROOT, endChild } from './helpers.mjs';
import { endQueue } from './lib/start-queue.mjs';
import { uncollected } from './lib/uncollected.mjs';
import { NO_THREAD, run, setup, start, threadFile, workers } from './lib/worker-fixture.mjs';

const GATED = { ONSCOPE_HEAVY_SLOTS: '', ONSCOPE_START_LOAD: '0', ONSCOPE_START_POLL_MS: '100' };
const floor = (s, n) => writeFileSync(join(s.data, 'heavy-slots.json'), JSON.stringify({ floor: n }));
const file = (s) => join(s.data, 'start-queue.json');
const queue = (s) => JSON.parse(readFileSync(file(s), 'utf8'));
const inbox = (s) => messages(s.data, 'master');
const bgStarts = (s) => s.claudeCalls().filter((c) => c.argv[0] === '--bg').map((c) => c.argv[c.argv.indexOf('--name') + 1]);
async function until(what, fn) {
  for (const end = Date.now() + 40_000; Date.now() < end; await new Promise((r) => setTimeout(r, 50))) if (fn()) return;
  assert.fail(`never: ${what}`);
}
// A machine with no room, its gate on. The runner ends with its queue, so the test's end empties it.
function short(t) {
  const s = setup();
  Object.assign(s.env, GATED);
  floor(s, 100);
  t.after(() => endQueue(s));
  return s;
}
const own = (s, name, extra = []) => run(s, ['--repo', s.repo, '--name', name, ...NO_THREAD, '--model', 'opus', ...extra]);

test('a start with too little free memory waits in the queue with the reason, changes nothing else, and starts by itself once there is room', async (t) => {
  const s = short(t);
  // onscope installed, as on a user's machine: the queued start runs through the installed version's shim.
  const installPath = join(realpathSync(s.cfg), 'plugins', 'onscope');
  mkdirSync(join(s.cfg, 'plugins'));
  symlinkSync(ROOT, installPath);
  writeFileSync(join(s.cfg, 'plugins', 'installed_plugins.json'), JSON.stringify({ version: 2, plugins: { 'onscope@onscope': [{ scope: 'user', installPath }] } }));
  const res = start(s, 'refund');
  assert.equal(res.code, 0, res.stderr);
  assert.equal(queue(s).entries[0].script, join(s.data, 'bin', 'worker.mjs'));
  assert.match(res.stdout, /^refund is not started yet: it waits in the start queue, place 1 of 1, because free memory is \d+%, and a start needs 100% \(floor 100%\)\. It starts by itself/);
  assert.deepEqual(workers(s), []);
  assert.deepEqual(bgStarts(s), []);
  assert.equal(existsSync(join(s.repo, '.claude', 'worktrees', 'refund')), false);
  assert.match(run(s, ['--starts']).stdout, /^read at .*\nstarts waiting for free memory and CPU: 1\n1\. refund \(normal, since .*\): free memory is \d+%/);
  assert.match(start(s, 'refund').stderr, /refund already waits in the start queue/);
  const { pid } = queue(s).runner;
  floor(s, 0);
  await until('refund started', () => workers(s)[0]?.session);
  await until('the runner ended', () => !alive(pid));
  assert.deepEqual(queue(s).entries, []);
  assert.equal(queue(s).runner, null);
  const [m] = inbox(s);
  assert.equal(m.kind, 'note');
  assert.match(m.text, /^refund left the start queue \(queued since .*started refund in a background session/s);
  assert.equal(workers(s)[0].master, 'master-sid');
  const batch = run(s, ['--inbox', 'master']).stdout;
  assert.doesNotMatch(batch, /no registered worker|unverified/);
});

test('queued starts go by priority, then first come, and a later start never passes them', async (t) => {
  const s = short(t);
  for (const [name, p] of [['one', 'low'], ['two', 'normal'], ['three', 'high'], ['four', 'normal']]) assert.equal(own(s, name, ['--priority', p]).code, 0);
  assert.deepEqual([...run(s, ['--starts']).stdout.matchAll(/^\d\. (\w+)/gm)].map((m) => m[1]), ['three', 'two', 'four', 'one']);
  floor(s, 0);
  const late = own(s, 'five', ['--priority', 'low']);
  assert.match(late.stdout, /^five is not started yet.*starts? waits? ahead of it/, late.stderr);
  await until('all started', () => bgStarts(s).length === 5);
  assert.deepEqual(bgStarts(s), ['three', 'two', 'four', 'one', 'five']);
  await until('the queue is empty', () => !queue(s).entries.length);
});

test('--now starts at once and takes its queued entry out; --unqueue takes one out and starts nothing', (t) => {
  const s = short(t);
  own(s, 'one');
  own(s, 'two');
  const now = own(s, 'one', ['--now']);
  assert.equal(now.code, 0, now.stderr);
  assert.match(now.stdout, /started one in a background session/);
  assert.deepEqual(queue(s).entries.map((e) => e.name), ['two']);
  assert.match(run(s, ['--unqueue', 'two']).stdout, /two left the start queue: it does not start/);
  assert.deepEqual(queue(s).entries, []);
  assert.match(run(s, ['--unqueue', 'two']).stderr, /two does not wait in the start queue/);
  assert.deepEqual(bgStarts(s), ['one']);
  assert.match(own(s, 'six', ['--priority', 'soon']).stderr, /--priority must be high, normal, low/);
  assert.match(run(s, ['--end', 'one', '--now']).stderr, /--now goes with a start/);
});

test('a queue outlives its runner: the master reading its inbox starts one again, and the start is registered to the master that runs now', async (t) => {
  const s = short(t);
  own(s, 'refund', ['--master', 'master-sid']);
  const { pid } = queue(s).runner;
  process.kill(pid, 'SIGKILL');
  await until('the runner is gone', () => !alive(pid));
  floor(s, 0);
  writeFileSync(join(s.data, 'master-session.json'), JSON.stringify({ sessionId: 'master-two', at: '2026-12-25T00:00:00.000Z' }));
  assert.equal(run(s, ['--inbox', 'master']).code, 0);
  await until('refund started', () => workers(s)[0]?.session);
  assert.equal(workers(s)[0].master, 'master-two');
  await until('the queue is empty', () => !queue(s).entries.length);
});

test('a queued start that fails tells the master why, with its command', async (t) => {
  const s = short(t);
  own(s, 'refund');
  writeFileSync(join(s.bin, 'mode'), 'silent');
  floor(s, 0);
  await until('the master was told', () => inbox(s).length);
  const [m] = inbox(s);
  assert.equal(m.kind, 'blocked');
  assert.match(m.text, /^refund left the start queue but did not start .*no session of it showed up.*"--name","refund"/s);
  assert.deepEqual(workers(s), []);
  await until('the queue is empty', () => !queue(s).entries.length);
});

test('a queue file that cannot be read is moved aside and said, and the start goes on', (t) => {
  const s = short(t);
  floor(s, 0);
  writeFileSync(file(s), '{ torn');
  const res = start(s, 'refund');
  assert.equal(res.code, 0, res.stderr);
  assert.match(res.stdout, /started refund/);
  assert.match(res.stderr, /the start queue could not be read and was moved to .*start-queue\.json\.bad-\d+/);
  assert.equal(readdirSync(s.data).filter((f) => f.startsWith('start-queue.json.bad-')).length, 1);
});

test('--fresh never waits in the queue: a running worker is ended and started again under low memory', (t) => {
  const s = short(t);
  own(s, 'waits');
  assert.equal(own(s, 'refund', ['--now']).code, 0);
  const [w] = workers(s);
  mkdirSync(join(s.data, 'domains', 'shop-demo', 'threads'), { recursive: true });
  writeFileSync(threadFile(s, 'refund'), `---\nid: thread:refund\ndomain: shop-demo\nstatus: in-progress\nowner: ${w.session}\nwaiting_on_owner: null\n---\n# refund\n**Destination:** refunds\n\n## Notes\n- 2026-12-25 10:00 ${w.session}: handoff: go on\n`);
  const res = run(s, ['--fresh', 'refund']);
  assert.equal(res.code, 0, res.stderr);
  assert.match(res.stdout, /restarted refund fresh/);
  assert.equal(workers(s).length, 1);
  assert.deepEqual(bgStarts(s), ['refund', 'refund']);
  assert.deepEqual(queue(s).entries.map((e) => e.name), ['waits']);
});

// The master's review of #1360, each on the code that had the bug first.
// Under the queue's lock: a runner that lives writes the file at each look, and would undo an edit made meanwhile.
const edit = (s, fn) => withLock(file(s), () => {
  const q = queue(s);
  fn(q);
  writeFileSync(file(s), JSON.stringify(q));
});
// The queue with no runner: the one its start woke is ended, so a test can set the file before the next look. One killed
// inside its look leaves its lock (#1425), which the next withLock takes away, as the lock of a process that is gone.
async function stopped(s) {
  const { pid } = queue(s).runner;
  process.kill(pid, 'SIGKILL');
  await until('the runner is gone', () => !alive(pid));
  withLock(file(s), () => {});
}
// Code that each node process the fixture starts from now on runs first.
function preload(s, code) {
  const path = join(s.home, 'preload.mjs');
  writeFileSync(path, code);
  s.env.NODE_OPTIONS = `--import=${path}`;
}

test('stopped() leaves no lock of the runner it killed (#1425)', async (t) => {
  const s = short(t);
  own(s, 'one');
  const { pid } = queue(s).runner;
  const lock = `${file(s)}.lock`;
  await until('the lock names the runner', () => create(lock, `${pid} held`)); // as when the kill lands inside its look
  await stopped(s);
  assert.ok(create(lock, `${process.pid} held`));
  rmSync(lock);
});

// Each way a runner is still on its way out when the test's end looks: its queue is empty, or its folder is gone.
for (const [what, leave, left] of [
  ['the queue names no more', (s) => run(s, ['--unqueue', 'one']), (s) => queue(s).runner === null],
  ['has lost its folder', (s) => rmSync(s.data, { recursive: true, force: true, maxRetries: 3 }), () => true],
]) test(`the end of a test waits for a runner that ${what} (#1417)`, async (t) => {
  const s = short(t);
  preload(s, "if (process.argv[2] === 'run') process.on('exit', () => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 3000));");
  own(s, 'one');
  const { pid } = queue(s).runner;
  leave(s);
  await until('the runner is on its way out', () => left(s));
  await endQueue(s);
  assert.ok(!alive(pid));
});

// The same with the gap held open: a process that has ended keeps its pid until its parent collects it, and no list names
// it by its folder any more (#1447). Here the parent collects it 1.5 s after the queue was emptied.
test('the end of a test waits for a runner that has ended and is not collected yet (#1447)', async (t) => {
  const s = short(t);
  mkdirSync(s.data, { recursive: true });
  writeFileSync(file(s), JSON.stringify({ version: 1, entries: [{}] }));
  const runner = join(s.home, 'start-gate.mjs');
  writeFileSync(runner, `import { readFileSync } from 'node:fs';
setInterval(() => { try { if (!JSON.parse(readFileSync(${JSON.stringify(file(s))}, 'utf8')).entries.length) process.exit(); } catch {} }, 20);
setTimeout(process.exit, 300_000); // not for ever, were this file killed (#1490)`);
  const { pid, parent } = await uncollected([process.execPath, runner, 'run'], { env: { CLAUDE_CONFIG_DIR: s.cfg }, until: `!JSON.parse(fs.readFileSync(${JSON.stringify(file(s))}, 'utf8')).entries.length`, holdMs: 1500 });
  t.after(() => endChild(parent));
  await endQueue(s);
  assert.ok(!alive(pid));
});
const drained = (s) => until('the queue is empty', () => !queue(s).entries.length);

test('--end on a start that waits takes it out of the queue, so it never starts', async (t) => {
  const s = short(t);
  own(s, 'refund');
  const res = run(s, ['--end', 'refund']);
  assert.equal(res.code, 0, res.stderr);
  assert.match(res.stdout, /^refund waited in the start queue and was taken out: it had not started, and does not$/m);
  assert.deepEqual(queue(s).entries, []);
  assert.match(run(s, ['--end', 'refund']).stdout, /no worker named refund/);
});

test('a start the runner is on is neither unqueued nor ended; the same mark left by a dead runner holds nothing', async (t) => {
  const s = short(t);
  own(s, 'refund');
  await stopped(s);
  const start = readStarts([process.pid]).get(process.pid);
  edit(s, (q) => { q.entries[0].state = 'starting'; q.runner = { pid: process.pid, start }; });
  assert.match(run(s, ['--unqueue', 'refund']).stderr, /refund is starting now/);
  assert.match(run(s, ['--end', 'refund']).stderr, /starts right now: run --end refund again/);
  assert.equal(queue(s).entries.length, 1);
  edit(s, (q) => { q.runner.start = 'Thu Jan 1 00:00:00 1970'; });
  assert.equal(run(s, ['--unqueue', 'refund']).code, 0);
});

test("a runner's pid given out again since is no runner: the next look starts one", async (t) => {
  const s = short(t);
  own(s, 'refund');
  await stopped(s);
  edit(s, (q) => { q.runner = { pid: process.pid, start: 'Thu Jan 1 00:00:00 1970' }; });
  run(s, ['--starts']);
  assert.notEqual(queue(s).runner.pid, process.pid);
  assert.ok(alive(queue(s).runner.pid));
});

for (const [mode, inbound] of [['ask', 'accept'], ['bypass', undefined]]) test(`a queued start keeps the permission mode of the master that asked for it: ${mode}`, async (t) => {
  const s = short(t);
  own(s, 'refund');
  await stopped(s);
  edit(s, (q) => { q.entries[0].mode = mode; });
  floor(s, 0);
  run(s, ['--starts']);
  await until('refund started', () => workers(s)[0]?.session);
  assert.equal(JSON.parse(readFileSync(join(s.data, 'worker-settings', 'refund.json'), 'utf8')).crossSessionInbound, inbound);
  await drained(s);
});

test('a start queued by a session that still runs stays its own, whatever master-session.json names by then', async (t) => {
  const s = short(t);
  own(s, 'refund', ['--master', 'master-sid']);
  assert.equal(queue(s).entries[0].owner, 'master-sid');
  assert.equal(queue(s).entries[0].ownerRecorded, true);
  await stopped(s);
  s.session(process.pid, { sessionId: 'master-sid', cwd: s.cwd });
  writeFileSync(join(s.data, 'master-session.json'), JSON.stringify({ sessionId: 'master-two' }));
  floor(s, 0);
  run(s, ['--starts']);
  await until('refund started', () => workers(s)[0]?.session);
  assert.equal(workers(s)[0].master, 'master-sid');
  await drained(s);
});

test('a start queued by a session that was not the recorded master is never handed to the recorded one', async (t) => {
  const s = short(t);
  own(s, 'refund', ['--master', 'other-session']);
  assert.equal(queue(s).entries[0].ownerRecorded, false);
  floor(s, 0);
  await until('refund started', () => workers(s)[0]?.session);
  assert.equal(workers(s)[0].master, 'other-session');
  await drained(s);
});

test("a queued start runs under its owner's id and as the master's, whatever its runner inherited", async (t) => {
  const s = short(t);
  const record = (sessionId) => writeFileSync(join(s.data, 'master-session.json'), JSON.stringify({ sessionId, desktop: true, cwd: realpathSync(s.cwd) }));
  record('desktop-one');
  delete s.env.ONSCOPE_MASTER; // a desktop master has none, and is known by its session id
  s.env.CLAUDE_CODE_SESSION_ID = 'desktop-one';
  const res = own(s, 'refund', ['--master', 'desktop-one']);
  assert.match(res.stdout, /waits in the start queue/, res.stderr);
  own(s, 'probe', ['--master', 'desktop-one']);
  const script = join(s.home, 'probe.mjs');
  writeFileSync(script, "console.log(process.env.CLAUDE_CODE_SESSION_ID, process.env.ONSCOPE_MASTER, process.argv.join(' '));");
  edit(s, (q) => { q.entries[1].script = script; });
  record('desktop-two');
  floor(s, 0);
  await until('both were tried', () => inbox(s).length === 2);
  assert.deepEqual(inbox(s).map((m) => m.kind), ['note', 'note'], inbox(s)[0].text);
  assert.equal(workers(s)[0].master, 'desktop-two');
  assert.match(inbox(s)[1].text, new RegExp(`: desktop-two ${realpathSync(s.data)} .*--master desktop-two`));
  await drained(s);
});

test('a torn queue file is said by --inbox master, --unqueue and the runner, and one whose entries are no list is moved too', async (t) => {
  const s = short(t);
  const moved = /the start queue could not be read and was moved to /;
  for (const body of ['{ torn', '{"entries":{}}', 'null']) {
    for (const args of [['--inbox', 'master'], ['--unqueue', 'refund'], ['--starts']]) {
      writeFileSync(file(s), body);
      assert.match(run(s, args).stderr, moved, `${args[0]} on ${body}`);
      assert.equal(existsSync(file(s)), false);
    }
  }
  own(s, 'refund');
  const { pid } = queue(s).runner;
  withLock(file(s), () => writeFileSync(file(s), '{ torn'));
  await until('the runner ended', () => !alive(pid));
  assert.equal(inbox(s).length, 1);
  assert.match(inbox(s)[0].text, moved);
});

test('a queue that cannot be used is said and holds no start back', (t) => {
  const s = short(t);
  symlinkSync(join(s.home, 'nowhere'), file(s)); // a link to nothing: it reads as no file and refuses the write
  const res = own(s, 'refund', ['--now']);
  assert.equal(res.code, 0, res.stderr);
  assert.match(res.stderr, /the start queue could not be used \(.*dangling symlink.*\), so it held nothing back/);
  assert.match(res.stdout, /started refund/);
});

test('a start stops counting as recent after a minute', (t) => {
  const s = short(t);
  const now = Date.now();
  writeFileSync(file(s), JSON.stringify({ version: 1, recent: [now - 61_000, now - 5_000], entries: [] }));
  own(s, 'refund', ['--now']);
  const { recent } = queue(s);
  assert.equal(recent.length, 2);
  assert.equal(recent[0], now - 5_000);
});

test('a name held by a start that was cut off with no session is told as failed, never as registered', async (t) => {
  const s = short(t);
  own(s, 'refund');
  await stopped(s);
  writeFileSync(s.registry, JSON.stringify({ version: 1, workers: [{ name: 'refund', kind: 'bg', session: null, starter: 2 ** 22 + 1, started: '2026-12-25T00:00:00+00:00' }] }));
  floor(s, 0);
  run(s, ['--starts']);
  await until('the master was told', () => inbox(s).length);
  assert.equal(inbox(s)[0].kind, 'blocked');
  assert.match(inbox(s)[0].text, /did not start .*was cut off before it bound a session: --bind refund to its session, or --end refund/s);
  await drained(s);
});

// Round 2 of the review.
test("what a start came to waits in the queue file while the master's inbox is held, and the queue goes on", async (t) => {
  const s = short(t);
  s.env.ONSCOPE_LOCK_WAIT_MS = '200';
  own(s, 'one');
  own(s, 'two');
  const { pid } = queue(s).runner;
  const lock = `${inboxFile(s.data, 'master')}.lock`;
  mkdirSync(join(s.data, 'inbox'), { recursive: true });
  assert.ok(create(lock, `${process.pid} held`));
  floor(s, 0);
  await until('both started', () => bgStarts(s).length === 2 && !queue(s).entries.length);
  assert.ok(alive(pid), 'the held inbox did not end the runner');
  assert.deepEqual(inbox(s), []);
  assert.deepEqual(queue(s).mail.map((m) => m.text.split(' ')[0]), ['one', 'two']);
  rmSync(lock);
  await until('the master was told', () => inbox(s).length === 2);
  assert.match(inbox(s)[0].text, /^one left the start queue .*started one in a background session/s);
  await until('the runner ended', () => !alive(pid));
  assert.deepEqual(queue(s).mail, []);
});

test('mail a dead runner left is sent by the next one', async (t) => {
  const s = short(t);
  writeFileSync(file(s), JSON.stringify({ version: 1, runner: null, entries: [], mail: [{ text: 'refund left the start queue', kind: 'note' }] }));
  run(s, ['--starts']);
  await until('it was sent', () => inbox(s).length === 1);
  await until('the runner ended', () => queue(s).runner === null);
});

test('one runner has the queue: a second look starts none, and one the file no longer names ends', async (t) => {
  const s = short(t);
  own(s, 'one');
  const { pid } = queue(s).runner;
  own(s, 'two');
  run(s, ['--starts']);
  assert.equal(queue(s).runner.pid, pid);
  await until('it wrote its start time', () => queue(s).runner.start);
  own(s, 'three');
  assert.equal(queue(s).runner.pid, pid);
  edit(s, (q) => { q.runner = { pid: process.pid, start: readStarts([process.pid]).get(process.pid), at: Date.now() }; });
  await until('the first one ended', () => !alive(pid));
  assert.equal(queue(s).entries.length, 3);
});

test('a runner with no start time is trusted only moments after its spawn', async (t) => {
  const s = short(t);
  own(s, 'refund');
  await stopped(s);
  edit(s, (q) => { q.runner = { pid: process.pid, start: '', at: Date.now() }; });
  run(s, ['--starts']);
  assert.equal(queue(s).runner.pid, process.pid);
  edit(s, (q) => { q.runner.at = Date.now() - 16_000; });
  run(s, ['--starts']);
  assert.notEqual(queue(s).runner.pid, process.pid);
});

test('a start waits for a queue lock held longer than one wait, and is still gated', async (t) => {
  const s = short(t);
  own(s, 'one');
  await stopped(s);
  const lock = `${file(s)}.lock`;
  assert.ok(create(lock, `${process.pid} held`));
  // The start itself lets go of it as its second wait begins (withLock makes the folder at the start of each), so no
  // slow machine changes the order (#1425).
  preload(s, `import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
const [lock, dir] = ${JSON.stringify([lock, s.data])};
const { linkSync, mkdirSync } = fs;
let waits = 0;
fs.linkSync = (from, to) => { if (to === lock) waits ||= 1; return linkSync(from, to); };
fs.mkdirSync = (path, ...rest) => { if (path === dir && waits === 1) { waits = 2; fs.rmSync(lock); } return mkdirSync(path, ...rest); };
if (process.argv[2] !== 'run') syncBuiltinESMExports();`);
  s.env.ONSCOPE_LOCK_WAIT_MS = '200';
  const res = own(s, 'two');
  assert.match(res.stdout, /^two is not started yet/, res.stderr);
  assert.deepEqual(bgStarts(s), []);
});

test('an entry of a wrong shape is said and the file kept aside, the others stay', async (t) => {
  const s = short(t);
  own(s, 'one');
  await stopped(s);
  edit(s, (q) => { q.entries.push({ id: 'x', name: 'two', argv: 'no list' }); });
  const { stderr } = run(s, ['--starts']);
  const [, kept] = /^1 start in the start queue could not be read and does not start by itself: the file as it was is kept in (.*)$/m.exec(stderr) ?? [];
  assert.ok(kept, stderr);
  assert.equal(JSON.parse(readFileSync(kept, 'utf8')).entries[1].name, 'two');
  assert.deepEqual(queue(s).entries.map((e) => e.name), ['one']);
});

test('--starts and --unqueue run only in the master', (t) => {
  const s = short(t);
  own(s, 'one');
  const tree = join(s.repo, 'elsewhere');
  mkdirSync(tree);
  for (const args of [['--starts'], ['--unqueue', 'one']]) {
    assert.match(run(s, args, { ONSCOPE_MASTER: '', CLAUDE_CODE_SESSION_ID: 'a-worker-session' }).stderr, /this is not an onscope master session/);
    assert.match(run({ ...s, cwd: tree }, args).stderr, /the master runs in /);
  }
  assert.equal(queue(s).entries.length, 1);
});

test('a runner named between the reading of the start times and the lock is read again, never doubled', async (t) => {
  const s = short(t);
  own(s, 'one');
  await stopped(s);
  edit(s, (q) => { q.runner = null; });
  const named = queue(s);
  named.runner = { pid: process.pid, start: readStarts([process.pid]).get(process.pid), at: 0 };
  const lock = `${file(s)}.lock`;
  assert.ok(create(lock, `${process.pid} held`));
  // --starts reads "no runner", then asks for the lock: as it first does, the file gets a runner and the lock is let go.
  preload(s, `import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
const [lock, file, named] = ${JSON.stringify([lock, file(s), JSON.stringify(named)])};
const { linkSync } = fs;
let asked = false;
fs.linkSync = (from, to) => {
  if (to === lock && !asked) {
    asked = true;
    fs.writeFileSync(file, named);
    fs.rmSync(lock);
  }
  return linkSync(from, to);
};
if (process.argv[2] !== 'run') syncBuiltinESMExports();`);
  const res = run(s, ['--starts']);
  assert.match(res.stdout, /1\. one /, res.stderr);
  assert.equal(queue(s).runner.pid, process.pid);
  edit(s, (q) => { q.runner = null; }); // this process is no runner to wait for at the end
});

test('--now on a start the runner is on starts no second one', async (t) => {
  const s = short(t);
  own(s, 'refund');
  await stopped(s);
  edit(s, (q) => { q.entries[0].state = 'starting'; q.runner = { pid: process.pid, start: readStarts([process.pid]).get(process.pid), at: 0 }; });
  const res = own(s, 'refund', ['--now']);
  assert.notEqual(res.code, 0);
  assert.match(res.stderr, /refund is starting now, from the start queue: --end refund once it runs/);
  assert.deepEqual(bgStarts(s), []);
  assert.equal(queue(s).entries.length, 1);
  edit(s, (q) => { q.runner = null; });
  assert.equal(own(s, 'refund', ['--now']).code, 0);
  assert.deepEqual(bgStarts(s), ['refund']);
});

test('a queued start waits while another start holds its name, and goes on once that is gone', async (t) => {
  const s = short(t);
  own(s, 'refund');
  const none = readFileSync(s.registry, { encoding: 'utf8', flag: 'a+' }) || JSON.stringify({ version: 1, workers: [] });
  writeFileSync(s.registry, JSON.stringify({ version: 1, workers: [{ name: 'refund', kind: 'bg', session: null, starter: process.pid, started: '2026-12-25T00:00:00+00:00' }] }));
  floor(s, 0);
  await until('it waits for the name', () => /another start under the name refund is under way/.test(queue(s).entries[0]?.why));
  assert.deepEqual([bgStarts(s), inbox(s)], [[], []]);
  writeFileSync(s.registry, none);
  await until('it started', () => bgStarts(s).length === 1);
  await drained(s);
});
