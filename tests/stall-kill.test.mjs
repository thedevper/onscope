// #697: wake.mjs endGroups on real processes. A made-up background shell that ignores SIGTERM is ended by SIGKILL after
// the 5 s grace; a group whose pid, start time or command differ from the ones listed (a reused pid), a group holding a
// claude process (the daemon supervisor) and the worker session itself are never signalled.
import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { endGroups, GRACE_MS, GRACE_STEP_MS, PS_TREE, psRows } from '../scripts/lib/wake.mjs';
import { tempDir } from './helpers.mjs';

const run = (argv, timeoutMs) => new Promise((done) => execFile(argv[0], argv.slice(1), { timeout: timeoutMs, encoding: 'utf8' }, (err, stdout, stderr) => done({ exitCode: err ? (typeof err.code === 'number' ? err.code : 1) : 0, stdout, stderr })));
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

// A process that leads its own group, its parent gone (as `claude stop` leaves a background shell: under pid 1, so it
// is reaped at its end, never a zombie of this test), running `script` with `args`.
const started = [];
function lead(script, ...args) {
  const pid = Number(execFileSync('/usr/bin/perl', ['-e', 'my $p = fork; if (!$p) { setpgrp(0, 0); open STDIN, "</dev/null"; open STDOUT, ">/dev/null"; open STDERR, ">/dev/null"; exec @ARGV; exit 1 } print $p', script, ...args], { encoding: 'utf8' }));
  started.push(pid);
  return pid;
}
after(() => { for (const pid of started) try { process.kill(-pid, 'SIGKILL'); } catch {} });

async function rowOf(pid) {
  for (let i = 0; i < 50; i++) {
    const r = psRows((await run(PS_TREE, 5_000)).stdout).find((x) => x.pid === pid && x.pgid === pid);
    if (r && !/perl/.test(r.command)) return r;
    await pause(50);
  }
  throw new Error(`no process ${pid}`);
}
const alive = (pid) => { try { return process.kill(pid, 0), true; } catch { return false; } };

function deafScript(dir, name = 'deaf.sh') {
  const f = join(dir, name);
  writeFileSync(f, "#!/bin/sh\ntrap '' TERM\n: > \"$0.ready\"\ni=0; while [ $((i += 1)) -le 300 ]; do sleep 1; done\n");
  chmodSync(f, 0o755);
  return f;
}
// A deaf script's group, once its trap is set (its ready file written): a SIGTERM sent before that would end it.
async function leadDeaf(script, ...args) {
  const pid = lead(script, ...args);
  for (let i = 0; i < 200 && !existsSync(`${script}.ready`); i++) await pause(25);
  if (!existsSync(`${script}.ready`)) throw new Error(`${script} never set its trap`);
  return pid;
}

test('a group that ignores SIGTERM gets SIGKILL after the 5 s grace, and is gone', { timeout: 30_000 }, async () => {
  const pid = await leadDeaf(deafScript(tempDir()));
  const g = await rowOf(pid);
  const waited = [];
  const t0 = Date.now();
  const r = await endGroups(run, [g], { pause: async (ms) => (waited.push(ms), pause(ms)) });
  assert.equal(waited.reduce((a, b) => a + b, 0) >= GRACE_MS, true, 'the grace ran its 5 s');
  assert.ok(Date.now() - t0 >= GRACE_MS, 'SIGKILL only after the grace');
  assert.deepEqual(r.killed.map((x) => x.pid), [pid]);
  assert.deepEqual([r.termed, r.refused, r.left], [[], [], []]);
  for (let i = 0; i < 40 && alive(pid); i++) await pause(50);
  assert.equal(alive(pid), false);
});

test('without a pause (no grace) a group that ignores SIGTERM is left, never sent SIGKILL', { timeout: 30_000 }, async () => {
  const pid = await leadDeaf(deafScript(tempDir()));
  const g = await rowOf(pid);
  const r = await endGroups(run, [g]);
  assert.deepEqual(r.left.map((x) => x.pid), [pid]);
  assert.deepEqual(r.killed, []);
  await pause(300);
  assert.equal(alive(pid), true);
});

test('a group that ends on SIGTERM gets no SIGKILL', { timeout: 30_000 }, async () => {
  const pid = lead('/bin/sleep', '60');
  const g = await rowOf(pid);
  const r = await endGroups(run, [g], { pause });
  assert.deepEqual(r.termed.map((x) => x.pid), [pid]);
  assert.deepEqual(r.killed, []);
});

test('a reused pid (another start time or command than listed) is never signalled', { timeout: 30_000 }, async () => {
  const pid = await leadDeaf(deafScript(tempDir()));
  const g = await rowOf(pid);
  for (const listed of [{ ...g, start: 'Sat Nov 28 10:00:00 2026' }, { ...g, command: `${g.command} --other` }]) {
    const r = await endGroups(run, [listed], { pause });
    assert.deepEqual(r.ended, [listed], 'not the one listed: taken as gone, not signalled');
    assert.deepEqual([r.termed, r.killed, r.left], [[], [], []]);
    assert.equal(alive(pid), true);
    assert.equal((await rowOf(pid)).command, g.command, 'still the same process: no SIGTERM reached it either');
  }
});

