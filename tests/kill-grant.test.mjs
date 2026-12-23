// #1025: the owner's kill grant. The master asks kill-grant.mjs --ask <pid>, the owner's own typed yes records it with
// --grant <id>, and the kill guard lets the master's next plain kill of exactly that process through once. Some
// processes are never killed, grant or not; any other kill of the user's own processes runs as before.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, symlinkSync, watch, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { endChild, ROOT, tempDir } from './helpers.mjs';
import { killGrantId, neverWhy, processOf } from '../scripts/lib/kill-grant.mjs';
import { killPid, killPids } from '../scripts/kill-guard.mjs';

const CLI = join(ROOT, 'scripts', 'kill-grant.mjs');
const MASTER = 'master-session-1';
const UID = process.getuid();
const { hooks } = JSON.parse(readFileSync(join(ROOT, 'hooks', 'hooks.json'), 'utf8'));
const entry = hooks.PreToolUse.flatMap((g) => g.hooks).find((h) => h.args?.some((a) => a.endsWith('/kill-guard.mjs')));

// A helper of the user's own, alive until its stdin closes; a second one run through a link named claude.
const keep = "process.stdin.on('end', () => process.exit()).resume()";
let helper, claude;
before(() => {
  helper = spawn(process.execPath, ['-e', keep], { stdio: ['pipe', 'ignore', 'ignore'] });
  const d = join(tempDir(), 'bin');
  mkdirSync(d);
  symlinkSync(process.execPath, join(d, 'claude'));
  claude = spawn(join(d, 'claude'), ['-e', keep], { stdio: ['pipe', 'ignore', 'ignore'] });
});
after(async () => {
  await endChild(helper);
  await endChild(claude);
});
// The live process, once ps sees it.
const live = (pid) => {
  for (let i = 0; i < 100; i++) {
    const p = processOf(pid);
    if (p && !/^\s*$/.test(p.command)) return p;
    spawnSync('sleep', ['0.05']);
  }
  throw new Error(`pid ${pid} never showed in ps`);
};

function setup({ grants = [] } = {}) {
  const cfg = join(tempDir(), 'cfg');
  const data = join(cfg, 'onscope');
  mkdirSync(join(cfg, 'projects', '-master'), { recursive: true });
  mkdirSync(data, { recursive: true });
  writeFileSync(join(data, 'workers.json'), JSON.stringify({ version: 1, workers: [] }));
  writeFileSync(join(data, 'master-session.json'), JSON.stringify({ sessionId: MASTER }));
  writeFileSync(join(data, 'kill-grants.jsonl'), grants.map((r) => `${JSON.stringify(r)}\n`).join(''));
  const env = { PATH: process.env.PATH, HOME: cfg, CLAUDE_CONFIG_DIR: cfg, CLAUDE_CODE_SESSION_ID: MASTER };
  return { data, cfg, env, transcript: join(cfg, 'projects', '-master', `${MASTER}.jsonl`) };
}
const cli = (s, args, env = {}) => spawnSync(process.execPath, [CLI, ...args], { env: { ...s.env, ...env }, encoding: 'utf8', cwd: tempDir() });
const records = (s) => readFileSync(join(s.data, 'kill-grants.jsonl'), 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l));
const ago = (ms) => new Date(Date.now() - ms).toISOString();
const reply = (text, at = ago(0)) => ({ type: 'assistant', message: { content: [{ type: 'text', text }] }, timestamp: at });
const typed = (text, at = ago(0)) => ({ type: 'user', origin: { kind: 'human' }, promptSource: 'typed', message: { content: text }, timestamp: at });
const said = (s, ...rows) => writeFileSync(s.transcript, rows.map((r) => `${JSON.stringify(r)}\n`).join(''));
const idOf = (out) => /(a-[0-9a-f]{8})/.exec(out)[1];
// A grant record for the live process p, as --grant writes one.
const grantOf = (p, o = {}) => {
  const { pid, uid, start, command } = p;
  return { at: ago(0), kind: 'grant', id: killGrantId(p), pid, uid, start, command, by: 'owner', via: 'master', ...o };
};

