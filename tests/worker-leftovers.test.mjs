// After --end, what still runs on the worker's worktree (skills/master/scripts/lib/leftovers.mjs): stopped only with proof
// that the worker started it, checked again by start time and command before each signal; everything else is only named.
// Real processes and the real ps: the proof is what ps shows.
import assert from 'node:assert/strict';
import cp, { spawn } from 'node:child_process';
import { chmodSync, readFileSync, renameSync, symlinkSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { join } from 'node:path';
import { test } from 'node:test';
import { familyOf, processes, sortLeftovers, startedBefore, stopLeftovers } from '../skills/master/scripts/lib/leftovers.mjs';
import { real } from '../scripts/lib/paths.mjs';
import { readStarts } from '../scripts/lib/sessions.mjs';
import { ROOT, tempDir } from './helpers.mjs';
import { run, setup, start, workers } from './lib/worker-fixture.mjs';

const WAIT = 'setTimeout(() => {}, 600000)'; // longer than any test here takes, also on a loaded machine
const up = (k) => k.exitCode === null && k.signalCode === null;
// A process that waits, as the test's own child: it ends with the test whatever happens. It says "up" once its `js` ran.
async function child(t, args, { env = {}, cwd, bin = process.execPath } = {}) {
  const { CLAUDE_CODE_SESSION_ID: _, CLAUDE_PROJECT_DIR: _dir, ...clean } = process.env;
  // detached: no terminal, as Claude Code's Bash tool gives its commands none, also when the tests run in one.
  const k = spawn(bin, args, { cwd, env: { ...clean, ...env }, stdio: ['ignore', 'pipe', 'ignore'], detached: true });
  t.after(() => k.kill('SIGKILL'));
  // Its own "up", not the first output: script(1) echoes a ^D before the command under it runs (#1380).
  let said = '';
  await new Promise((r, no) => {
    k.stdout.on('data', (d) => (said += d).includes('up') && r());
    k.once('error', no).once('exit', () => no(new Error(`it ended before it said "up": ${JSON.stringify(said)}`)));
  });
  return k;
}
const node = (t, more, opts) => child(t, ['-e', `${opts?.js ?? ''}process.stdout.write('up');${WAIT}`, ...more], opts);
// The process list once `f` takes a row of it, and that row, read again while `k` runs: one ps that fails, or a child that
// starts late, under load is no missing process (#1380). After 10 minutes it fails here, not at the suite's limit.
async function listed(k, f = (p) => p.pid === k.pid) {
  const end = Date.now() + 600_000;
  while (up(k)) {
    if (Date.now() > end) throw new Error(`no row for pid ${k.pid} after 10 min`);
    const { rows } = processes();
    const row = rows.find(f);
    if (row) return { row, rows };
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error(`pid ${k.pid} ended before its row was seen`);
}
const settled = (k) => new Promise((r) => (up(k) ? k.once('exit', r) : r()));

test("--end stops a process with the worker's session id in its environment, and only names one without it", async (t) => {
  const s = setup();
  assert.equal(start(s, 'refund').code, 0);
  const [w] = workers(s);
  const env = { CLAUDE_CODE_SESSION_ID: w.session };
  const its = await node(t, [`${w.worktree}/server.mjs`], { env });
  // A dev server started inside the worktree by a relative path: only its PWD names it.
  const relative = await node(t, ['server.mjs'], { env: { ...env, PWD: w.worktree }, cwd: w.worktree });
  const owners = await node(t, [`${w.worktree}/notes.md`]);
  // The id as an argument is no proof.
  const looksLike = await node(t, [`${w.worktree}/a`, `CLAUDE_CODE_SESSION_ID=${w.session}`]);
  const elsewhere = await node(t, ['server.mjs'], { env: { ...env, PWD: s.home }, cwd: s.home });
  // Started in the worktree, works elsewhere now: a server that left it.
  const left = await node(t, ['server.mjs'], { env: { ...env, PWD: w.worktree }, cwd: w.worktree, js: "process.chdir('/');" });
  const res = run(s, ['--end', 'refund']);
  assert.equal(res.code, 0, res.stderr);
  await Promise.all([settled(its), settled(relative)]);
  assert.deepEqual([its, relative].map((k) => k.signalCode), ['SIGTERM', 'SIGTERM']);
  assert.ok([owners, looksLike, elsewhere, left].every(up), res.stdout);
  const [, stopped] = /^leftovers refund started, .*?signal: (.*)$/m.exec(res.stdout) ?? [];
  assert.deepEqual([...(stopped ?? '').matchAll(/stopped: pid (\d+) /g)].map((m) => Number(m[1])).sort(), [its.pid, relative.pid].sort(), res.stdout);
  const [named] = /^still running .*$/m.exec(res.stdout) ?? [''];
  assert.deepEqual([...named.matchAll(/pid (\d+) \(/g)].map((m) => Number(m[1])).sort(), [owners.pid, looksLike.pid].sort(), res.stdout);
  assert.match(named, /None of these was stopped/);
});

// #1390: a hook's job carries the session id and works in the worktree, as a leftover does. Claude Code gives a hook
// CLAUDE_PROJECT_DIR, and a Bash command none of its own (measured with 2.1.358).
test("--end only names what a hook of the user's started, before the stop or by it, and still stops the worker's server", async (t) => {
  const s = setup();
  assert.equal(start(s, 'refund').code, 0);
  const [w] = workers(s);
  const env = { CLAUDE_CODE_SESSION_ID: w.session };
  const server = await node(t, ['server.mjs'], { env, cwd: w.worktree });
  // The worker's claude was started from another folder's hook: its commands carry that folder's marker.
  const inherited = await node(t, ['server.mjs'], { env: { ...env, CLAUDE_PROJECT_DIR: s.home }, cwd: w.worktree });
  const atStart = await node(t, ['sync.mjs', 'pull'], { env: { ...env, CLAUDE_PROJECT_DIR: w.worktree }, cwd: w.worktree });
  const claude = await node(t, []);
  s.session(claude.pid, { sessionId: w.session, jobId: 'ab12cd34', cwd: w.worktree, kind: 'bg', name: 'refund', status: 'idle', procStart: readStarts([claude.pid]).get(claude.pid) });
  // `claude stop` runs the SessionEnd hook: a detached job, here with no marker, so only its start after the stop tells.
  const pidFile = join(tempDir(), 'pid');
  const fake = join(s.bin, 'claude');
  const hook = join(tempDir(), 'claude.mjs');
  writeFileSync(hook, `import { spawn, spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
if (process.argv[2] === 'stop') {
  const k = spawn(process.execPath, ['-e', ${JSON.stringify(WAIT)}, 'push'], { cwd: ${JSON.stringify(w.worktree)}, env: { ...process.env, CLAUDE_CODE_SESSION_ID: ${JSON.stringify(w.session)} }, stdio: 'ignore', detached: true });
  writeFileSync(${JSON.stringify(pidFile)}, String(k.pid));
  k.unref();
}
process.exit(spawnSync(${JSON.stringify(`${fake}.real`)}, process.argv.slice(2), { stdio: 'inherit' }).status ?? 1);
`);
  renameSync(fake, `${fake}.real`);
  writeFileSync(fake, `#!/bin/sh\nexec '${process.execPath}' '${hook}' "$@"\n`);
  chmodSync(fake, 0o755);
  const res = run(s, ['--end', 'refund']);
  const atEnd = Number(readFileSync(pidFile, 'utf8'));
  t.after(() => quietKill(atEnd));
  assert.equal(res.code, 0, res.stderr);
  await Promise.all([settled(server), settled(inherited)]);
  assert.ok(up(atStart), res.stdout);
  assert.doesNotThrow(() => process.kill(atEnd, 0), res.stdout);
  const [named] = /^still running .*$/m.exec(res.stdout) ?? [''];
  assert.deepEqual([...named.matchAll(/pid (\d+) \(/g)].map((m) => Number(m[1])).sort(), [atStart.pid, atEnd].sort(), res.stdout);
});

test("what runs under a hook's job is only named, and a child an old server starts after the stop is the server's", async (t) => {
  const k = await node(t, []);
  const hook = await node(t, [], { env: { CLAUDE_PROJECT_DIR: '/w/refund' } });
  const kid = await node(t, []);
  const family = readStarts([k.pid, hook.pid, kid.pid]);
  const [real_, hooks] = [(await listed(k)).row, (await listed(hook)).row];
  const sort = (parent, more) => sortLeftovers([parent, { pid: kid.pid, ppid: parent.pid, cmd: 'node /w/refund/a.mjs' }], { tree: '/w/refund', repo: '/w/main', names: (c) => c.includes('/w/refund/'), sessions: [], family, ...more }).mine.map((p) => p.pid);
  assert.deepEqual(sort(hooks), []);
  assert.deepEqual(sort(real_), [kid.pid]);
  const old = new Map([[k.pid, family.get(k.pid)]]);
  assert.deepEqual(sort(real_, { before: old }), [kid.pid]);
  assert.deepEqual(sort(real_, { before: new Map() }), []);
  const failed = sortLeftovers([real_], { tree: '/w/refund', names: () => true, sessions: [], family, before: undefined });
  assert.deepEqual([failed.mine.length, failed.unread], [0, ['what ran before its claude was stopped']]);
  assert.equal(startedBefore().get(k.pid), family.get(k.pid));
  badPs(t, '-axww');
  assert.equal(startedBefore(), undefined, 'a failed ps is no empty list');
});

// Apple's own shells, whose environment macOS hides. Measured on a real claude (2.1.358): a Bash command's shell first reads
// a snapshot, an async hook's does not, and each is the claude's own child.
test("a hook's job still under the claude at the stop is only named, its environment hidden or not, and a Bash command's is stopped", async (t) => {
  const tree = real(tempDir());
  writeFileSync(join(tree, 'hook.sh'), 'sleep 600; :\n');
  const hook = { CLAUDE_PROJECT_DIR: tree };
  const jobs = {
    script: [['/bin/bash', join(tree, 'hook.sh')], hook],
    inline: [['/bin/sh', '-c', `sleep 600; : ${tree}/`], hook],
    // Its environment can be read, and what runs under it is Apple's own.
    readable: [[process.execPath, '-e', `require('child_process').spawn('/bin/sh', ['-c', 'sleep 600; : ${tree}/under'], { stdio: 'ignore', env: {} });${WAIT}`], hook],
    bash: [['/bin/bash', '-c', `source /u/.claude/shell-snapshots/snapshot-bash-1.sh 2>/dev/null || true; sleep 600; : ${tree}/`], {}],
  };
  const js = `for (const [[bin, ...args], env] of ${JSON.stringify(Object.values(jobs))}) require('child_process').spawn(bin, args, { stdio: 'ignore', env: { ...process.env, ...env } });`;
  const claude = await node(t, [], { js });
  const { rows } = await listed(claude, (p) => p.cmd.includes(`${tree}/under`) && p.cmd.startsWith('/bin/sh'));
  const under_ = rows.filter((p) => p.pid !== claude.pid && (p.ppid === claude.pid || p.cmd.includes(`${tree}/under`)));
  t.after(() => { for (const p of processes().rows.filter((x) => under_.some((u) => u.pid === x.pid || u.pid === x.ppid))) quietKill(p.pid); });
  const bash = under_.find((p) => p.cmd.includes('/shell-snapshots/'));
  assert.equal(under_.length, 5);
  const family = familyOf(claude.pid, readStarts([claude.pid]).get(claude.pid));
  const before = startedBefore();
  claude.kill('SIGKILL');
  // The hook itself ends too, and leaves what it started with nothing above it that shows a hook.
  const parent = under_.find((p) => p.cmd.startsWith(process.execPath)).pid;
  quietKill(parent);
  await settled(claude);
  while (processes().rows.some((p) => p.pid === parent)) await new Promise((r) => setTimeout(r, 50));
  const { mine, others } = sortLeftovers(processes().rows, { tree, names: (c) => c.includes(`${tree}/`), sessions: [], family, before });
  assert.deepEqual(mine.map((p) => p.pid), [bash.pid]);
  assert.ok(others.length >= 3, JSON.stringify(others));
});

test("a server is only named when what runs under it is a hook's, by the worktree's real path too", async (t) => {
  const tree = join(tempDir(), 'link');
  const dir = real(tempDir());
  symlinkSync(dir, tree);
  const k = await node(t, []);
  const hook = await node(t, [], { env: { CLAUDE_PROJECT_DIR: dir } });
  const family = readStarts([k.pid, hook.pid]);
  const [row, kid] = [(await listed(k)).row, (await listed(hook)).row];
  const sort = (rows) => sortLeftovers(rows, { tree, names: (c) => c === row.cmd, sessions: [], family }).mine.map((p) => p.pid);
  assert.deepEqual(sort([row]), [k.pid]);
  assert.deepEqual(sort([row, { ...kid, ppid: k.pid }]), []);
});

test('a failed reading of the environments stops nothing, also what ran under the claude', { skip: process.platform === 'linux' && 'read from /proc there' }, async (t) => {
  const k = await node(t, ['/w/refund/a']);
  const { row } = await listed(k);
  const sort = () => sortLeftovers([row], { tree: '/w/refund', names: () => true, sessions: [], family: readStarts([k.pid]) });
  assert.equal(sort().mine.length, 1);
  badPs(t, '-E');
  assert.deepEqual([sort().mine.length, sort().unread], [0, ["the processes' environments"]]);
});

test("--end stops what ran under the worker's own claude, with no session id to read", async (t) => {
  const s = setup();
  assert.equal(start(s, 'refund').code, 0);
  const [w] = workers(s);
  // The worker's claude, and a child of it; the fake `claude stop` only removes the session file.
  const claude = await node(t, [], { js: `require('child_process').spawn(process.execPath, ['-e', ${JSON.stringify(WAIT)}, ${JSON.stringify(`${w.worktree}/server.mjs`)}], { stdio: 'ignore' });` });
  const { pid } = (await listed(claude, (p) => p.ppid === claude.pid)).row;
  s.session(claude.pid, { sessionId: w.session, jobId: 'ab12cd34', cwd: w.worktree, kind: 'bg', name: 'refund', status: 'idle', procStart: readStarts([claude.pid]).get(claude.pid) });
  const res = run(s, ['--end', 'refund']);
  assert.equal(res.code, 0, res.stderr);
  assert.match(res.stdout, new RegExp(`stopped: pid ${pid} \\(ppid ${claude.pid}\\)`));
  assert.ok(up(claude), 'the parent does not name the worktree, so it is left alone');
});

test('an editor, an open shell and a claude are never stopped, whatever the proof', async (t) => {
  const tree = '/w/refund';
  const { pid } = await node(t, []);
  const family = readStarts([pid]);
  const sort = (cmd) => sortLeftovers([{ pid, ppid: 1, cmd }], { tree, names: () => true, sessions: [], family });
  for (const cmd of [`vim ${tree}/a`, `/opt/homebrew/bin/nvim ${tree}/a`, `code ${tree}`, `/Applications/Zed.app/Contents/MacOS/zed ${tree}`, '-zsh', '/bin/zsh -il', 'bash', `claude --resume x ${tree}`, `/u/.local/bin/claude -p ${tree}`,
    `node /usr/lib/node_modules/@anthropic-ai/claude-code/cli.js -p ${tree}`, `gvim ${tree}`, `code-insiders ${tree}`, `/opt/rustrover/bin/rustrover.sh ${tree}`, 'bash --norc -i', 'zsh -f', 'zsh -o vi', 'bash --rcfile /x/rc', 'fish -C true', 'sh -s',
    `tmux new -d -c ${tree}`, `tmux: server ${tree}`, `redis-server ${tree}/r.conf`, `java -cp ${tree} org.gradle.launcher.daemon.bootstrap.GradleDaemon`, `ssh: ${tree}/mux [mux]`, `gpg-agent --homedir ${tree}`, `adb -L ${tree} fork-server`]) assert.equal(sort(cmd).mine.length, 0, cmd);
  for (const cmd of [`node ${tree}/vim`, `/bin/zsh -c ${tree}/run.sh`, `bash ${tree}/run.sh`, `zsh -lc ${tree}/run.sh`, `bash --norc ${tree}/run.sh`, `bash -o pipefail -c ${tree}/x`, `node ${tree}/claude-code/cli.json`, `/opt/x/Python.app/Contents/MacOS/Python ${tree}/s.py`]) assert.equal(sort(cmd).mine.length, 1, cmd);
  // The pid was given out again since the family was read: no proof.
  assert.equal(sortLeftovers([{ pid, ppid: 1, cmd: `node ${tree}` }], { tree, names: () => true, sessions: [], family: new Map([[pid, 'Thu Jan 1 00:00:00 1970']]) }).mine.length, 0);
});

test('a pid whose start time or command differs at the second check gets no signal, and one that ignores SIGTERM is killed', async (t) => {
  const k = await node(t, ['/w/refund/a']);
  const { row } = await listed(k);
  const start_ = readStarts([k.pid]).get(k.pid);
  assert.ok(start_);
  assert.deepEqual(stopLeftovers([{ ...row, start: 'Thu Jan 1 00:00:00 1970' }]).map((p) => p.how), ['gone by itself']);
  assert.deepEqual(stopLeftovers([{ ...row, cmd: 'node other', start: start_ }]).map((p) => p.how), ['gone by itself']);
  await new Promise((r) => setTimeout(r, 100));
  assert.ok(up(k));
  const deaf = await node(t, ['/w/refund/b'], { js: "process.on('SIGTERM', () => {});" });
  const deafRow = { ...(await listed(deaf)).row, start: readStarts([deaf.pid]).get(deaf.pid) };
  assert.deepEqual(stopLeftovers([deafRow], { graceMs: 300 }).map((p) => p.how), ['stopped with SIGKILL']);
});

test("a process on a terminal is only named, whatever the proof", { skip: process.platform === 'linux' && "script(1) takes other arguments there" }, async (t) => {
  // script(1) gives its command a terminal of its own.
  const k = await child(t, ['-q', '/dev/null', process.execPath, '-e', `process.stdout.write('up');${WAIT}`, '/w/refund/a'], { bin: '/usr/bin/script' });
  const { row } = await listed(k, (p) => p.ppid === k.pid);
  t.after(() => quietKill(row.pid));
  const { mine, others } = sortLeftovers([row], { tree: '/w/refund', names: () => true, sessions: [], family: readStarts([row.pid]) });
  assert.deepEqual([mine.length, others.length], [0, 1]);
});

test("the worker's family reaches a child's child", async (t) => {
  const js = "const k = require('child_process').spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { stdio: 'ignore' }); process.stdout.write(String(k.pid));";
  const k = spawn(process.execPath, ['-e', `const k = require('child_process').spawn(process.execPath, ['-e', ${JSON.stringify(js + WAIT)}], { stdio: ['ignore', 'inherit', 'ignore'] });${WAIT}`], { stdio: ['ignore', 'pipe', 'ignore'] });
  const grand = Number(await new Promise((r) => k.stdout.once('data', r)));
  let family = new Map();
  t.after(() => { for (const p of [k.pid, grand, ...family.keys()]) quietKill(p); });
  const started = readStarts([k.pid]).get(k.pid);
  family = familyOf(k.pid, started);
  assert.ok(family.has(grand));
  assert.equal(family.has(process.pid), false, 'the process that asks is no part of it');
  // The pid given out again since the session's record was written, or a record with no start time: no family.
  assert.equal(familyOf(k.pid, 'Thu Jan 1 00:00:00 1970').size, 0);
  assert.equal(familyOf(k.pid, undefined).size, 0);
  badPs(t, '-axww');
  assert.equal(familyOf(k.pid, started), undefined, 'a failed ps is no empty family');
});

// ps that fails for the calls whose arguments hold `word`, and is the real one for the rest.
function badPs(t, word) {
  const bin = join(tempDir(), 'ps');
  writeFileSync(bin, `#!/bin/sh\ncase " $* " in *" ${word} "*) echo 'ps: broken' >&2; exit 1 ;; esac\nexec /bin/ps "$@"\n`);
  chmodSync(bin, 0o755);
  const was = process.env.ONSCOPE_PS;
  process.env.ONSCOPE_PS = bin;
  t.after(() => (was === undefined ? delete process.env.ONSCOPE_PS : (process.env.ONSCOPE_PS = was)));
  return bin;
}

test('a ps that fails at the second check is said, never read as ended, and the process gets no signal', async (t) => {
  const k = await node(t, ['/w/refund/a']);
  const row = { ...(await listed(k)).row, start: readStarts([k.pid]).get(k.pid) };
  badPs(t, '-ww');
  assert.deepEqual(stopLeftovers([row]).map((p) => p.how), ['not stopped (ps could not be read)']);
  await new Promise((r) => setTimeout(r, 200));
  assert.ok(up(k));
});

test('--end says when the environments could not be read, and stops nothing on that proof', { skip: process.platform === 'linux' && 'read from /proc there' }, async (t) => {
  const s = setup();
  assert.equal(start(s, 'refund').code, 0);
  const [w] = workers(s);
  const k = await node(t, [`${w.worktree}/server.mjs`], { env: { CLAUDE_CODE_SESSION_ID: w.session } });
  const res = run(s, ['--end', 'refund'], { ONSCOPE_PS: badPs(t, '-E') });
  assert.equal(res.code, 0, res.stderr);
  assert.match(res.stdout, /^the processes' environments could not be read, so a leftover refund started may be missing here or only named$/m);
  assert.match(res.stdout, new RegExp(`^still running .*pid ${k.pid} `, 'm'));
  assert.ok(up(k));
});

// A server the worker started, and what runs under it: `kid` is the child's environment, or undefined for the parent's own.
async function served(t, kid) {
  const env = { CLAUDE_CODE_SESSION_ID: 'the-worker' };
  const js = `require('child_process').spawn(process.execPath, ['-e', ${JSON.stringify(WAIT)}], { stdio: 'ignore', env: ${kid ? JSON.stringify(kid) : 'process.env'} });`;
  const k = await node(t, ['/w/refund/server.mjs'], { env, js });
  const { row: child_, rows } = await listed(k, (p) => p.ppid === k.pid);
  t.after(() => quietKill(child_.pid));
  return sortLeftovers(rows, { tree: '/w/refund', names: (c) => c.includes('/w/refund/server.mjs'), sessions: ['the-worker'], family: new Map() }).mine.map((p) => p.pid).includes(k.pid);
}
const quietKill = (pid) => {
  try {
    process.kill(pid, 'SIGKILL');
  } catch {}
};

test('a server that runs something for another session, or for no session, is only named', async (t) => {
  assert.equal(await served(t), true, 'all under it is the worker\'s');
  assert.equal(await served(t, { CLAUDE_CODE_SESSION_ID: 'another' }), false);
  assert.equal(await served(t, {}), false);
});

test('a process that carries another session\'s id is not the worker\'s, though it ran under its claude', async (t) => {
  const k = await node(t, ['/w/refund/a'], { env: { CLAUDE_CODE_SESSION_ID: 'another' } });
  const rows = [(await listed(k)).row];
  const sort = (sessions) => sortLeftovers(rows, { tree: '/w/refund', names: () => true, sessions, family: readStarts([k.pid]) }).mine.length;
  assert.equal(sort(['the-worker']), 0);
  assert.equal(sort(['another']), 1);
});

// Each reading takes as long as it takes: the limits on one (5 s for the start times) are not what the test below asks,
// and a loaded machine passes them (#1436).
function noTimeLimits(t) {
  const real_ = cp.spawnSync;
  cp.spawnSync = (cmd, args, opts) => real_(cmd, args, { ...opts, timeout: undefined });
  syncBuiltinESMExports();
  t.after(() => {
    cp.spawnSync = real_;
    syncBuiltinESMExports();
  });
}

test('a failed reading of the terminals, the folders or the start times is said, and stops nothing', async (t) => {
  noTimeLimits(t);
  const k = await node(t, ['server.mjs'], { env: { CLAUDE_CODE_SESSION_ID: 'the-worker' }, cwd: ROOT });
  const rows = [(await listed(k)).row];
  const sort = (names) => sortLeftovers(rows, { tree: ROOT, names: () => names, sessions: ['the-worker'], family: new Map() });
  assert.deepEqual([sort(true), sort(false)].map((r) => [r.mine.length, r.unread]), [[1, []], [1, []]]);
  if (process.platform !== 'linux') {
    process.env.ONSCOPE_LSOF = '/usr/bin/false';
    t.after(() => delete process.env.ONSCOPE_LSOF);
    assert.deepEqual([sort(false).mine.length, sort(false).unread], [0, ["the processes' folders"]]);
  }
  // Start times come from readStarts' own ps, so more pids than its command line takes stand in for one that fails.
  const many = [...rows, ...Array.from({ length: 200_000 }, (_, i) => ({ pid: 1e7 + i, ppid: k.pid, cmd: 'x' }))];
  assert.ok(sortLeftovers(many, { tree: ROOT, names: (c) => c !== 'x', sessions: [], family: readStarts([k.pid]) }).unread.includes("the processes' start times"));
  badPs(t, 'pid=,tty=');
  const { mine, others, unread } = sort(true);
  assert.deepEqual([mine.length, others.length, unread], [0, 1, ["the processes' terminals"]]);
});

test('a wrapper with a shared server, an editor or a claude under it is only named, also when that one is no row to look at', async (t) => {
  const k = await node(t, []);
  const kid = await node(t, []);
  const family = readStarts([k.pid, kid.pid]);
  const sort = (cmd, skip) => sortLeftovers([{ pid: k.pid, ppid: 1, cmd: 'node /w/refund/run.mjs' }, { pid: kid.pid, ppid: k.pid, cmd }], { tree: '/w/refund', names: (c) => c.includes('/w/refund/'), sessions: [], family, skip });
  assert.equal(sort('node web.mjs').mine.length, 1);
  for (const cmd of ['redis-server *:6379', 'tmux: server', 'vim notes.md', 'claude -p x']) assert.equal(sort(cmd).mine.length, 0, cmd);
  const { mine, others } = sort('claude daemon run', (p) => p.pid === kid.pid);
  assert.deepEqual([mine.length, others.map((p) => p.pid)], [0, [k.pid]]);
});

test('a look that outlasts the wait is not the last word: one more follows it', async (t) => {
  const k = await node(t, ['/w/refund/a'], { js: "process.on('SIGTERM', () => {});" });
  const { row } = await listed(k);
  const dir = tempDir();
  // The command look of the 4th call (the first after SIGKILL) takes longer than the 2 s wait and still shows the process.
  writeFileSync(join(dir, 'row'), `${k.pid} ${row.cmd}\n${process.pid} node\n`);
  writeFileSync(join(dir, 'ps'), `#!/bin/sh\necho x >> '${dir}/calls'\nif [ "$(wc -l < '${dir}/calls')" -eq 4 ]; then sleep 2.2; cat '${dir}/row'; exit 0; fi\nexec /bin/ps "$@"\n`);
  chmodSync(join(dir, 'ps'), 0o755);
  process.env.ONSCOPE_PS = join(dir, 'ps');
  t.after(() => delete process.env.ONSCOPE_PS);
  assert.deepEqual(stopLeftovers([{ ...row, start: readStarts([k.pid]).get(k.pid) }], { graceMs: 0 }).map((p) => p.how), ['stopped with SIGKILL']);
});