test('the daemon supervisor (a claude process in the group) and the worker session itself are never signalled', { timeout: 30_000 }, async () => {
  const dir = tempDir();
  // A made-up `claude daemon run`: its command names claude.
  const claude = deafScript(dir, 'claude');
  const daemon = await leadDeaf(claude, 'daemon', 'run');
  const d = await rowOf(daemon);
  assert.match(d.command, /\/claude daemon run$/);
  const session = await leadDeaf(deafScript(dir));
  const s = await rowOf(session);
  const r = await endGroups(run, [d, s], { pause, spare: new Set([session]) });
  assert.deepEqual(r.refused.map((x) => x.pid), [daemon, session]);
  assert.deepEqual([r.termed, r.killed, r.left], [[], [], []]);
  await pause(300);
  assert.equal(alive(daemon), true);
  assert.equal(alive(session), true);
  // The installed binary's form, `…/claude/versions/<version> …`, is a claude process too.
  const versions = join(tempDir(), 'claude', 'versions');
  mkdirSync(versions, { recursive: true });
  const bin = await leadDeaf(deafScript(versions, '2.1.0'), '-p', '--output-format', 'stream-json');
  const b = await rowOf(bin);
  assert.deepEqual((await endGroups(run, [b], { pause })).refused.map((x) => x.pid), [bin]);
  assert.equal(alive(bin), true);
  // pid 1 and a non-number are refused before any read.
  const low = await endGroups(run, [{ pid: 1, start: d.start, command: d.command }], { pause });
  assert.deepEqual(low.termed, []);
});

test('a job the shell started in a group of its own outlives the group kill unsignalled, and is named as a stray', { timeout: 30_000 }, async () => {
  const dir = tempDir();
  // A shell that starts a job in its own group (as job control or `timeout` does), then waits.
  const sh = join(dir, 'jobs.sh');
  writeFileSync(sh, `#!/bin/sh\n/usr/bin/perl -e 'setpgrp(0, 0); open my $f, ">", "$ARGV[0]"; close $f; exec "/bin/sleep", "60"' "$0.job" &\nwait\n`);
  chmodSync(sh, 0o755);
  const pid = lead(sh);
  for (let i = 0; i < 200 && !existsSync(`${sh}.job`); i++) await pause(25);
  assert.ok(existsSync(`${sh}.job`), 'the job started');
  const g = await rowOf(pid);
  let jobRow;
  for (let i = 0; i < 50 && !jobRow; i++) {
    jobRow = psRows((await run(PS_TREE, 5_000)).stdout).find((x) => x.ppid === pid && x.pgid !== pid && /sleep 60$/.test(x.command));
    if (!jobRow) await pause(50);
  }
  assert.ok(jobRow, 'the job runs in a group of its own');
  started.push(jobRow.pid);
  const r = await endGroups(run, [g], { pause });
  assert.deepEqual(r.strays.map((x) => x.pid), [pid]);
  assert.deepEqual([r.termed, r.killed, r.left], [[], [], []]);
  for (let i = 0; i < 40 && alive(pid); i++) await pause(50);
  assert.equal(alive(pid), false, 'the shell group ended');
  assert.equal(alive(jobRow.pid), true, 'the job in its own group was not signalled');
});

// #854: under heavy load one ps read after the SIGTERM timed out (the run's 5 s limit), and endGroups gave up the
// SIGKILL: the deaf group was left running. A read that fails during the grace, at its end or after the SIGKILL is read
// again; only reads that keep failing leave the group. `failAt` names which PS_TREE reads after the SIGTERM fail.
const failing = (failAt) => {
  let termed = false;
  let n = 0;
  return async (argv, timeoutMs) => {
    if (argv[0] === '/bin/kill' && argv[1] === '-TERM') termed = true;
    if (termed && argv.join(' ') === PS_TREE.join(' ') && failAt.has(++n)) return { exitCode: 1, stdout: '', stderr: 'timed out' };
    return run(argv, timeoutMs);
  };
};
const GRACE_READS = GRACE_MS / GRACE_STEP_MS; // the grace's reads after the SIGTERM; the next is the first after the SIGKILL
for (const [what, failAt] of [['the first read of the grace', new Set([1])], ['the read at the grace\'s end', new Set([GRACE_READS])], ['the first read after the SIGKILL', new Set([GRACE_READS + 1])]]) {
  test(`a ps read that fails once (${what}) still ends a group that ignores SIGTERM with SIGKILL`, { timeout: 30_000 }, async () => {
    const pid = await leadDeaf(deafScript(tempDir()));
    const g = await rowOf(pid);
    const r = await endGroups(failing(failAt), [g], { pause });
    assert.deepEqual(r.killed.map((x) => x.pid), [pid]);
    assert.deepEqual([r.termed, r.refused, r.left], [[], [], []]);
    for (let i = 0; i < 40 && alive(pid); i++) await pause(50);
    assert.equal(alive(pid), false);
  });
}

test('ps reads that keep failing after the SIGTERM leave the group after two, never SIGKILL it blind', { timeout: 30_000 }, async () => {
  const pid = await leadDeaf(deafScript(tempDir()));
  const g = await rowOf(pid);
  let reads = 0;
  const failAll = failing({ has: () => true });
  const counted = (argv, ms) => (argv.join(' ') === PS_TREE.join(' ') && reads++, failAll(argv, ms));
  const r = await endGroups(counted, [g], { pause });
  assert.equal(reads, 3, 'the read before the SIGTERM, then two failed reads, and no more'); // under load each may take 5 s
  assert.deepEqual(r.left.map((x) => x.pid), [pid]);
  assert.deepEqual(r.killed, []);
  assert.equal(alive(pid), true);
});