test('never killed, grant or not: pid 1, another user, launchd, claude daemon run, any claude process', () => {
  const p = (o) => ({ pid: 4242, uid: UID, start: 'Mon Dec 7 10:00:00 2026', command: '/usr/libexec/exampled', comm: '/usr/libexec/exampled', ...o });
  assert.equal(neverWhy(p(), UID), '');
  assert.match(neverWhy(p({ pid: 1 }), UID), /pid 1/);
  assert.match(neverWhy(p({ uid: UID + 1 }), UID), /another user/);
  assert.match(neverWhy(p({ comm: '/sbin/launchd', command: '/sbin/launchd' }), UID), /launchd/);
  assert.match(neverWhy(p({ comm: 'claude', command: 'claude daemon run' }), UID), /claude daemon run/);
  assert.match(neverWhy(p({ comm: '/Users/x/.local/bin/claude', command: '/Users/x/.local/bin/claude --bg' }), UID), /claude process/);
  assert.match(neverWhy(p({ comm: '2.1.337', command: '/Users/x/.local/share/claude/versions/2.1.337 -p hi' }), UID), /claude process/);
  // A name that only holds claude is no claude.
  assert.equal(neverWhy(p({ comm: '/usr/bin/claude-helper', command: '/usr/bin/claude-helper' }), UID), '');
});

test('a plain kill reads its literal pids', () => {
  assert.deepEqual(killPids('kill 690'), [690]);
  assert.deepEqual(killPids('kill -9 690 691'), [690, 691]);
  assert.deepEqual(killPids('kill -s TERM 690'), [690]);
  assert.deepEqual(killPids('kill -- -1'), [-1]);
  assert.deepEqual(killPids('kill -9 -1'), [-1]);
  assert.deepEqual(killPids('sudo /bin/kill -HUP 690'), [690]);
  assert.deepEqual(killPids('cd /tmp && kill 690; echo done'), [690]);
  assert.deepEqual(killPids('kill -l 9'), []);
  // macOS runs /bin/KILL from its case-blind disk; the shell reads +690 as 690; signal 0 kills nothing.
  assert.deepEqual(killPids('KILL 690'), [690]);
  assert.deepEqual(killPids('kill +690'), [690]);
  assert.deepEqual(killPids('kill --signal 9 690'), [690]);
  assert.deepEqual(killPids('kill -0 690; kill -s 0 691; kill -n 0 692'), []);
  assert.deepEqual(killPids('kill $PID %1 $(pgrep x)'), []);
  assert.deepEqual(killPids('echo kill 690; git commit -m "kill 1"'), []);
});

// #1033 K7: a kill in the text a shell, eval, trap, xargs, watch, parallel, find -exec or a runner of command lines runs.
test('a plain kill is read in the words a program runs as a command; a reader\'s words stay text', () => {
  for (const line of ["sh -c 'kill 690'", 'bash -c "echo a; kill -9 690"', 'eval kill 690', "trap 'kill 690' EXIT", 'trap -- "kill 690" INT',
    'xargs kill 690', 'xargs -n 1 kill -TERM 690', 'echo | xargs -I{} kill 690', 'watch kill 690', 'watch -n 1 kill 690', 'parallel kill ::: 690',
    'find . -exec kill 690 \\;', 'find . -name x -execdir kill 690 +', "su -c 'kill 690'", "tmux new-session -d 'kill 690'", "flock /tmp/l -c 'kill 690'", 'setsid kill 690',
    "sh -c \"sh -c 'kill 690'\"", 'nohup sh -c "kill 690" &',
    // A body with an expansion, a nested shell's words kept whole, a flag xargs does not know (code review of #1073).
    'sh -c "kill 690 $X"', "xargs sh -c 'kill 690'", 'find . -exec sh -c "kill 690" \\;', 'xargs --null -n 1 kill 690',
    // eval's -- and flock's command after its lock file (the master's review of #1073).
    'eval -- kill 690', 'flock /tmp/l kill 690', 'flock -w 5 /tmp/l kill -9 690',
    // #1122: bash reads a quoted ' 690' or '690 ' as 690; coproc runs its command, after a NAME before { or (; sudo -s
    // and sudo -i run their here-string or here-document in their own shell.
    "kill ' 690'", "kill -9 '690 '", 'kill "\t690"', 'coproc kill 690', 'coproc X { kill 690; }', 'coproc { kill 690; }', 'coproc X (kill 690)',
    "sudo -s <<< 'kill 690'", "sudo -i <<'EOF'\nkill 690\nEOF", 'echo a && sudo -s <<< "kill 690"'])
    assert.deepEqual(killPids(line), [690], line);
  for (const line of ["kill ' 690x'", "echo ' 690'", 'coproc X echo kill 690', "sudo -s <<< 'echo kill 690'", "cat <<< 'kill 690'", "sudo -u x cat <<< 'kill 690'"])
    assert.deepEqual(killPids(line), [], line);
  for (const line of ["echo 'kill 690'", 'grep "kill 690" notes.txt', 'git commit -m "sh -c kill 690"', 'find . -name kill -print', "sh -c 'echo kill 690'", 'watch -n 1 date', 'flock /tmp/l npm test -- kill 690', 'flock -n 9',"tmux send-keys 'echo kill 690' Enter"])
    assert.deepEqual(killPids(line), [], line);
  const s = setup();
  // Runner text is read 8 levels deep and no deeper (the cap pinned: eight evals around a kill are read, nine are not).
  assert.deepEqual(killPids(`${'eval '.repeat(8)}kill 690`), [690]);
  assert.deepEqual(killPids(`${'eval '.repeat(9)}kill 690`), []);
  // A shell's here-document is its script; a backslash-newline inside the word joins it (k\<newline>ill).
  assert.deepEqual(killPids("bash <<'EOF'\nkill 690\nEOF"), [690]);
  assert.deepEqual(killPids('cat <<EOF\nkill 690\nEOF'), []);
  for (const line of ['sh -c "kill 1"', 'xargs kill 1', 'find . -exec kill 1 \\;', "trap 'kill 1' EXIT", 'watch kill 1', 'eval kill -9 -1', 'sh <<EOF\nkill 1\nEOF', 'k\\\nill 1', "kill ' 1'", 'coproc kill 1', "sudo -s <<< 'kill 1'"])
    assert.ok(killPid(line, { session: MASTER, D: s.data, uid: UID })?.deny, line);
});

