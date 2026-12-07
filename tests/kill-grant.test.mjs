// #1025: the owner's kill grant. The master asks kill-grant.mjs --ask <pid>, the owner's own typed yes records it with
// --grant <id>, and the kill guard lets the master's next plain kill of exactly that process through once. Some
// processes are never killed, grant or not; any other kill of the user's own processes runs as before.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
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
  // Only the one command alone: with another step, a second pid, or as pkill or killall, no allow.
  for (const line of [`kill ${p.pid}; echo done`, `kill ${p.pid} ${spawnSync('true').pid}`, `sh -c 'kill ${p.pid}'`, `pkill -f exampled`, `killall node`]) assert.equal(killPid(line, opts), null, line);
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
  for (const o of [{ start: 'Mon Jan 1 00:00:00 2024' }, { command: '/usr/libexec/exampled' }]) {
    // A grant for an earlier process under the same pid: its id hashes that process's fields.
    const s = setup({ grants: [grantOf({ ...p, ...o })] });
    for (const session of [MASTER, 'session-worker-1']) {
      const r = killPid(`kill ${p.pid}`, { session, D: s.data, uid: UID });
      assert.match(r?.deny ?? '', /no longer the process .* pid was reused/);
      assert.equal(r.grantable, true);
    }
  }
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
  // A real ps on a pid no process holds: exit 1, nothing on stderr; the kill meets the guard as before. (macOS ps
  // writes an error for a pid past its range, 999999, so such a kill is refused as a failed read.)
  fake('exec /bin/ps "$@"');
  const gone = spawnSync('true').pid;
  assert.equal(processOf(gone), null);
  assert.equal(decision(run(`kill ${gone}`)), 'none');
});

// Through the real hooks.json entry (its sh prefilter too), as Claude Code runs it.
const hook = (s, command, session) =>
  spawnSync(entry.command, entry.args.map((a) => a.replace('${CLAUDE_PLUGIN_ROOT}', ROOT)), {
    input: JSON.stringify({ hook_event_name: 'PreToolUse', session_id: session, tool_name: 'Bash', tool_input: { command, description: 'stop it' } }),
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
  assert.equal(decision(hook(s, `kill -HUP ${p.pid}`, MASTER)), 'allow');
  assert.equal(decision(hook(s, `kill -HUP ${p.pid}`, MASTER)), 'none');
  assert.equal(decision(hook(s, 'kill 1', MASTER)), 'deny');
  // No grant lifts pid 1, so the refusal names none.
  const why = JSON.parse(hook(s, 'kill 1', MASTER).stdout).hookSpecificOutput.permissionDecisionReason;
  assert.match(why, /No kill grant lifts this/);
  assert.doesNotMatch(why, /--ask/);
  assert.equal(decision(hook(s, 'echo a\nkill 1', MASTER)), 'deny');
  // A tab is a space to the shell; the prefilter reads the JSON, where it is \t.
  assert.equal(decision(hook(s, 'kill\t1', MASTER)), 'deny');
  assert.equal(decision(hook(s, 'ls;\tkill 1', MASTER)), 'deny');
  assert.equal(decision(hook(s, 'echo `kill 1`', MASTER)), 'deny');
  assert.ok(existsSync(join(s.data, 'kill-grants.jsonl')));
});