// #1122: coproc inside a coproc's { … }, and a coproc NAME before if, while, until (the kill in the condition).
test('a plain kill after a nested coproc or after coproc NAME and a compound keyword is read', () => {
  for (const line of ['coproc { coproc kill 690; }', 'coproc { coproc X { kill 690; }; }', 'coproc X if kill 690; then :; fi',
    'coproc X while kill 690; do :; done', 'coproc X until kill 690; do :; done'])
    assert.deepEqual(killPids(line), [690], line);
  // A NAME before a plain command is that command's name (bash runs the program X).
  assert.deepEqual(killPids('coproc X kill 690'), []);
  const s = setup();
  for (const line of ['coproc { coproc kill 1; }', 'coproc X if kill 1; then :; fi', 'coproc X while kill -9 1; do :; done'])
    assert.ok(killPid(line, { session: MASTER, D: s.data, uid: UID })?.deny, line);
});

test('kill-grant.mjs --ask names the live process and prints an id; never for a process never killed', () => {
  const s = setup();
  const p = live(helper.pid);
  const r = cli(s, ['--ask', String(p.pid)]);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(idOf(r.stdout), killGrantId(p));
  assert.match(r.stdout, new RegExp(`pid ${p.pid} \\(uid ${UID}`));
  assert.deepEqual(records(s).map((x) => [x.kind, x.pid, x.start, x.command]), [['ask', p.pid, p.start, p.command]]);
  // Asked again while open: the same ask, no second line.
  assert.equal(cli(s, ['--ask', String(p.pid)]).status, 0);
  assert.equal(records(s).length, 1);
  for (const [pid, why] of [['1', /pid 1/], [String(live(claude.pid).pid), /claude process/], [String(spawnSync('true').pid), /no process has pid/], ['-3', /ambiguous/], ['0', /positive number/], ['12x', /positive number/]]) {
    const no = cli(s, ['--ask', pid]);
    assert.equal(no.status, 1, pid);
    assert.match(no.stderr, why);
  }
  assert.equal(records(s).length, 1);
});

test('only the master session asks or grants: a worker or another session is refused', () => {
  const s = setup();
  for (const env of [{ CLAUDE_CODE_SESSION_ID: 'session-worker-1' }, { CLAUDE_CODE_SESSION_ID: '' }]) {
    const r = cli(s, ['--ask', String(helper.pid)], env);
    assert.equal(r.status, 1);
    assert.match(r.stderr, /only the onscope master session/);
    const g = cli(s, ['--grant', 'a-00000000'], env);
    assert.match(g.stderr, /only the onscope master session/);
  }
  assert.equal(readFileSync(join(s.data, 'kill-grants.jsonl'), 'utf8'), '');
});

test('--grant records the grant only on the owner\'s own typed yes, after the ask, for that id', () => {
  const s = setup();
  const ask = cli(s, ['--ask', String(helper.pid)]);
  const id = idOf(ask.stdout);
  const refused = (why, ...rows) => {
    said(s, ...rows);
    const r = cli(s, ['--grant', id]);
    assert.equal(r.status, 1, r.stdout);
    assert.match(r.stderr, why);
    assert.ok(!records(s).some((x) => x.kind === 'grant'));
  };
  refused(/holds no prompt/);
  // A yes from before the ask (the transcript says it was typed a minute ago).
  refused(/from before this ask/, reply(`kill ${id}?`, ago(70_000)), typed(`yes ${id}`, ago(60_000)));
  // A peer's message is no yes: ownerProof passes over it and finds no prompt of the owner's.
  refused(/holds no prompt/,reply(`kill grant ${id}?`), { ...typed('yes'), origin: { kind: 'peer' } });
  // A plain yes after a reply that showed another waiting id too.
  writeFileSync(join(s.data, 'push-grants.jsonl'), `${JSON.stringify({ at: ago(0), kind: 'ask', id: 'a-0badf00d', worker: 'w', started: '2026-11-01T10:00:00Z', branches: ['feat/x'] })}\n`);
  refused(/not granted/, reply(`${id} kill grant, and a-0badf00d push grant`), typed('yes'));
  // A plain yes after a reply that did not show the id, or showed another id no longer waiting, is no yes for it.
  refused(/not granted/, reply('Stop that process?'), typed('yes'));
  refused(/does not name/, reply(`${id} kill grant; a-deadbeef was earlier`), typed('yes'));
  // A plain yes after a reply that showed the id alone grants.
  said(s, reply(`${id} kill grant: one kill of pid ${helper.pid}. Yes?`), typed('yes'));
  const r = cli(s, ['--grant', id]);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, new RegExp(`granted ${id}`));
  const g = records(s).find((x) => x.kind === 'grant');
  assert.deepEqual([g.id, g.pid, g.by, g.master, g.prompt], [id, helper.pid, 'owner', MASTER, 'yes']);
  // Granted once: the ask is closed.
  assert.match(cli(s, ['--grant', id]).stderr, /no open kill-grant ask/);
  assert.match(cli(s, ['--list']).stdout, new RegExp(`${id} granted at`));
});

// #1033 K10: the other open kill-grant asks are in --grant's others list, so a yes that names this id beside another
// waiting ask grants this one; read as a stray id, that other id would refuse it.
test('--grant reads another open kill-grant ask as waiting, not as a stray id', () => {
  const s = setup();
  const id = idOf(cli(s, ['--ask', String(helper.pid)]).stdout);
  const other = { pid: 4242, uid: UID, start: 'Mon Dec 7 10:00:00 2026', command: '/usr/libexec/exampled' };
  const otherAsk = { at: ago(0), kind: 'ask', id: killGrantId(other), ...other };
  writeFileSync(join(s.data, 'kill-grants.jsonl'), `${readFileSync(join(s.data, 'kill-grants.jsonl'), 'utf8')}${JSON.stringify(otherAsk)}\n`);
  said(s, reply(`${id} kill grant, and ${otherAsk.id} kill grant`), typed(`yes ${id} and ${otherAsk.id}`));
  const r = cli(s, ['--grant', id]);
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(records(s).filter((x) => x.kind === 'grant').map((x) => x.id), [id]);
});

test('--grant refuses when the pid asked for is now another process (pid reuse)', () => {
  const p = live(helper.pid);
  const was = { ...p, start: 'Mon Dec 7 09:00:00 2026' };
  const ask = { at: ago(0), kind: 'ask', id: killGrantId(was), pid: was.pid, uid: was.uid, start: was.start, command: was.command };
  const s = setup({ grants: [ask] });
  said(s, reply(`${ask.id}?`), typed(`yes ${ask.id}`));
  const r = cli(s, ['--grant', ask.id]);
  assert.equal(r.status, 1, r.stdout);
  assert.match(r.stderr, /no longer the process asked for .* pid was reused/);
  assert.ok(!records(s).some((x) => x.kind === 'grant'));
});

test('an ask older than 10 minutes is closed, and a hand-written ask for another process is none', () => {
  const p = live(helper.pid);
  const old = { at: ago(11 * 60_000), kind: 'ask', id: killGrantId(p), pid: p.pid, uid: p.uid, start: p.start, command: p.command };
  const s = setup({ grants: [old, { ...old, at: ago(0), id: 'a-12345678' }] });
  said(s, reply(`${old.id}?`), typed(`yes ${old.id}`));
  assert.match(cli(s, ['--grant', old.id]).stderr, /no open kill-grant ask/);
  said(s, reply('a-12345678?'), typed('yes a-12345678'));
  assert.match(cli(s, ['--grant', 'a-12345678']).stderr, /no open kill-grant ask/);
});

test('the master\'s one kill of the granted process passes once; then it meets the guard as before', () => {
  const p = live(helper.pid);
  const s = setup({ grants: [grantOf(p)] });
  const opts = { session: MASTER, D: s.data, uid: UID };
  // A worker's or another session's kill of it gets no allow (and no new refusal: an own-user kill runs as before).
  assert.equal(killPid(`kill ${p.pid}`, { ...opts, session: 'session-worker-1' }), null);
  // #1122: a sub-agent of the master shares its session id; Claude Code names it by agent_id, and it spends no grant.
  assert.equal(killPid(`kill ${p.pid}`, { ...opts, agent: 'agent-1' }), null);
  // Only the one command alone: with another step, a second pid, or as pkill or killall, no allow.
  for (const line of [`kill ${p.pid}; echo done`, `echo x; kill ${p.pid}`, `true && kill ${p.pid}`, `kill ${p.pid} ${spawnSync('true').pid}`, `sh -c 'kill ${p.pid}'`, `pkill -f exampled`, `killall node`]) assert.equal(killPid(line, opts), null, line);
  const ok = killPid(`kill -TERM ${p.pid}`, opts);
  assert.equal(ok.grant, killGrantId(p));
  assert.match(ok.allow, /now used/);
  assert.deepEqual(records(s).map((x) => x.kind), ['grant', 'used']);
  // Used up: the next kill of it gets no allow.
  assert.equal(killPid(`kill ${p.pid}`, opts), null);
});

test('an older grant of a process since ended, under the same pid, does not block the new grant', () => {
  const p = live(helper.pid);
  const old = grantOf({ ...p, start: 'Mon Dec 7 09:00:00 2026' }, { at: ago(60_000) });
  const s = setup({ grants: [old, grantOf(p)] });
  const ok = killPid(`kill ${p.pid}`, { session: MASTER, D: s.data, uid: UID });
  assert.equal(ok?.grant, killGrantId(p));
});

test('a grant older than 10 minutes passes nothing', () => {
  const p = live(helper.pid);
  const s = setup({ grants: [grantOf(p, { at: ago(10 * 60_000 + 1000) })] });
  assert.equal(killPid(`kill ${p.pid}`, { session: MASTER, D: s.data, uid: UID }), null);
  assert.deepEqual(records(s).map((x) => x.kind), ['grant']);
});

test('pid reuse: a granted pid now held by another start time or command is refused, for every session', () => {
  const p = live(helper.pid);
  // Another uid under the same pid, start and command is another process too (#1033 K10).
  for (const o of [{ start: 'Mon Jan 1 00:00:00 2024' }, { command: '/usr/libexec/exampled' }, { uid: UID + 1 }]) {
    // A grant for an earlier process under the same pid: its id hashes that process's fields.
    const s = setup({ grants: [grantOf({ ...p, ...o })] });
    for (const session of [MASTER, 'session-worker-1']) {
      // Its process group, named by the granted pid as its leader, too (#1033 K5).
      for (const line of [`kill ${p.pid}`, `kill -- -${p.pid}`, `kill -9 -${p.pid}`]) {
        const r = killPid(line, { session, D: s.data, uid: UID });
        assert.match(r?.deny ?? '', /no longer the process .* pid was reused/, `${line} ${JSON.stringify(o)}`);
        assert.equal(r.grantable, true);
      }
    }
  }
});

test('ps reads the whole command line, however long, so a grant names the process exactly (#1033 K10)', async (t) => {
  const tail = `${'x'.repeat(400)}-end`;
  const long = spawn(process.execPath, ['-e', keep, tail], { stdio: ['pipe', 'ignore', 'ignore'] });
  t.after(() => endChild(long));
  // procps ps cuts its line to COLUMNS without -ww (Linux, as CI runs it); macOS ps cuts nothing off a terminal, so
  // there this pins only the reading.
  const cols = process.env.COLUMNS;
  process.env.COLUMNS = '80';
  t.after(() => (cols === undefined ? delete process.env.COLUMNS : (process.env.COLUMNS = cols)));
  const p = live(long.pid);
  assert.ok(p.command.endsWith(tail), p.command.slice(-60));
});

test('never killed, grant or not: pid 1, -1, a claude process, another user\'s process', () => {
  const c = live(claude.pid);
  const s = setup({ grants: [grantOf(c)] });
  const opts = { session: MASTER, D: s.data, uid: UID };
  assert.match(killPid('kill 1', opts).deny, /pid 1/);
  assert.match(killPid('kill -9 -1', opts).deny, /every process/);
  assert.match(killPid('kill 0', opts).deny, /process group/);
  assert.match(killPid('KILL 1', opts).deny, /pid 1/);
  assert.match(killPid("k'i'll 1", opts).deny, /pid 1/);
  assert.equal(killPid(`kill -0 ${c.pid}`, opts), null);
  assert.match(killPid(`kill ${c.pid}`, opts).deny, /claude process/);
  // Its process group, named by the claude as its leader (a group need not exist for kill to be refused).
  assert.match(killPid(`kill -- -${c.pid}`, opts).deny, /claude process/);
  assert.match(killPid(`kill -9 -${c.pid}`, opts).deny, /claude process/);
  // The helper is another user's to a session of another uid.
  assert.match(killPid(`kill ${helper.pid}`, { ...opts, uid: UID + 1 }).deny, /another user/);
  assert.deepEqual(records(s).map((x) => x.kind), ['grant']);
});

// A ps that fails is no proof the process is gone: exit 1 is "no such process" only with nothing on stderr, and a
// failed name read refuses too, or launchd and claude would be judged by their command text alone.
test('a ps that fails refuses the kill; a pid with no process is gone', () => {
  const s = setup();
  const bin = join(tempDir(), 'bin');
  mkdirSync(bin);
  const fake = (body) => writeFileSync(join(bin, 'ps'), `#!/bin/sh\n${body}\n`, { mode: 0o755 });
  const env = { ...s.env, PATH: `${bin}:${s.env.PATH}` };
  const run = (command) => spawnSync(process.execPath, [join(ROOT, 'scripts', 'kill-guard.mjs')], {
    input: JSON.stringify({ hook_event_name: 'PreToolUse', session_id: MASTER, tool_name: 'Bash', tool_input: { command } }),
    env,
    encoding: 'utf8',
  });
  fake('echo "ps: Operation not permitted" >&2\nexit 1');
  assert.equal(decision(run('kill 1')), 'deny');
  assert.match(run(`kill ${helper.pid}`).stdout, /could not read the process/);
  // The name read alone fails.
  fake('case "$*" in *comm=*) echo "ps: Operation not permitted" >&2; exit 1 ;; esac\nexec /bin/ps "$@"');
  assert.equal(decision(run('kill 1')), 'deny');
  assert.match(run(`kill ${helper.pid}`).stdout, /could not read the process/);
  // The process ends between the two reads: the name read finds none (exit 1, nothing on stderr). It is gone, so the
  // kill meets the guard as before, not as a failed read; pid 1 is refused before any read (#1033 K6).
  fake('case "$*" in *comm=*) exit 1 ;; esac\nexec /bin/ps "$@"');
  assert.equal(decision(run(`kill ${helper.pid}`)), 'none');
  assert.match(run('kill 1').stdout, /pid 1, the system's first process/);
  // A real ps on a pid no process holds: exit 1, nothing on stderr; the kill meets the guard as before. (macOS ps
  // writes an error for a pid past its range, 999999, so such a kill is refused as a failed read.)
  fake('exec /bin/ps "$@"');
  const gone = spawnSync('true').pid;
  assert.equal(processOf(gone), null);
  assert.equal(decision(run(`kill ${gone}`)), 'none');
});

// Through the real hooks.json entry (its sh prefilter too), as Claude Code runs it.
const hook = (s, command, session, more = {}) =>
  spawnSync(entry.command, entry.args.map((a) => a.replace('${CLAUDE_PLUGIN_ROOT}', ROOT)), {
    input: JSON.stringify({ hook_event_name: 'PreToolUse', session_id: session, tool_name: 'Bash', tool_input: { command, description: 'stop it' }, ...more }),
    env: s.env,
    encoding: 'utf8',
    timeout: entry.timeout * 1000,
  });
const decision = (r) => (r.stdout.trim() ? JSON.parse(r.stdout).hookSpecificOutput.permissionDecision : 'none');

test('the hook allows the master\'s granted kill once, refuses pid 1, and leaves an own ungranted kill as it was', () => {
  const p = live(helper.pid);
  const s = setup({ grants: [grantOf(p)] });
  assert.equal(decision(hook(s, `kill ${p.pid}`, 'session-worker-1')), 'none');
  // No session id, and no master recorded: nobody is the master.
  rmSync(join(s.data, 'master-session.json'));
  assert.equal(killPid(`kill ${p.pid}`, { session: undefined, D: s.data, uid: UID }), null);
  writeFileSync(join(s.data, 'master-session.json'), JSON.stringify({ sessionId: MASTER }));
  // #1122: the master's sub-agent (the hook input names its agent_id) gets no allow, and the grant stays live.
  assert.equal(decision(hook(s, `kill -HUP ${p.pid}`, MASTER, { agent_id: 'agent-1', agent_type: 'general-purpose' })), 'none');
  assert.equal(decision(hook(s, `kill -HUP ${p.pid}`, MASTER)), 'allow');
  assert.equal(decision(hook(s, `kill -HUP ${p.pid}`, MASTER)), 'none');
  assert.equal(decision(hook(s, 'kill 1', MASTER)), 'deny');
  // No grant lifts pid 1, so the refusal names none.
  const why = JSON.parse(hook(s, 'kill 1', MASTER).stdout).hookSpecificOutput.permissionDecisionReason;
  assert.match(why, /No kill grant lifts this/);
  assert.doesNotMatch(why, /--ask/);
  assert.equal(decision(hook(s, 'echo a\nkill 1', MASTER)), 'deny');
  // The prefilter reads a backslash-newline after kill as the JSON spells it (\\\n), and a wrapped kill (#1033 K7, K9).
  for (const line of ['echo a; kill\\\n 1', 'echo a\nkill\\\n -9 1','sh -c "kill 1"', 'find . -exec kill 1 \\;']) assert.equal(decision(hook(s, line, MASTER)), 'deny', line);
  // A tab is a space to the shell; the prefilter reads the JSON, where it is \t.
  assert.equal(decision(hook(s, 'kill\t1', MASTER)), 'deny');
  assert.equal(decision(hook(s, 'ls;\tkill 1', MASTER)), 'deny');
  assert.equal(decision(hook(s, 'echo `kill 1`', MASTER)), 'deny');
  assert.ok(existsSync(join(s.data, 'kill-grants.jsonl')));
});

// #1122: the re-checks made under the grants file's lock. The test holds the lock; once the child tries to take it (its
// create of a .new temp beside the lock, made only after its reads), the test writes what another run would have
// written meanwhile, then lets the lock go.
async function raced(s, args, input, meanwhile) {
  const lock = join(s.data, 'kill-grants.jsonl.lock');
  writeFileSync(lock, `${process.pid} held-by-test`);
  const w = watch(s.data);
  let over = false;
  try {
    const child = spawn(process.execPath, args, { env: s.env, cwd: tempDir() });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => (stdout += d));
    child.stderr.on('data', (d) => (stderr += d));
    const done = new Promise((res) => child.on('close', (code) => res({ code, stdout, stderr })));
    child.stdin.end(input);
    // Two ways in, whichever sees the child's try first (#1183). A readdir sees a .new only for the microseconds it lives,
    // so it can miss every try on a busy CPU; fs.watch on macOS sees every create but first replays the dir's earlier
    // events, here those of the --ask run that just ended. Of the lock's own temps (the guard's, made as a lock is
    // removed, are left out: #1289) a replay brings back that one old name, and each retry of the child (every 20-50 ms)
    // makes a new one, so a second distinct name is the child's own try.
    const temp = /^kill-grants\.jsonl\.lock\.(?!guard\.).*\.new$/;
    const names = new Set();
    const tried = new Promise((res) => {
      w.on('change', (_, f) => temp.test(String(f)) && names.add(String(f)).size >= 2 && res());
      (async () => {
        while (!over) {
          if (readdirSync(s.data).some((f) => temp.test(f))) return res();
          await new Promise((r) => setImmediate(r));
        }
      })();
    });
    await Promise.race([tried, done.then((r) => Promise.reject(new Error(`ended without waiting on the lock: ${JSON.stringify(r)}`)))]);
    meanwhile();
    rmSync(lock);
    return await done;
  } finally {
    over = true;
    w.close();
    rmSync(lock, { force: true });
  }
}

test('a grant used by another run while the hook waited on the lock is not used twice', async () => {
  const p = live(helper.pid);
  const g = grantOf(p);
  const s = setup({ grants: [g] });
  const input = JSON.stringify({ hook_event_name: 'PreToolUse', session_id: MASTER, tool_name: 'Bash', tool_input: { command: `kill ${p.pid}` } });
  const r = await raced(s, [join(ROOT, 'scripts', 'kill-guard.mjs')], input, () =>
    appendFileSync(join(s.data, 'kill-grants.jsonl'), `${JSON.stringify({ at: ago(0), kind: 'used', id: g.id, pid: g.pid, session: MASTER, command: `kill ${p.pid}` })}\n`));
  assert.equal(decision(r), 'none', r.stderr);
  assert.deepEqual(records(s).map((x) => x.kind), ['grant', 'used']);
});

test('--grant of an ask granted by another run while it waited on the lock records nothing', async () => {
  const s = setup();
  const id = idOf(cli(s, ['--ask', String(helper.pid)]).stdout);
  said(s, reply(`${id} kill grant: one kill of pid ${helper.pid}. Yes?`), typed('yes'));
  const r = await raced(s, [CLI, '--grant', id], '', () => appendFileSync(join(s.data, 'kill-grants.jsonl'), `${JSON.stringify(grantOf(live(helper.pid)))}\n`));
  assert.equal(r.code, 1, r.stdout);
  assert.match(r.stderr, new RegExp(`${id} was granted meanwhile`));
  assert.doesNotMatch(r.stderr, /no open kill-grant ask/);
  assert.equal(records(s).filter((x) => x.kind === 'grant').length, 1);
});

// The other verdict, apart: the grant line is already there before --grant reads, so it stops at its first check.
test('--grant of an ask granted before it started says there is no open ask and records nothing', () => {
  const s = setup();
  const id = idOf(cli(s, ['--ask', String(helper.pid)]).stdout);
  said(s, reply(`${id} kill grant: one kill of pid ${helper.pid}. Yes?`), typed('yes'));
  appendFileSync(join(s.data, 'kill-grants.jsonl'), `${JSON.stringify(grantOf(live(helper.pid)))}\n`);
  const r = cli(s, ['--grant', id]);
  assert.equal(r.status, 1, r.stdout);
  assert.match(r.stderr, new RegExp(`no open kill-grant ask ${id}`));
  assert.doesNotMatch(r.stderr, /granted meanwhile/);
  assert.equal(records(s).filter((x) => x.kind === 'grant').length, 1);
});

test('#1276: a kill grant takes the yes typed before a compaction summary, never a yes in the summary', () => {
  const s = setup();
  const id = idOf(cli(s, ['--ask', String(helper.pid)]).stdout);
  const summary = (text) => ({ ...typed(text), origin: undefined, promptSource: undefined, isCompactSummary: true });
  const shown = reply(`${id} kill grant: one kill of pid ${helper.pid}. Yes?`);
  said(s, shown, summary(`yes ${id}`));
  assert.equal(cli(s, ['--grant', id]).status, 1);
  assert.ok(!records(s).some((x) => x.kind === 'grant'));
  said(s, shown, typed('yes'), summary('The conversation so far'));
  const r = cli(s, ['--grant', id]);
  assert.equal(r.status, 0, r.stderr);
  assert.ok(records(s).some((x) => x.kind === 'grant'));
});
