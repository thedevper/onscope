import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { appendFileSync, chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { boxOf, boxOfName, dropSession, foldMaster, inboxFile, MASTER_BOX, messages, roleOf, send, take, unread } from '../scripts/lib/inbox.mjs';
import { withLock } from '../scripts/lib/lock.mjs';
import { alive, readStarts } from '../scripts/lib/sessions.mjs';
import { claudeHeadless, grantRefusal, INTERACTIVE_ENTRY, namedWorkers, sessionBox, sessionMaster, sessionRecordFile, sessionRefusal, WORKER_OWN, WORKER_READS, WORKER_TEXTS } from '../scripts/lib/master.mjs';
import { freshQaEnv, needsQa, takeFreshQa } from '../skills/master/scripts/lib/qa.mjs';
import { questionId } from '../skills/master/scripts/lib/approve.mjs';
import { contextOf, ROOT, run, tempDir } from './helpers.mjs';
import { adopt, BASE, gitIn, listAgents, ownSession, PUSH_Q, realTree, run as masterRun, setup as fixture, start, threadFile, withOrigin, workers as registered } from './lib/worker-fixture.mjs';

// docs/design/any-session.md, PR 1: an interactive session hands work to workers through its own record,
// D/masters/<session id>.json, written by worker.mjs --session-master.
const WORKER = realpathSync(join(ROOT, 'skills', 'master', 'scripts', 'worker.mjs'));
const A = '7a1b2c3d-0000-4000-8000-0000000a0001';
const B = '7a1b2c3d-0000-4000-8000-0000000b0002';
const C = '7a1b2c3d-0000-4000-8000-0000000c0003';
const DESK = '7a1b2c3d-0000-4000-8000-0000000d0004';

test('a session record is the session mark and this id, and its box is no worker name', () => {
  assert.equal(sessionMaster({ sessionId: A, session: true }, A), true);
  for (const [r, sid] of [[{ sessionId: A }, A], [{ sessionId: A, desktop: true }, A], [{ sessionId: A, session: true }, B], [undefined, A], [{ sessionId: '../x', session: true }, '../x'], [{ sessionId: A, session: true }, undefined]]) {
    assert.equal(sessionMaster(r, sid), false, JSON.stringify([r, sid]));
  }
  assert.equal(sessionBox(A), `master.${A}`);
  assert.equal(/^[a-z0-9][a-z0-9-]{0,39}$/.test(sessionBox(A)), false, 'a worker name has no dot');
  assert.equal(sessionRecordFile('/d', A), `/d/masters/${A}.json`);
});

test('only an interactive session is recorded: no worker, background session or headless run', () => {
  // The shapes measured on Claude Code 2.1.358 (docs/design/any-session.md "What a session file says").
  const self = { kind: 'interactive', entrypoint: 'cli', sessionId: A };
  assert.equal(sessionRefusal({}, self), '');
  assert.equal(sessionRefusal({}, { ...self, entrypoint: 'claude-desktop' }, ['/Applications/Claude.app/claude', '--args-from-env']), '', 'the desktop app');
  assert.match(sessionRefusal({ CLAUDE_JOB_DIR: '/j' }, self), /background session/);
  assert.match(sessionRefusal({ ONSCOPE_CLAIM: 't' }, self), /worker/);
  assert.match(sessionRefusal({}, { ...self, kind: 'bg' }), /a background session \(its session file says kind bg\)/);
  assert.match(sessionRefusal({}, { ...self, entrypoint: 'sdk-cli' }, ['claude']), /a headless run \(its session file says entrypoint sdk-cli\)/);
  assert.match(sessionRefusal({}, { kind: 'interactive', sessionId: A }), /names no entrypoint/);
  assert.match(sessionRefusal({}, undefined), /no Claude Code session file is found/);
  assert.match(sessionRefusal({}, { ...self, sessionId: '../x' }), /holds no session id/);
  // The command line is the second signal, whatever the file says.
  assert.match(sessionRefusal({}, self, ['claude', 'x', '-p']), /a headless run by its command line/);
  assert.match(sessionRefusal({}, self, ['claude', 'bg-spare', '--bg-spare', '/s.sock']), /a background session by its command line/);
  assert.match(sessionRefusal({}, self, [7]), /cannot be read/);
});

function setup() {
  const home = realpathSync(tempDir());
  const bin = join(home, 'bin');
  const cfg = join(home, 'cfg');
  const data = join(cfg, 'onscope');
  const desk = join(home, 'work', 'desk');
  for (const d of [bin, data, desk, join(cfg, 'sessions'), join(home, 'tmp')]) mkdirSync(d, { recursive: true });
  writeFileSync(join(bin, 'claude'), '#!/bin/sh\nexit 0\n');
  chmodSync(join(bin, 'claude'), 0o755);
  return { cfg, data, desk, env: { HOME: home, CLAUDE_CONFIG_DIR: cfg, PATH: `${bin}:${process.env.PATH}`, TMPDIR: join(home, 'tmp') } };
}
// worker.mjs run as a Claude Code session runs it: under a process whose command line is claude's (argv0), with that
// process's session file in <config>/sessions, as Claude Code writes it. `kind` null: no session file; `entrypoint` as measured (cli a
// terminal, claude-desktop the desktop app, sdk-cli a headless run), null: a file with none.
// `home`: the session's own folder (its file's cwd); `cwd`: the Bash tool's, where the command runs. `s` is setup()'s
// here or the worker fixture's (its master desk, with the master's variables emptied).
function asSession(s, sid, args, { kind = 'interactive', entrypoint = 'cli', env = {}, argv0 = 'claude', home = s.desk ?? s.cwd, cwd = s.desk ?? s.cwd } = {}) {
  const file = `${s.cfg}/sessions/$$.json`;
  mkdirSync(join(s.cfg, 'sessions'), { recursive: true });
  const write = kind ? `printf '{"pid":%s,"sessionId":"%s","kind":"%s",${entrypoint ? `"entrypoint":"${entrypoint}",` : ''}"cwd":"%s","name":"plain"}' "$$" "${sid}" "${kind}" "${home}" > "${file}"; ` : '';
  return spawnSync('/bin/sh', ['-c', `${write}"$0" "$@"; r=$?; rm -f "${file}"; exit $r`, process.execPath, WORKER, ...args], { argv0, env: { ...s.env, ONSCOPE_MASTER: '', ONSCOPE_CWD: '', CLAUDE_CODE_SESSION_ID: sid, ...env }, cwd, encoding: 'utf8', timeout: 60000 });
}
// A session that runs on between commands (asSession's own file lasts one command): a session file under this test's
// pid, as Claude Code keeps one while the session is open. Returns what closes it.
function open(s, sid, name = 'plain') {
  const file = join(s.cfg, 'sessions', `open-${sid}.json`);
  mkdirSync(join(s.cfg, 'sessions'), { recursive: true });
  writeFileSync(file, JSON.stringify({ pid: process.pid, sessionId: sid, kind: 'interactive', entrypoint: 'cli', cwd: s.desk ?? s.cwd, name, startedAt: Date.now() }));
  return () => rmSync(file);
}
const record = (s, sid) => JSON.parse(readFileSync(sessionRecordFile(s.data, sid), 'utf8'));
const workers = (s, list) => writeFileSync(join(s.data, 'workers.json'), JSON.stringify({ workers: list }));
const entry = (name, master) => ({ name, kind: 'bg', session: null, master, repo: 'r', repoPath: '/r', worktree: `/r/.claude/worktrees/${name}`, branch: `feat/${name}`, thread: `thread:${name}` });

test('--session-master records an interactive session and prints the page; two sessions are recorded side by side', () => {
  const s = setup();
  const a = asSession(s, A, ['--session-master']);
  assert.equal(a.status, 0, a.stderr);
  const { pid, procStart } = record(s, A);
  assert.ok(pid > 0 && /\d{4}$/.test(procStart), 'the process that holds the id, for a later /clear');
  assert.deepEqual({ ...record(s, A), at: 0 }, { sessionId: A, at: 0, cwd: s.desk, session: true, pid, procStart });
  assert.match(a.stdout, /not the one onscope master/);
  assert.match(a.stdout, /You still work yourself/, "the session's own rules, read on first use");
  assert.match(a.stdout, /Registered repos/);
  assert.equal(asSession(s, B, ['--session-master']).status, 0);
  assert.equal(record(s, A).sessionId, A, 'the first session keeps its record');
  assert.equal(record(s, B).sessionId, B);
  assert.equal(existsSync(join(s.data, 'master-session.json')), false, "the one master's record is not written");
  assert.equal(existsSync(join(s.data, 'master-settings.json')), false, 'no settings file');
});

test("--inbox master.<session id> is the one master's, once that session is gone", () => {
  const s = setup();
  for (const sid of [A, B]) asSession(s, sid, ['--session-master']);
  workers(s, [{ ...entry('wa', A), session: 'feed0001-0000-4000-8000-0000000w0001' }]);
  const box = `master.${A}`;
  const add = (session) => send(s.data, box, { from: 'wa', text: 'PR open', session });
  add('feed0001-0000-4000-8000-0000000w0001');
  add('someone-else-0001');
  const master = { env: { ONSCOPE_MASTER: s.data } };
  const refused = (sid, name, opt, said) => {
    const r = asSession(s, sid, ['--inbox', name], opt);
    assert.equal(r.status, 1, r.stdout);
    assert.match(r.stderr, said);
    assert.equal(unread(s.data, box).length, 2, 'nothing was marked read');
  };
  const close = open(s, A);
  refused('master-sid', box, master, /still runs and reads its own inbox/);
  close();
  refused(B, box, {}, /only the onscope master reads it/);
  refused('plain-session-0001', box, {}, /only the onscope master reads it/);
  refused('master-sid', `master.${C}`, master, /hands work to workers, so it has no inbox/);
  // A headless resume of its id is not that session (master.mjs sessionRuns).
  writeFileSync(join(s.cfg, 'sessions', 'resume.json'), JSON.stringify({ pid: process.pid, sessionId: A, kind: 'interactive', entrypoint: 'sdk-cli' }));
  const r = asSession(s, 'master-sid', ['--inbox', box], master);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /^2 unread messages/);
  assert.match(r.stdout, /written by session someone-else-0001, not one onscope knows for wa/);
  assert.equal(r.stdout.match(/unverified/g).length, 1, 'the sender check as for its own box');
  assert.deepEqual(unread(s.data, box), []);
});

test('--session-master is refused for a background session, a headless run, a worker and the master', () => {
  const s = setup();
  const tree = join(s.desk, 'tree');
  mkdirSync(join(s.data, 'sessions'), { recursive: true });
  mkdirSync(tree);
  writeFileSync(join(s.data, 'sessions', C), '');
  writeFileSync(join(s.data, 'master-session.json'), JSON.stringify({ sessionId: DESK, cwd: s.desk, desktop: true }));
  workers(s, [{ ...entry('w1', null), session: B }, { ...entry('w2', null), session: 'feed0002-0000-4000-8000-0000000w0002', worktree: tree }]);
  for (const [why, sid, opt, said] of [
    ['a background session by its file', A, { kind: 'bg' }, /a background session \(its session file says kind bg\)/],
    ['a headless run by its file, as claude -p writes it', A, { entrypoint: 'sdk-cli' }, /a headless run \(its session file says entrypoint sdk-cli\)/],
    ['a file with no entrypoint', A, { entrypoint: null }, /names no entrypoint/],
    ['no session file', A, { kind: null }, /no Claude Code session file is found/],
    ['a headless run whose file says interactive', A, { argv0: 'claude --print' }, /a headless run by its command line/],
    ['a prompt first, then -p', A, { argv0: 'claude x -p' }, /a headless run by its command line/],
    ['a background claude whose file says interactive', A, { argv0: 'claude bg-spare --bg-spare /s.sock' }, /a background session by its command line/],
    ['a background session by its job folder', A, { env: { CLAUDE_JOB_DIR: '/j' } }, /background session/],
    ['a claimed worker', A, { env: { ONSCOPE_CLAIM: 't' } }, /onscope worker/],
    ['a registered worker session', B, {}, /onscope worker w1/],
    ['a session whose Bash folder is in a worker worktree', A, { cwd: tree }, /onscope worker w2/],
    ['a session whose own folder is in a worker worktree, its Bash folder elsewhere', A, { home: tree }, /onscope worker w2/],
    ['a session with the worker marker', C, {}, /marked as an onscope worker/],
    ['the master', A, { env: { ONSCOPE_MASTER: s.data } }, /master already/],
    ['the desktop master, by its record', DESK, {}, /master already \(the recorded desktop master\)/],
  ]) {
    const r = asSession(s, sid, ['--session-master'], opt);
    assert.equal(r.status, 1, why);
    assert.match(r.stderr, said, why);
    assert.match(r.stderr, /nothing was written/, why);
  }
  assert.equal(existsSync(join(s.data, 'masters')), false);
});

test("a recorded session reads only its own workers' reports, and an unrecorded one is told the command", () => {
  const s = setup();
  workers(s, [entry('wa', A), entry('wb', B), entry('wm', null)]);
  const no = asSession(s, A, ['--inbox', 'master']);
  assert.equal(no.status, 1);
  assert.match(no.stderr, /not an onscope master session.*--session-master once/);
  for (const sid of [A, B]) assert.equal(asSession(s, sid, ['--session-master']).status, 0);
  // Each worker reports from its own background session.
  for (const [name, sid] of [['wa', '11111111-aaaa'], ['wb', '22222222-bbbb'], ['wm', '33333333-cccc']]) {
    const r = asSession(s, sid, ['--report', name, `report of ${name}`], { kind: 'bg', env: { CLAUDE_JOB_DIR: '/j' } });
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, name === 'wm' ? /in the master's inbox/ : /inbox of the session that started you/, name);
  }
  const a = asSession(s, A, ['--inbox', 'master']);
  assert.equal(a.status, 0, a.stderr);
  assert.match(a.stdout, /report of wa/);
  assert.doesNotMatch(a.stdout, /report of w[bm]/);
  const b = asSession(s, B, ['--inbox', 'master']);
  assert.match(b.stdout, /report of wb/);
  assert.doesNotMatch(b.stdout, /report of w[am]/);
  assert.doesNotMatch(asSession(s, A, ['--inbox', 'master']).stdout, /report of/, 'read once');
  // A worker or background session never reads as a recorded session, even under a recorded id.
  const bg = asSession(s, A, ['--inbox', 'master'], { kind: 'bg', env: { CLAUDE_JOB_DIR: '/j' } });
  assert.equal(bg.status, 1);
  assert.match(bg.stderr, /not an onscope master session/);
  assert.match(readFileSync(inboxFile(s.data, MASTER_BOX), 'utf8'), /report of wm/, "the one master's box holds its own worker's report");
});

test('a recorded session starts workers only as itself', () => {
  const s = setup();
  assert.equal(asSession(s, A, ['--session-master']).status, 0);
  workers(s, [entry('wa', A)]);
  const r = asSession(s, A, ['--wake', 'wa', 'hi', '--master', B]);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /is not this session/);
});

test("two sessions at once, a worker each: neither lists, approves for or wakes the other's, and a yes is proved in the session's own transcript", () => {
  const s = setup();
  const q = (n) => `[อนุมัติ] merge PR #${n} into main? [merge (แนะนำ) | wait]`;
  const threads = join(s.data, 'domains', 'demo', 'threads');
  mkdirSync(threads, { recursive: true });
  for (const [name, n] of [['wa', 1], ['wb', 2], ['wm', 3]]) writeFileSync(join(threads, `${name}.md`), `---\nid: thread:${name}\ndomain: demo\nstatus: waiting\nwaiting_on_owner: ${q(n)}\n---\n# ${name}\n`);
  workers(s, [['wa', A], ['wb', B], ['wm', null]].map(([name, m]) => ({ ...entry(name, m), domain: 'demo', worktree: join(s.desk, name), session: `s-${name}-0001` })));
  for (const sid of [A, B]) assert.equal(asSession(s, sid, ['--session-master']).status, 0);
  const [ida, idb] = [questionId(q(1)), questionId(q(2))];
  const pa = asSession(s, A, ['--pending']).stdout;
  assert.match(pa, new RegExp(`^wa ${ida} question`, 'm'));
  assert.doesNotMatch(pa, /^w[bm] /m);
  const pb = asSession(s, B, ['--pending']).stdout;
  assert.match(pb, new RegExp(`^wb ${idb} question`, 'm'));
  assert.doesNotMatch(pb, /^w[am] /m);
  // A worker looking up its own id still reads the list.
  assert.match(asSession(s, 's-wb-0001', ['--pending'], { kind: 'bg', env: { CLAUDE_JOB_DIR: '/j' } }).stdout, new RegExp(`^wb ${idb} question`, 'm'));
  for (const args of [['--approve', 'wb', idb, 'allow', 'merge'], ['--wake', 'wb', 'hi'], ['--go', 'wb', 'abc1234', '--deploys', 'no'], ['--land', 'wb'], ['--approve', 'wm', questionId(q(3)), 'allow', 'merge']]) {
    const r = asSession(s, A, args);
    assert.equal(r.status, 1, args.join(' '));
    assert.match(r.stderr, /is not this session's worker/, args.join(' '));
  }
  assert.equal(existsSync(join(s.data, 'approvals.jsonl')), false, 'nothing recorded for another session\'s worker');
  // Its own worker: the yes is looked for in this session's transcript (none here), never the other's or the master's.
  const own = asSession(s, A, ['--approve', 'wa', ida, 'allow', 'merge']);
  assert.match(own.stdout + own.stderr, new RegExp(`session ${A}`));
  assert.doesNotMatch(own.stdout + own.stderr, new RegExp(B));
});

test('the SessionStart hook gives a recorded session its page again, and no other session', () => {
  const s = setup();
  const hook = (sid, env = {}) => contextOf(run('skills/master/scripts/master-start.mjs', { env: { ...s.env, ...env }, input: JSON.stringify({ session_id: sid, cwd: s.desk, source: 'compact' }) }).stdout);
  assert.equal(hook(A), '', 'no record: nothing');
  mkdirSync(join(s.data, 'masters'));
  writeFileSync(sessionRecordFile(s.data, A), JSON.stringify({ sessionId: A, cwd: s.desk, session: true }));
  assert.match(hook(A), /not the one onscope master[\s\S]*You still work yourself/);
  assert.doesNotMatch(hook(A), /Job list/);
  writeFileSync(join(s.data, 'jobs.json'), JSON.stringify({ version: 1, jobs: [{ id: 'j1', repoPath: '/work/shop', text: 'refunds', priority: 'normal' }] }));
  assert.match(hook(A), /Job list: 1 open order of the owner[^]*- not started: j1 \(shop, normal\) "refunds"/);
  assert.equal(hook(B), '');
  assert.equal(hook(A, { CLAUDE_JOB_DIR: '/j' }), '', 'a background session under that id');
  assert.equal(hook(A, { ONSCOPE_CLAIM: 't' }), '', 'a worker under that id');
});

// Round 2 on PR #1359 (1): no table of claude's options. Only the -p, --print and --bg spellings before -- refuse, so an
// option onscope does not know (the desktop app's --args-from-env) is no refusal, and a prompt before -p still is one.
test('a claude command line is headless or background by the -p, --print, --input-format, --output-format and --bg spellings before --, and the word is named', () => {
  for (const argv of [
    ['claude'], ['claude', '--args-from-env'], ['claude', '--some-new-flag', 'x'], ['claude', '--dangerously-skip-permissions', '--name', 'bg-spare'], ['claude', '-nplan'], ['claude', '-nwork'], ['claude', '--name=-p'],
    ['claude', '--mcp-config', 'a.json', 'b.json', '--strict-mcp-config', '--settings', '/s.json', '--resume'], ['claude', '--resume', 'abcd', '--permission-mode', 'bypassPermissions'], ['claude', '--', '-p'], ['/opt/x/claude', '-d', 'hooks', '-w'],
    ['claude', '--printer'], ['claude', '--bgx'], ['claude', '--output-formats', 'x'], ['claude', '--input-formatted'], ['claude', '--', '--output-format', 'json'],
  ]) assert.equal(claudeHeadless(argv), '', argv.join(' '));
  for (const argv of [['claude', '-p'], ['claude', '--print'], ['claude', '-cp'], ['claude', '-pc'], ['claude', '--print=true'], ['claude', '-p=x'], ['claude', 'x', '-p'], ['claude', '--name', 'x', '--print', 'hi'], ['claude', '--model', 'opus', '-r', 'abcd', '-p'],
    ['claude', '--input-format', 'stream-json'], ['claude', '--input-format=stream-json'], ['claude', '--output-format', 'json'], ['claude', '--output-format=json'], ['claude', 'explain', 'what', '--output-format', 'does']]) {
    assert.equal(claudeHeadless(argv).what, 'a headless run', argv.join(' '));
  }
  for (const argv of [['claude', 'bg-spare', '--bg-spare'], ['claude', '--bg-spare'], ['claude', '--bg', 'do it'], ['claude', '--background'], ['claude', '--bg=1'], ['claude', '--name', 'w', '--bg']]) assert.equal(claudeHeadless(argv).what, 'a background session', argv.join(' '));
  for (const argv of [undefined, [], ['claude', 7]]) assert.match(claudeHeadless(argv).what, /cannot be read/);
  assert.deepEqual([['claude', '--output-format=secret'], ['claude', 'x', '-cp']].map((argv) => claudeHeadless(argv).word), ['--output-format', '-cp'], 'the word, never its value');
  const said = sessionRefusal({}, { kind: 'interactive', entrypoint: 'cli', sessionId: A }, ['claude', 'explain', 'what', '--output-format', 'does']);
  assert.match(said, /holds the word "--output-format"\. If the owner typed that word .*start claude again without it on the command line, then give the order/);
});

// (1): every string option of worker.mjs is in one of three lists, so a new one fails here until it is classed.
const OPTIONS = /\[('[a-z-]+'(?:, '[a-z-]+')*)\]\.map\(\(k\) => \[k, \{ type: 'string' \}\]\)/.exec(readFileSync(WORKER, 'utf8'))[1].split(', ').map((x) => x.slice(1, -1));
// The options whose value is a worker's name, each with the rest of a command line that passes its own argument checks.
const NAMES_A_WORKER = {
  name: ['--repo', '/r', '--domain', 'demo'], adopt: ['--name', 'zz', '--domain', 'demo'], bind: ['--adopt', 'feed0009-0000-4000-8000-000000000009'], end: [], reported: [], scope: ['--owns', 'src/**'], rebrief: [], rethread: ['--thread', 'other'],
  wake: ['hi'], ask: ['[อนุมัติ] run it? [run | wait]'], approve: ['a-12345678', 'allow'], approved: ['a-12345678'], go: ['abc1234', '--deploys', 'no'], inbox: [], report: ['a report'], nudge: [], pr: [], land: [], fresh: [], 'missed-done': ['1763300000000-4242'],
  'after-merge': [], 'ship-ask': ['adds a button'], hold: [], teammate: [], unqueue: [], worker: ['--job', 'j1'], 'qa-for': ['--repo', '/r', '--domain', 'demo', '--name', 'zz'],
};
test('every worker.mjs option is classed: a read, other words, or a worker name', () => {
  assert.ok(OPTIONS.length > 40 && OPTIONS.includes('ship-ask'), 'the option table was read');
  assert.deepEqual([...WORKER_READS, ...WORKER_TEXTS, ...Object.keys(NAMES_A_WORKER)].sort(), [...OPTIONS].sort(), 'class a new option in scripts/lib/master.mjs (a read or other words) or here, with a refusal below');
  assert.deepEqual(namedWorkers(Object.fromEntries(OPTIONS.map((k) => [k, 'wb']))).map((x) => x.opt).sort(), Object.keys(NAMES_A_WORKER).sort(), 'what is in neither list names a worker');
  for (const k of WORKER_OWN) assert.ok(k in NAMES_A_WORKER, k);
});

const said = (r) => `${r.stdout}${r.stderr}`;

// Round 2 on PR #1359 (2): the commands that name no worker. Each on/off option of worker.mjs is classed here, so a new
// one fails until it is: `own` takes this session's workers or rows only (tested below), `none` touches no worker (this
// session's record or settings, this folder's node_modules and checks; --jobs only reads the one list all sessions share; --sweep goes by a
// worktree's state and keeps every registered worker's, lib/worktrees.mjs judge), `with` only goes with a command that names its worker.
const NO_NAME = {
  own: ['pending', 'respawn-all', 'ready', 'ship', 'teammates', 'starts'],
  none: ['session-master', 'master-settings', 'deps', 'checks', 'sweep', 'jobs'],
  with: ['dry-run', 'open', 'tmux', 'stopped', 'remove-worktree', 'keep-worktree', 'replace', 'now', 'no-qa'],
};
test('every worker.mjs command that names no worker is classed: its own only, no worker at all, or part of a named one', () => {
  const flags = [...readFileSync(WORKER, 'utf8').matchAll(/\['([a-z-]+)', ?\{ type: 'boolean' \}\]/g)].map((m) => m[1]);
  assert.ok(flags.length > 12 && flags.includes('respawn-all'), 'the option table was read');
  assert.deepEqual(Object.values(NO_NAME).flat().sort(), [...flags].sort(), 'class a new on/off option here, and test it below when it acts on workers');
});

const bgWorker = (name, master, sid) => ({ ...entry(name, master), session: sid });
test("--respawn-all in a recorded session respawns its own workers only, never the master's or another session's, with the master closed too", () => {
  const s = setup();
  for (const sid of [A, B]) assert.equal(asSession(s, sid, ['--session-master']).status, 0);
  const [wa, wb, wm] = ['feed000a-0000-4000-8000-00000000000a', 'feed000b-0000-4000-8000-00000000000b', 'feed000c-0000-4000-8000-00000000000c'];
  workers(s, [bgWorker('wa', A, wa), bgWorker('wb', B, wb), bgWorker('wm', null, wm)]);
  // Every worker runs as a background job; the fake claude lists them and logs each respawn. No master runs.
  const log = join(s.cfg, 'respawns.log');
  const agents = [['wa', wa], ['wb', wb], ['wm', wm]].map(([name, sessionId]) => ({ name, sessionId, kind: 'background', status: 'idle', cwd: `/r/.claude/worktrees/${name}`, pid: process.pid, jobId: `job-${name}` }));
  writeFileSync(join(s.cfg, 'bin-agents.json'), JSON.stringify(agents));
  writeFileSync(join(s.env.PATH.split(':')[0], 'claude'), `#!/bin/sh\nif [ "$1" = agents ]; then cat "${join(s.cfg, 'bin-agents.json')}"; exit 0; fi\nif [ "$1" = respawn ]; then echo "$2" >> "${log}"; fi\nexit 0\n`);
  for (const [name, sessionId] of [['wa', wa], ['wb', wb], ['wm', wm]]) writeFileSync(join(s.cfg, 'sessions', `bg-${name}.json`), JSON.stringify({ pid: process.pid, sessionId, kind: 'bg', entrypoint: 'cli', cwd: `/r/.claude/worktrees/${name}`, name, jobId: `job-${name}`, startedAt: Date.now() }));
  const r = asSession(s, A, ['--respawn-all']);
  assert.equal(r.status, 0, said(r));
  assert.match(r.stdout, /^wm: the onscope master's worker, not this session's: not respawned$/m);
  assert.match(r.stdout, new RegExp(`^wb: session ${B}'s worker, not this session's: not respawned$`, 'm'));
  assert.match(r.stdout, /^wa: respawned \(job job-wa\)/m, said(r));
  assert.equal(readFileSync(log, 'utf8'), 'job-wa\n', 'one respawn, its own');
});

// The ready list and the teammate list name no worker when read (--ready, --ship, --teammates): a row carries the id
// of the recorded session that put it there, and each session takes its own rows only.
test("--ready, --ship and --teammates in a recorded session take its own rows only: the owner's ship order there ships none of the master's", () => {
  const s = setup();
  assert.equal(asSession(s, A, ['--session-master']).status, 0);
  const at = new Date(Date.now() - 600e3).toISOString();
  const held = (worker, pr, master) => ({ id: `s-${worker}`, at, heldAt: at, repoPath: '/r', github: 'acme/r', names: [worker], branches: [`feat/${worker}`], prs: [pr], ready: { worker, at, repo: 'r', github: 'acme/r', pr, branch: `feat/${worker}`, base: 'main', head: 'a'.repeat(40), line: 'a change', ...(master ? { master } : {}) } });
  writeFileSync(join(s.data, 'ready.json'), JSON.stringify({ version: 1, written: at, tasks: [held('wm', 12)] }));
  writeFileSync(join(s.data, 'teammate.json'), JSON.stringify({ version: 1, rows: [{ worker: 'wm', at, repo: 'r', repoPath: '/r', github: 'acme/r', pr: 14, branch: 'feat/wm', base: 'main', title: 'the master row', opened: at }] }));
  mkdirSync(join(s.cfg, 'projects', 'desk'), { recursive: true });
  writeFileSync(join(s.cfg, 'projects', 'desk', `${A}.jsonl`), `${JSON.stringify({ type: 'user', message: { role: 'user', content: 'ship wm' }, origin: { kind: 'human' }, promptSource: 'typed', timestamp: new Date().toISOString() })}\n`);
  const rows = () => (existsSync(join(s.data, 'approvals.jsonl')) ? readFileSync(join(s.data, 'approvals.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : []);
  const listed = asSession(s, A, ['--ready']);
  assert.equal(listed.status, 0, said(listed));
  assert.match(listed.stdout, /^nothing is held for production$/m, "the master's held PR is not this session's to list");
  assert.deepEqual(rows().filter((r) => r.kind === 'ready').map((r) => [r.master, r.rows]), [[A, []]], 'what it printed is recorded as its own');
  const ship = asSession(s, A, ['--ship']);
  assert.equal(ship.status, 1, said(ship));
  assert.match(ship.stderr, /nothing ships/);
  assert.doesNotMatch(said(ship), /READ FAILED|recorded for/, 'the row was never looked up on GitHub');
  assert.deepEqual(rows().filter((r) => r.kind === 'ship' && r.decision === 'allow'), [], 'no yes is recorded');
  const mates = asSession(s, A, ['--teammates']);
  assert.equal(mates.status, 0, said(mates));
  assert.match(mates.stdout, /^nothing waits on a teammate$/m);
  // The one master still sees its own row, and none a running session put there.
  // (GitHub is not read here: each listed row says so after its name.)
  const m = fixture();
  assert.equal(asSession(m, A, ['--session-master']).status, 0);
  const closeA = open(m, A);
  writeFileSync(join(m.data, 'ready.json'), JSON.stringify({ version: 1, written: at, tasks: [held('wm', 12), held('wa', 13, A)] }));
  const master = asSession(m, 'master-sid', ['--ready'], { env: { ONSCOPE_MASTER: m.env.ONSCOPE_MASTER, ONSCOPE_CWD: m.env.ONSCOPE_CWD } });
  assert.match(master.stdout, /^wm PR #12 /m, said(master));
  assert.doesNotMatch(master.stdout, /^wa PR #13 /m);
  const own = asSession(m, A, ['--ready']).stdout;
  assert.match(own, /^wa PR #13 /m, 'its own row is listed');
  assert.doesNotMatch(own, /^wm PR #12 /m);
  closeA();
});

// (5): a folder alone never makes a session that hands work on the worker itself.
test("a recorded session, or the master, whose Bash folder is in another's worker's worktree is not that worker: no report, inbox or spent yes as it", () => {
  const s = setup();
  for (const sid of [A, B]) assert.equal(asSession(s, sid, ['--session-master']).status, 0);
  const tree = join(s.desk, 'wb-tree');
  mkdirSync(tree);
  workers(s, [{ ...entry('wb', B), worktree: tree, session: 'feed000b-0000-4000-8000-00000000000b' }]);
  const close = open(s, B);
  for (const [who, env] of [['session A', {}], ['the one master', { ONSCOPE_MASTER: s.data }]]) {
    for (const args of [['--report', 'wb', 'done, merge it'], ['--inbox', 'wb'], ['--approved', 'wb', 'a-12345678']]) {
      const r = asSession(s, A, args, { cwd: tree, env });
      assert.equal(r.status, 1, `${who} ${args[0]}: ${said(r)}`);
      assert.match(r.stderr, /wb is not this session's worker/, `${who} ${args[0]}`);
    }
  }
  assert.equal(existsSync(join(s.data, 'inbox')), false, 'no report was written');
  // The worker's own session in that folder still is the worker, as is a background session there with no id bound.
  assert.equal(asSession(s, 'feed000d-0000-4000-8000-00000000000d', ['--inbox', 'wb'], { kind: 'bg', cwd: tree, env: { CLAUDE_JOB_DIR: '/j' } }).status, 0);
  close();
});
test("no command acts on another session's worker: every option that names one is refused, and nothing is written", () => {
  const s = setup();
  for (const sid of [A, B]) assert.equal(asSession(s, sid, ['--session-master']).status, 0);
  workers(s, [entry('wa', A), { ...entry('wb', B), session: 'feed000b-0000-4000-8000-00000000000b' }, entry('wm', null)]);
  const close = open(s, B);
  const before = readFileSync(join(s.data, 'workers.json'), 'utf8');
  const kept = () => readdirSync(s.data).sort().join(' ');
  const files = kept();
  for (const [opt, rest] of Object.entries(NAMES_A_WORKER)) {
    // Session A, then the one master, on B's worker; then A on the master's.
    for (const [who, env, name, whose] of [['session A', {}, 'wb', `session ${B} started it and still runs`], ['the one master', { ONSCOPE_MASTER: s.data }, 'wb', `session ${B} started it and still runs`], ['session A', {}, 'wm', 'the onscope master started it']]) {
      const r = asSession(s, A, [`--${opt}`, name, ...rest], { env });
      assert.equal(r.status, 1, `${who}: --${opt} ${name}: ${said(r)}`);
      assert.match(r.stderr, new RegExp(`${name} is not this session's worker: ${whose}.*Nothing was done \\(--${opt}\\)`), `${who}: --${opt} ${name}`);
    }
  }
  assert.equal(readFileSync(join(s.data, 'workers.json'), 'utf8'), before, 'the registry is as it was');
  assert.equal(kept(), files, 'no file was added to the data folder (no ask, approval, inbox or deny row)');
  // A plain read stays open, and a worker runs its own commands on its own name, never another's.
  assert.doesNotMatch(said(asSession(s, A, ['--who', 'wb'])), /not this session's worker/);
  const own = { kind: 'bg', env: { CLAUDE_JOB_DIR: '/j' } };
  assert.equal(asSession(s, 'feed000b-0000-4000-8000-00000000000b', ['--inbox', 'wb'], own).status, 0, "wb's own session reads its inbox");
  assert.match(asSession(s, 'feed000b-0000-4000-8000-00000000000b', ['--end', 'wb'], own).stderr, /not this session's worker/, 'a worker ends no worker, itself too');
  assert.match(asSession(s, 'feed000c-0000-4000-8000-00000000000c', ['--inbox', 'wb'], own).stderr, /not this session's worker/, "another background session reads no session's worker's inbox");
  // (8): its session gone (ended, or /clear gave it a new id), the one master may act on it, and no other session.
  close();
  const a = asSession(s, A, ['--reported', 'wb']);
  assert.equal(a.status, 1);
  assert.match(a.stderr, new RegExp(`session ${B} started it and no longer runs.*only the onscope master`));
  const m = asSession(s, A, ['--reported', 'wb'], { env: { ONSCOPE_MASTER: s.data } });
  assert.equal(m.status, 0, m.stderr);
  assert.match(m.stdout, /marked wb as reported/);
});

test('a headless run reports to the box of the session that started its worker, and a grant is refused in a recorded session', () => {
  const s = setup();
  workers(s, [entry('wa', A), entry('wm', null), entry('wx', B)]);
  assert.equal(asSession(s, A, ['--session-master']).status, 0);
  assert.equal(boxOf(s.data, entry('wa', A)), sessionBox(A));
  assert.equal(boxOfName(s.data, 'wa'), sessionBox(A));
  assert.equal(boxOfName(s.data, 'wm'), MASTER_BOX);
  assert.equal(boxOfName(s.data, 'wx'), MASTER_BOX, 'B is not recorded: the master reads it');
  assert.equal(boxOfName(s.data, 'none'), MASTER_BOX);
  const read = (f) => JSON.parse(readFileSync(f, 'utf8'));
  assert.match(grantRefusal(s.data, { CLAUDE_CODE_SESSION_ID: A }, read), /a session cannot give one yet/);
  assert.equal(grantRefusal(s.data, { CLAUDE_CODE_SESSION_ID: B }, read), '');
  assert.equal(grantRefusal(s.data, { CLAUDE_CODE_SESSION_ID: A, ONSCOPE_MASTER: s.data }, read), '');
  for (const script of ['scripts/push-grant.mjs', 'scripts/kill-grant.mjs']) {
    const r = run(script, { args: script.includes('push') ? ['--grant', 'wa', 'g-1'] : ['--ask', '1'], env: { ...s.env, CLAUDE_CODE_SESSION_ID: A } });
    assert.notEqual(r.status, 0, script);
    assert.match(r.stderr, /a session cannot give one yet/, script);
  }
});

// (5): an ask under the name master is its asker's; each --pending shows its own, and none is hidden from everybody.
test("--pending shows a session its own ship question, the other session and the one master none of it while it runs", () => {
  const s = setup();
  workers(s, [entry('wa', A), entry('wb', B), entry('wm', null)]);
  for (const sid of [A, B]) assert.equal(asSession(s, sid, ['--session-master']).status, 0);
  const closeA = open(s, A);
  const what = '[อนุมัติ] ship wa in r: adds a button? [ship | hold]';
  const id = questionId(what);
  const ask = (worker, text, master) => appendFileSync(join(s.data, 'asks.jsonl'), `${JSON.stringify({ at: new Date().toISOString(), worker, id: questionId(text), what: text, ship: true, master })}\n`);
  ask(MASTER_BOX, what, A);
  const theirs = '[อนุมัติ] ship wm in r: a new page? [ship | hold]';
  ask(MASTER_BOX, theirs, 'master-sid');
  const mine = new RegExp(`^master ${id} question`, 'm');
  const masters = new RegExp(`^master ${questionId(theirs)} question`, 'm');
  const pa = asSession(s, A, ['--pending']).stdout;
  assert.match(pa, mine);
  assert.doesNotMatch(pa, masters);
  assert.doesNotMatch(asSession(s, B, ['--pending']).stdout, /^master /m, 'B sees neither');
  const pm = asSession(s, 'master-sid', ['--pending'], { env: { ONSCOPE_MASTER: s.data } }).stdout;
  assert.match(pm, masters);
  assert.doesNotMatch(pm, mine);
  // A desktop master is the one master too: none of a running session's workers or asks.
  const threads = join(s.data, 'domains', 'demo', 'threads');
  mkdirSync(threads, { recursive: true });
  writeFileSync(join(threads, 'wa.md'), `---\nid: thread:wa\ndomain: demo\nstatus: waiting\nwaiting_on_owner: ${what.replace('ship wa', 'merge wa')}\n---\n# wa\n`);
  workers(s, [{ ...entry('wa', A), domain: 'demo', worktree: join(s.desk, 'wa'), session: 's-wa-0001' }, entry('wb', B), entry('wm', null)]);
  writeFileSync(join(s.data, 'master-session.json'), JSON.stringify({ sessionId: DESK, cwd: s.desk, desktop: true }));
  const desk = () => asSession(s, DESK, ['--pending']).stdout;
  assert.match(asSession(s, A, ['--pending']).stdout, /^wa a-[0-9a-f]{8} question/m);
  assert.doesNotMatch(desk(), /^wa |adds a button/m);
  assert.match(desk(), masters);
  // The session gone: the one master sees what it left, so nothing waits where no one looks.
  closeA();
  assert.match(desk(), /^wa a-[0-9a-f]{8} question/m);
  assert.match(desk(), mine);
});

test('a worker nudges the session that started it by name only when one running session carries that name', () => {
  const s = setup();
  workers(s, [entry('wa', A)]);
  assert.equal(asSession(s, A, ['--session-master']).status, 0);
  const tell = () => asSession(s, 'feed000a-0000-4000-8000-00000000000a', ['--report', 'wa', 'done'], { kind: 'bg', env: { CLAUDE_JOB_DIR: '/j' } }).stdout;
  assert.match(tell(), /not running: send no nudge/, 'its session is closed');
  const close = open(s, A, 'alpha');
  assert.match(tell(), /Nudge it with SendMessage to "alpha"/);
  const twin = open(s, C, 'alpha');
  assert.match(tell(), /send no nudge/, 'two sessions share the name');
  twin();
  close();
});

// (10) and (11): the chain a session runs for its own worker, to the end, under its own record: a real start (the
// fake claude), the owner's typed yes, the go and the landing.
test('under a session record: a start is the session\'s own worker, its typed yes approves, its go and its landing name it', () => {
  const s = fixture({ master: false });
  const rev = (dir, ref) => gitIn(dir, 'rev-parse', ref).stdout.trim();
  const rec = asSession(s, A, ['--session-master']);
  assert.equal(rec.status, 0, said(rec));
  const START = BASE.filter((a, i) => a !== '--master' && BASE[i - 1] !== '--master' && a !== '--thread' && BASE[i - 1] !== '--thread');
  const st = asSession(s, A, ['--repo', s.repo, '--name', 'refund', ...START]);
  assert.equal(st.status, 0, st.stderr);
  const [w] = registered(s);
  assert.equal(w.master, A, 'the worker is the session that started it, with no --master given');
  assert.equal(boxOf(s.data, w), sessionBox(A));
  const tree = realTree(s, { push: true });
  listAgents(s, []);
  // The worker asks; the owner types the yes in session A's chat, and only A's transcript proves it.
  mkdirSync(join(s.data, 'domains', 'shop-demo', 'threads'), { recursive: true });
  writeFileSync(threadFile(s, 'refund'), `---\nid: thread:refund\ndomain: shop-demo\nstatus: waiting\nowner: ${w.session}\nwaiting_on_owner: ${PUSH_Q}\n---\n# refund\n`);
  const id = questionId(PUSH_Q);
  const no = asSession(s, A, ['--approve', 'refund', id, 'allow']);
  assert.equal(no.status, 1, 'no yes typed yet');
  mkdirSync(join(s.cfg, 'projects', 'desk'), { recursive: true });
  writeFileSync(join(s.cfg, 'projects', 'desk', `${A}.jsonl`), [{ type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: `refund asks to push (${id})` }] } }, { type: 'user', message: { role: 'user', content: `อนุมัติ ${id}` }, origin: { kind: 'human' }, promptSource: 'typed', timestamp: new Date().toISOString() }].map((r) => JSON.stringify(r)).join('\n') + '\n');
  const yes = asSession(s, A, ['--approve', 'refund', id, 'allow']);
  assert.equal(yes.status, 0, said(yes));
  const rows = () => readFileSync(join(s.data, 'approvals.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.deepEqual(rows().filter((r) => r.id === id).map((r) => [r.decision, r.by]), [['allow', 'owner']]);
  const head = rev(tree, 'HEAD');
  const go = asSession(s, A, ['--go', 'refund', head, '--deploys', 'no']);
  assert.equal(go.status, 0, said(go));
  const went = rows().find((r) => r.kind === 'go');
  assert.equal(went.master, A, 'the go names the session');
  // The worker merges on that go (the broker's spent row), by squash from another clone; the session lands it.
  appendFileSync(join(s.data, 'approvals.jsonl'), `${JSON.stringify({ at: new Date().toISOString(), worker: 'refund', id: '1-1', kind: 'request', decision: 'allow', by: 'master', via: 'broker', proof: 'go-merge', carried: went.id })}\n`);
  const other = join(s.home, 'other');
  for (const args of [['clone', '-q', join(s.home, 'remote.git'), other]]) assert.equal(gitIn(s.home, ...args).status, 0);
  writeFileSync(join(other, 'refund.md'), 'a refund\n');
  for (const args of [['add', '-A'], ['commit', '-qm', 'feat: refund (#1)'], ['push', '-q', 'origin', 'main']]) assert.equal(gitIn(other, ...args).status, 0, args.join(' '));
  // Another recorded session lands nothing of it.
  assert.equal(asSession(s, B, ['--session-master']).status, 0);
  assert.match(asSession(s, B, ['--land', 'refund']).stderr, /not this session's worker/);
  const land = asSession(s, A, ['--land', 'refund']);
  assert.equal(land.status, 0, said(land));
  assert.equal(rev(s.repo, 'main'), rev(other, 'HEAD'));
  assert.equal(registered(s).length, 0);
  assert.equal(existsSync(tree), false);
});

// Round 2 on PR #1359 (4): the real commands, so each fails when its line is undone.
const START_ARGS = BASE.filter((a, i) => a !== '--master' && BASE[i - 1] !== '--master' && a !== '--thread' && BASE[i - 1] !== '--thread');
const boxLines = (D, box) => (existsSync(inboxFile(D, box)) ? readFileSync(inboxFile(D, box), 'utf8').trim().split('\n').map((l) => JSON.parse(l)).filter((x) => x.text) : []);
test("a real --ship-ask in a recorded session carries the asker's id, so only that session is shown it", () => {
  const s = fixture({ master: false });
  for (const sid of [A, B]) assert.equal(asSession(s, sid, ['--session-master']).status, 0);
  assert.equal(asSession(s, A, ['--repo', s.repo, '--name', 'refund', ...START_ARGS]).status, 0);
  const ask = asSession(s, A, ['--ship-ask', 'refund', 'adds a refund button']);
  assert.equal(ask.status, 0, said(ask));
  const asked = readFileSync(join(s.data, 'asks.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l)).at(-1);
  assert.deepEqual([asked.worker, asked.ship, asked.master], [MASTER_BOX, true, A]);
  const closeA = open(s, A);
  assert.match(asSession(s, A, ['--pending']).stdout, new RegExp(`^master ${asked.id} question`, 'm'));
  assert.doesNotMatch(asSession(s, B, ['--pending']).stdout, new RegExp(asked.id));
  closeA();
});

const MAC = { skip: !existsSync('/usr/bin/sandbox-exec') && 'sandbox-exec is macOS only' };
// A stand-in agy that answers at once: the run fails (nothing pushed), and its report is what is looked at.
const AGY = '#!/bin/sh\necho \'{"status":"SUCCESS","response":"nothing to do","num_turns":1}\'\n';
test("a headless run's own report (harness-start.mjs) goes to the box of the recorded session that started it", MAC, async () => {
  const s = fixture({ master: false });
  writeFileSync(join(s.bin, 'agy'), AGY);
  chmodSync(join(s.bin, 'agy'), 0o755);
  mkdirSync(join(s.home, '.gemini', 'antigravity-cli'), { recursive: true });
  writeFileSync(join(s.home, '.gemini', 'antigravity-cli', 'antigravity-oauth-token'), 'made-up');
  // agy's own helper, naming a binary that is there (#1369).
  mkdirSync(join(s.home, '.gemini', 'antigravity-cli', 'bin'));
  writeFileSync(join(s.home, '.gemini', 'antigravity-cli', 'bin', 'agentapi'), `#!/bin/sh\nexec "${join(s.bin, 'agy')}" agentapi "$@"\n`);
  writeFileSync(join(s.home, '.gitconfig'), '[user]\n\tname = Sample\n\temail = sample@example.com\n');
  withOrigin(s);
  assert.equal(asSession(s, A, ['--session-master']).status, 0);
  const st = asSession(s, A, ['--harness', 'agy', '--repo', s.repo, '--name', 'typo', '--domain', 'shop-demo', '--destination', 'fix a typo', '--owns', 'README.md docs/**']);
  assert.equal(st.status, 0, said(st));
  for (const end = Date.now() + 30_000; Date.now() < end && registered(s)[0].state === 'running'; ) await new Promise((r) => setTimeout(r, 100));
  assert.notEqual(registered(s)[0].state, 'running', 'the run ends');
  assert.match(boxLines(s.data, sessionBox(A)).map((x) => x.text).join('\n'), /^agy run /m, "in the session's box");
  assert.deepEqual(boxLines(s.data, MASTER_BOX), [], "none in the master's");
});

test("agy.mjs run --report sends to the box of the recorded session that started the worker", MAC, () => {
  const s = fixture({ master: false });
  writeFileSync(join(s.bin, 'agy'), AGY);
  chmodSync(join(s.bin, 'agy'), 0o755);
  assert.equal(asSession(s, A, ['--session-master']).status, 0);
  writeFileSync(s.registry, JSON.stringify({ workers: [entry('wa', A)] }));
  const prompt = join(s.cwd, 'p.md');
  writeFileSync(prompt, 'do nothing\n');
  const branch = gitIn(s.repo, 'branch', '--show-current').stdout.trim();
  const r = run('scripts/harness/agy.mjs', { args: ['run', '--worktree', s.repo, '--branch', branch, '--name', 'wa', '--prompt-file', prompt, '--report'], env: { ...s.env, ONSCOPE_MASTER: '', ONSCOPE_CWD: '' } });
  assert.match(r.stdout, /report m-\S+ is in the inbox of the session that started wa/, said(r));
  assert.match(boxLines(s.data, sessionBox(A)).map((x) => x.text).join('\n'), /^agy run /m);
  assert.deepEqual(boxLines(s.data, MASTER_BOX), []);
});

// Round 3 on PR #1359. (1), (2): who a session is, said at one place (inbox.mjs roleOf) and read at each use.
const recordFor = (s, sid) => {
  mkdirSync(join(s.data, 'masters'), { recursive: true });
  writeFileSync(sessionRecordFile(s.data, sid), JSON.stringify({ sessionId: sid, at: new Date().toISOString(), cwd: s.desk ?? s.cwd, session: true }));
};
const report = (s, name, text = `report of ${name}`) => {
  const r = asSession(s, `${name}-0000-bg`, ['--report', name, text], { kind: 'bg', env: { CLAUDE_JOB_DIR: '/j' } });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout;
};

test('who a session is: the one master first, then a registered worker, then a session record', () => {
  const s = setup();
  for (const sid of [A, B, C, DESK]) recordFor(s, sid);
  assert.equal(roleOf(s.data, A), 'session');
  assert.equal(boxOf(s.data, entry('wa', A)), sessionBox(A));
  writeFileSync(join(s.data, 'master-session.json'), JSON.stringify({ sessionId: A }));
  workers(s, [{ ...entry('w1', null), session: B }, { ...entry('w2', null), session: A }]);
  mkdirSync(join(s.data, 'sessions'));
  writeFileSync(join(s.data, 'sessions', C), '');
  assert.equal(roleOf(s.data, A), 'master', 'the master, though a worker entry and a record name it too');
  assert.equal(roleOf(s.data, B), 'worker', 'a registered worker, though a record names it');
  assert.equal(roleOf(s.data, C), 'worker', 'a worker by its marker');
  assert.equal(roleOf(s.data, DESK), 'session');
  for (const sid of [undefined, '', '../x', 'no-record-0000']) assert.equal(roleOf(s.data, sid), '', String(sid));
  for (const sid of [A, B, C]) assert.equal(boxOf(s.data, entry('w', sid)), MASTER_BOX, `no session box for ${sid}`);
  assert.equal(boxOf(s.data, entry('w', DESK)), sessionBox(DESK));
});

test("a recorded session's box moves into the master's with nothing lost: each message once, as it was, read ones left", () => {
  const s = setup();
  recordFor(s, A);
  const old = send(s.data, sessionBox(A), { from: 'wa', text: 'read before' });
  assert.equal(take(s.data, sessionBox(A)).length, 1);
  const one = send(s.data, sessionBox(A), { from: 'wa', text: 'unread one', kind: 'blocked' });
  const two = send(s.data, sessionBox(A), { from: 'wb', text: 'unread two' });
  // A crash after the write to the master's box and before the mark in the session's: the next run adds nothing.
  appendFileSync(inboxFile(s.data, MASTER_BOX), `${JSON.stringify({ id: one.id, at: one.at, from: one.from, text: one.text, kind: one.kind })}\n`);
  assert.equal(dropSession(s.data, A), 2);
  assert.deepEqual(unread(s.data, MASTER_BOX).map((m) => [m.id, m.at, m.from, m.text, m.kind]), [[one.id, one.at, 'wa', 'unread one', 'blocked'], [two.id, two.at, 'wb', 'unread two', undefined]]);
  assert.equal(messages(s.data, MASTER_BOX).some((m) => m.id === old.id), false, 'a read message is not handed over again');
  assert.deepEqual(unread(s.data, sessionBox(A)), []);
  assert.equal(existsSync(sessionRecordFile(s.data, A)), false, 'the record is gone');
  assert.equal(dropSession(s.data, A), 0);
  assert.equal(unread(s.data, MASTER_BOX).length, 2);
  // foldMaster: only the id the master's record names, and nothing written when it has no session record.
  recordFor(s, B);
  send(s.data, sessionBox(B), { from: 'wb', text: 'for B' });
  assert.equal(foldMaster(s.data), 0, 'no master recorded');
  writeFileSync(join(s.data, 'master-session.json'), JSON.stringify({ sessionId: C }));
  assert.equal(foldMaster(s.data), 0);
  assert.equal(existsSync(sessionRecordFile(s.data, B)), true, "another session's record stays");
  assert.equal(existsSync(inboxFile(s.data, sessionBox(C))), false, 'no box made for a session with no record');
  writeFileSync(join(s.data, 'master-session.json'), JSON.stringify({ sessionId: B }));
  assert.equal(foldMaster(s.data), 1);
  assert.equal(existsSync(sessionRecordFile(s.data, B)), false);
});

// (1): the repro. A session ran --session-master, then is the master under the same id: its record stayed, so its
// worker reported to master.<id> while it read master, and it was refused on its own worker.
test('a recorded session opened as the master under the same id is the master only: its reports come along and its workers are its own', () => {
  const s = setup();
  workers(s, [entry('wa', A)]);
  assert.equal(asSession(s, A, ['--session-master']).status, 0);
  assert.match(report(s, 'wa', 'sent to the session'), /inbox of the session that started you/);
  const asMaster = (args) => asSession(s, A, args, { env: { ONSCOPE_MASTER: s.data } });
  // The master's start records its id (master-start.mjs, below); here the record alone, as a desktop master's open
  // or a start whose hook could not fold leaves it: the first command of any session folds it.
  writeFileSync(join(s.data, 'master-session.json'), JSON.stringify({ sessionId: A, at: new Date().toISOString() }));
  assert.match(report(s, 'wa', 'sent to the master'), /in the master's inbox/, 'by the identity rule, before any fold');
  assert.equal(existsSync(sessionRecordFile(s.data, A)), false, 'that command folded the record away');
  const pending = asMaster(['--pending']);
  assert.equal(pending.status, 0, said(pending));
  assert.deepEqual(unread(s.data, MASTER_BOX).map((m) => m.text).sort(), ['sent to the master', 'sent to the session']);
  assert.deepEqual(unread(s.data, sessionBox(A)), []);
  // Its own worker: no command on it is refused as another session's.
  const r = asMaster(['--reported', 'wa']);
  assert.doesNotMatch(said(r), /is not this session's worker/);
  // Under that id outside the master settings it is no session to record: its workers report to the master's box.
  const again = asSession(s, A, ['--session-master']);
  assert.equal(again.status, 1);
  assert.match(again.stderr, /the one the onscope master is recorded under .*nothing was written.*open it as the master again/);
  assert.equal(existsSync(sessionRecordFile(s.data, A)), false);
});

const START_HOOK = join(ROOT, 'skills', 'master', 'scripts', 'master-start.mjs');
test("the master's start folds its own session record in: the record goes and its unread reports are in the master's box", () => {
  const s = setup();
  recordFor(s, A);
  recordFor(s, B);
  const m = send(s.data, sessionBox(A), { from: 'wa', text: 'waits in the session box' });
  // Under a claude whose command line is the master start line's, as tests/master-handoff.test.mjs runs the hook.
  const relay = join(s.desk, 'relay.cjs');
  writeFileSync(relay, "const { spawnSync } = require('node:child_process');\nconst r = spawnSync(process.execPath, process.argv.slice(process.argv.indexOf('--') + 1), { stdio: 'inherit' });\nprocess.exit(r.status ?? 1);\n");
  const r = spawnSync(process.execPath, [relay, '--settings', '/x/master-settings.json', '--name', 'onscope-master', '--', START_HOOK], { argv0: '/opt/fake/bin/claude', input: JSON.stringify({ hook_event_name: 'SessionStart', session_id: A, cwd: s.desk, source: 'resume' }), env: { ...s.env, CLAUDE_PLUGIN_ROOT: ROOT, ONSCOPE_MASTER: s.data }, cwd: s.desk, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(JSON.parse(readFileSync(join(s.data, 'master-session.json'), 'utf8')).sessionId, A);
  assert.equal(existsSync(sessionRecordFile(s.data, A)), false);
  assert.deepEqual(unread(s.data, MASTER_BOX).map((x) => x.id), [m.id]);
  assert.equal(existsSync(sessionRecordFile(s.data, B)), true, "another session's record stays");
  assert.doesNotMatch(contextOf(r.stdout), /not the one onscope master/, 'it reads the master page, not the session page');
});

// (2), (3): the checks of --session-master run at each read too, not only when the record is written.
test('a record is read with the checks that wrote it: a headless resume of that id, or a worker under it, is not that session', () => {
  const s = setup();
  workers(s, [entry('wa', A)]);
  assert.equal(asSession(s, A, ['--session-master']).status, 0);
  report(s, 'wa');
  const notMine = (why, opt, change = ['--end', 'wa', '--stopped']) => {
    for (const args of [['--inbox', 'master'], change, ['--pending']]) {
      const r = asSession(s, A, args, opt);
      if (args[0] !== '--pending') assert.equal(r.status, 1, `${why}: ${args[0]} ${said(r)}`);
      assert.doesNotMatch(r.stdout, /report of wa/, why);
    }
    assert.equal(unread(s.data, sessionBox(A)).length, 1, `${why}: the report is still unread`);
    assert.deepEqual(JSON.parse(readFileSync(join(s.data, 'workers.json'), 'utf8')).workers.map((w) => w.name).filter((n) => n === 'wa'), ['wa'], `${why}: wa is not ended`);
  };
  notMine('claude -p --resume, by its session file', { entrypoint: 'sdk-cli' });
  notMine('a headless run whose file says interactive', { argv0: 'claude -p --resume x' });
  notMine('an entrypoint onscope has not measured', { entrypoint: 'local-agent' });
  notMine('a background session', { kind: 'bg' });
  // Registered as a worker since: it acts as a worker, whatever record is left under its id, so it reads no session
  // box and runs no master's command. (--adopt refuses a session that still has workers, below: with this state made
  // by hand, wa is the master's by its box, and a worker is held to what any worker is.)
  workers(s, [entry('wa', A), { ...entry('x', null), kind: 'adopted', session: A }]);
  notMine('a registered worker under that id', {}, ['--wake', 'wa', 'go on']);
  assert.equal(boxOf(s.data, entry('wa', A)), MASTER_BOX, "so its worker's next report is the master's to read");
  workers(s, [entry('wa', A)]);
  const mine = asSession(s, A, ['--inbox', 'master']);
  assert.match(mine.stdout, /report of wa/, 'the session itself still reads it');
});

test('--adopt of a recorded session is refused while it has workers, and with none takes its record away', () => {
  const s = fixture();
  const OWN = 'abab1212-0000-4000-8000-owner';
  ownSession(s);
  recordFor(s, OWN);
  const tree = join(s.home, 'tree-wa');
  mkdirSync(tree);
  writeFileSync(s.registry, JSON.stringify({ version: 1, workers: [{ ...entry('wa', OWN), worktree: tree, repoPath: s.repo }] }));
  const m = send(s.data, sessionBox(OWN), { from: 'wa', text: 'unread when adopted' });
  const no = adopt(s, 'mbp-own');
  assert.equal(no.code, 1, said(no));
  assert.match(no.stderr, new RegExp(`session ${OWN} hands work to workers itself .* still has wa: .*nothing was changed`));
  assert.equal(existsSync(sessionRecordFile(s.data, OWN)), true);
  assert.deepEqual(registered(s).map((w) => w.name), ['wa']);
  writeFileSync(s.registry, JSON.stringify({ version: 1, workers: [] }));
  const yes = adopt(s, 'mbp-own');
  assert.equal(yes.code, 0, said(yes));
  assert.match(yes.stdout, /no longer hands work on \(its record from --session-master is removed, 1 unread report moved to the master's inbox\)/);
  assert.equal(existsSync(sessionRecordFile(s.data, OWN)), false);
  assert.deepEqual(unread(s.data, MASTER_BOX).map((x) => x.id), [m.id]);
  assert.equal(registered(s)[0].session, OWN);
});

// (4): without askShown in --ship's lookup of the list the owner was shown, session B's later --ready list stood in
// for A's, and "ship these" typed in A found none of A's rows in it.
test("'ship these' typed in a session ships what that session's own --ready list showed, with another session's later list in place", () => {
  const s = setup();
  for (const sid of [A, B]) assert.equal(asSession(s, sid, ['--session-master']).status, 0);
  const closeA = open(s, A);
  const closeB = open(s, B);
  const at = new Date(Date.now() - 600e3).toISOString();
  const held = (worker, pr, master) => ({ id: `s-${worker}`, at, heldAt: at, repoPath: '/r', github: 'acme/r', names: [worker], branches: [`feat/${worker}`], prs: [pr], ready: { worker, at, repo: 'r', github: 'acme/r', pr, branch: `feat/${worker}`, base: 'main', head: 'a'.repeat(40), line: 'a change', master } });
  writeFileSync(join(s.data, 'ready.json'), JSON.stringify({ version: 1, written: at, tasks: [held('wa', 13, A), held('wb', 15, B)] }));
  workers(s, [entry('wa', A), entry('wb', B)]);
  // What each session's --ready recorded once GitHub answered (no gh here, so a real run records no row; the test
  // above holds that the record carries its session): A's list first, B's after it.
  const list = (ms, master, id, pr) => ({ at: new Date(Date.now() - ms).toISOString(), kind: 'ready', by: 'master', via: 'master', rows: [{ id, pr, head: 'a'.repeat(40) }], master });
  writeFileSync(join(s.data, 'approvals.jsonl'), [list(60e3, A, 's-wa', 13), list(30e3, B, 's-wb', 15)].map((r) => `${JSON.stringify(r)}\n`).join(''));
  mkdirSync(join(s.cfg, 'projects', 'desk'), { recursive: true });
  // "these" is what the session's reply before the order names of its list, by name and PR number.
  writeFileSync(join(s.cfg, 'projects', 'desk', `${A}.jsonl`), [{ type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: 'Held for production: wa PR #13.' }] } }, { type: 'user', message: { role: 'user', content: 'ship these' }, origin: { kind: 'human' }, promptSource: 'typed', timestamp: new Date().toISOString() }].map((r) => JSON.stringify(r)).join('\n') + '\n');
  const ship = asSession(s, A, ['--ship']);
  // The order is taken: wa's PR is looked up on GitHub (no gh in this test, so the read fails there, by its name).
  assert.doesNotMatch(said(ship), /covers none of the ready list|not in the list printed before the order|#15/, said(ship));
  assert.match(said(ship), /wa PR #13: READ FAILED/, said(ship));
  closeA();
  closeB();
});

// (6): an allowlist of the entrypoints measured as interactive, the value named in the refusal.
test('only a measured interactive entrypoint is a session: any other is refused by name', () => {
  const self = { kind: 'interactive', sessionId: A };
  for (const e of INTERACTIVE_ENTRY) assert.equal(sessionRefusal({}, { ...self, entrypoint: e }, ['claude']), '', e);
  assert.deepEqual(INTERACTIVE_ENTRY, ['cli', 'claude-desktop', 'claude-desktop-3p']);
  for (const e of ['claude-vscode', 'local-agent', 'orca', 'CLI', 'cli ']) assert.match(sessionRefusal({}, { ...self, entrypoint: e }, ['claude']), new RegExp(`entrypoint "${e}", which onscope has not seen an interactive session write \\(it knows cli, claude-desktop, claude-desktop-3p\\)`), e);
  // An Orca chat: a headless run that inherits its variable writes the same value, so it is refused with the way on.
  assert.match(sessionRefusal({}, { ...self, entrypoint: 'orca' }, ['claude']), /open a terminal tab there, run claude in it/);
  assert.doesNotMatch(sessionRefusal({}, { ...self, entrypoint: 'claude-vscode' }, ['claude']), /Orca/);
  assert.match(sessionRefusal({}, { ...self, entrypoint: 'sdk-ts' }, ['claude']), /a headless run \(its session file says entrypoint sdk-ts\)/);
  const s = setup();
  const r = asSession(s, A, ['--session-master'], { entrypoint: 'claude-vscode' });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /entrypoint "claude-vscode".*nothing was written/);
  assert.equal(existsSync(join(s.data, 'masters')), false);
  assert.equal(asSession(s, A, ['--session-master'], { entrypoint: 'claude-desktop-3p', argv0: 'claude --args-from-env' }).status, 0);
});

// PR 5: "open the master" in a desktop session that cannot be it records the session with its own workers instead.
const openDesk = (s, sid, opt = {}) => asSession(s, sid, ['--master-settings', '--open'], { entrypoint: 'claude-desktop', argv0: 'claude --args-from-env', ...opt, env: { CLAUDE_CODE_ENTRYPOINT: 'claude-desktop', ...opt.env } });
const deskMode = (s, sid, mode) => {
  mkdirSync(join(s.cfg, 'projects', 'desk'), { recursive: true });
  writeFileSync(join(s.cfg, 'projects', 'desk', `${sid}.jsonl`), `${JSON.stringify({ type: 'permission-mode', permissionMode: mode, sessionId: sid })}\n`);
};

test('a desktop session asked to open the master hands work to its own workers when a master runs or it is not in bypass, and says so in one line', () => {
  const s = setup();
  const masterFile = join(s.data, 'master-session.json');
  const own = (r, sid, why) => {
    assert.equal(r.status, 0, r.stderr);
    const [first, second] = r.stdout.split('\n');
    assert.match(first, /^tell the owner in one line: this chat hands work to its own workers from now on, .*it has no master pane, since /);
    assert.match(first, why);
    assert.match(second, /^recorded this session/);
    assert.match(r.stdout, /You still work yourself/, "the session's own rules");
    assert.equal(record(s, sid).session, true);
    assert.equal(roleOf(s.data, sid), 'session');
    assert.equal(existsSync(join(s.data, 'master-settings.json')), false, "the master's settings are not touched");
  };
  deskMode(s, A, 'default');
  own(openDesk(s, A), A, /only in bypass permissions mode and this one runs in default/);
  own(openDesk(s, C), C, /has no transcript under/);
  assert.equal(existsSync(masterFile), false, 'no master is recorded');
  // In bypass, but a master runs: it keeps its record.
  writeFileSync(masterFile, JSON.stringify({ sessionId: DESK }));
  const close = open(s, DESK, 'onscope-master');
  deskMode(s, B, 'bypassPermissions');
  own(openDesk(s, B), B, new RegExp(`the master already runs in another session \\(${DESK}\\) and keeps it \\(to have the pane here: quit that master, then ask for the master again\\)`));
  assert.deepEqual(JSON.parse(readFileSync(masterFile, 'utf8')), { sessionId: DESK });
  // With that master gone, the same session becomes the desktop master as before.
  close();
  const r = openDesk(s, B);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /is now the onscope master of/);
  assert.equal(JSON.parse(readFileSync(masterFile, 'utf8')).desktop, true);
  assert.equal(roleOf(s.data, B), 'master');
});

test('the recorded desktop master out of bypass stays the master; its id elsewhere, a worker, a background or a headless run is never recorded by that road', () => {
  const s = setup();
  const masterFile = join(s.data, 'master-session.json');
  const rec = JSON.stringify({ sessionId: DESK, cwd: s.desk, desktop: true });
  writeFileSync(masterFile, rec);
  deskMode(s, DESK, 'default');
  const stays = openDesk(s, DESK);
  assert.equal(stays.status, 0, stays.stderr);
  assert.match(stays.stdout, /is the onscope master already, and stays it: nothing was written\. It runs in default/);
  assert.equal(readFileSync(masterFile, 'utf8'), rec);
  writeFileSync(masterFile, JSON.stringify({ sessionId: DESK }));
  const other = openDesk(s, DESK);
  assert.equal(other.status, 1);
  assert.match(other.stderr, /recorded under.*switch this session to bypass permissions and ask again, or hand the work on from a new session/);
  workers(s, [{ ...entry('w1', null), session: B }]);
  for (const [sid, opt, said] of [
    [B, {}, /onscope worker w1/],
    [A, { env: { CLAUDE_JOB_DIR: '/j' } }, /background session/],
    [A, { kind: 'bg' }, /a background session/],
    [A, { entrypoint: 'sdk-cli' }, /a headless run/],
    [A, { argv0: 'claude -p' }, /a headless run/],
    // As the Agent SDK runs it from a desktop session's Bash: no -p, and the app's entrypoint in its file.
    [A, { argv0: 'claude --output-format stream-json --verbose --input-format stream-json' }, /a headless run by its command line/],
  ]) {
    const r = openDesk(s, sid, opt);
    assert.equal(r.status, 1, r.stdout);
    assert.match(r.stderr, said);
  }
  assert.equal(existsSync(join(s.data, 'masters')), false);
});

test('a refusal names the step of its cause: a worker asks its master, a session that cannot be read is reopened, and a master record stands', () => {
  const s = setup();
  const masterFile = join(s.data, 'master-session.json');
  const rec = JSON.stringify({ sessionId: DESK, cwd: s.desk, desktop: true });
  writeFileSync(masterFile, rec);
  for (const sid of [A, DESK]) deskMode(s, sid, 'bypassPermissions');
  const asks = /A worker asks its master in its report/;
  const reopen = /quit and reopen this session, then ask again/;
  const stands = /The record of this session as the onscope master stands/;
  for (const [why, sid, opt, yes, no] of [
    ['a claimed worker', A, { env: { ONSCOPE_CLAIM: 't' } }, [asks], [reopen]],
    ['a job folder', A, { env: { CLAUDE_JOB_DIR: '/j' } }, [asks], [reopen]],
    ['kind bg', A, { kind: 'bg' }, [asks], [reopen]],
    ['an Orca chat, whose refusal says workers', A, { entrypoint: 'orca' }, [/open a terminal tab there/], [asks, reopen]],
    ['a prompt that holds --background', A, { argv0: 'claude run it in --background please' }, [/holds the word "--background"/], [asks, reopen]],
    ['no session file', A, { kind: null }, [reopen], [asks, stands]],
    ['the recorded desktop master with no session file', DESK, { kind: null }, [reopen, stands], [asks]],
  ]) {
    const r = openDesk(s, sid, opt);
    assert.equal(r.status, 1, why);
    for (const re of yes) assert.match(r.stderr, re, why);
    for (const re of no) assert.doesNotMatch(r.stderr, re, why);
    assert.equal(readFileSync(masterFile, 'utf8'), rec, why);
  }
  // The recorded desktop master with its Bash in a worker's worktree is the master still, not that worker.
  const tree = join(s.desk, 'tree');
  mkdirSync(tree);
  workers(s, [{ ...entry('w1', DESK), session: B, worktree: tree }]);
  const r = asSession(s, DESK, ['--session-master'], { cwd: tree });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /master already \(the recorded desktop master\)/);
});

test('in bypass with no master running, a worker, a background, a headless or an SDK run with the desktop variable never becomes the desktop master or takes its workers', () => {
  const s = setup();
  const tree = join(s.desk, 'tree');
  mkdirSync(tree);
  mkdirSync(join(s.data, 'sessions'), { recursive: true });
  writeFileSync(join(s.data, 'sessions', C), '');
  const masterFile = join(s.data, 'master-session.json');
  writeFileSync(masterFile, JSON.stringify({ sessionId: DESK }));
  workers(s, [{ ...entry('w1', DESK), session: B }, { ...entry('w2', DESK), session: 'feed0002-0000-4000-8000-0000000w0002', worktree: tree }]);
  for (const sid of [A, B, C]) deskMode(s, sid, 'bypassPermissions');
  const before = [masterFile, join(s.data, 'workers.json')].map((f) => readFileSync(f, 'utf8'));
  for (const [sid, opt, said] of [
    [B, {}, /onscope worker w1/],
    [C, {}, /marked as an onscope worker/],
    [A, { cwd: tree }, /onscope worker w2/],
    [A, { home: tree }, /onscope worker w2/],
    [A, { env: { CLAUDE_JOB_DIR: '/j' } }, /background session/],
    [A, { env: { ONSCOPE_CLAIM: 't' } }, /onscope worker/],
    [A, { kind: 'bg' }, /a background session/],
    [A, { kind: null }, /no Claude Code session file is found/],
    [A, { entrypoint: 'sdk-cli' }, /a headless run/],
    [A, { argv0: 'claude -p' }, /a headless run/],
    [A, { argv0: 'claude --output-format stream-json --verbose --input-format stream-json' }, /a headless run/],
  ]) {
    const r = openDesk(s, sid, opt);
    assert.equal(r.status, 1, `${said}: ${r.stdout}`);
    assert.match(r.stderr, said);
    assert.deepEqual([masterFile, join(s.data, 'workers.json')].map((f) => readFileSync(f, 'utf8')), before, String(said));
    assert.deepEqual(['masters', 'master-settings.json'].map((f) => existsSync(join(s.data, f))), [false, false], String(said));
  }
});

test("a desktop session out of bypass is told of an ended master's workers and what takes them; in bypass it takes them", () => {
  const s = setup();
  writeFileSync(join(s.data, 'master-session.json'), JSON.stringify({ sessionId: DESK }));
  workers(s, [entry('wa', DESK), entry('wb', DESK), entry('wc', B)]);
  deskMode(s, A, 'default');
  const [first] = openDesk(s, A).stdout.split('\n');
  assert.match(first, /Not this chat's: wa, wb, started by the master that ended; .*switched to bypass permissions and asks for the master again, which takes them$/);
  deskMode(s, A, 'bypassPermissions');
  assert.equal(openDesk(s, A).status, 0);
  assert.deepEqual(JSON.parse(readFileSync(join(s.data, 'workers.json'), 'utf8')).workers.map((w) => w.master), [A, A, B]);
  deskMode(s, C, 'default');
  writeFileSync(join(s.data, 'master-session.json'), JSON.stringify({ sessionId: DESK }));
  assert.doesNotMatch(openDesk(s, C).stdout.split('\n')[0], /Not this chat's/, 'none left');
});

// Main's --rule-set (#1364) by the same ownership idea: a project's rule is every session's, so a recorded session,
// which is not the master, reads it and does not write it.
test('a recorded session reads a project\'s merge and deploy rule and is refused on setting one, told what it may do', () => {
  const s = fixture({ master: false });
  withOrigin(s);
  assert.equal(asSession(s, A, ['--session-master']).status, 0);
  const rule = JSON.stringify({ merge: 'squash', by: 'worker', deploys: 'unknown', read: 'not read', files: [], done: 'ask' });
  const set = asSession(s, A, ['--rule-set', s.repo, rule]);
  assert.equal(set.status, 1, said(set));
  assert.match(set.stderr, /set from the onscope master.*not the master: nothing was changed\. Here it reads the rule \(--rule .*\) and the trigger files \(--rule-set .* with no JSON\), and --go on its own worker follows the rule/);
  assert.equal(existsSync(join(s.data, 'project-rules.json')), false, 'nothing was written');
  const files = asSession(s, A, ['--rule-set', s.repo]);
  assert.equal(files.status, 0, said(files));
  assert.match(files.stdout, /^trigger files on .*\n[\s\S]*Nothing was changed/);
  const read = asSession(s, A, ['--rule', s.repo]);
  assert.equal(read.status, 0, said(read));
  assert.match(read.stdout, /no merge and deploy rule is recorded/);
});

// Round 4 on PR #1359: a start that waits in the start queue (lib/start-gate.mjs) keeps the session that queued it.
const QUEUE_ENV = { ONSCOPE_HEAVY_SLOTS: '', ONSCOPE_START_LOAD: '0', ONSCOPE_START_POLL_MS: '100' };
const queueFile = (s) => join(s.data, 'start-queue.json');
const queued = (s) => JSON.parse(readFileSync(queueFile(s), 'utf8'));
const room = (s, on) => writeFileSync(join(s.data, 'heavy-slots.json'), JSON.stringify({ floor: on ? 0 : 100 }));
async function until(what, fn) {
  for (const end = Date.now() + 40_000; Date.now() < end; await new Promise((r) => setTimeout(r, 50))) if (fn()) return;
  assert.fail(`never: ${what}`);
}
// The worker fixture on a machine with no room, its gate on; the runner ends with its queue, emptied at the test's end.
function noRoom(t) {
  const s = fixture();
  Object.assign(s.env, QUEUE_ENV);
  room(s, false);
  t.after(async () => {
    if (!existsSync(queueFile(s))) return;
    const pid = queued(s).runner?.pid;
    withLock(queueFile(s), () => writeFileSync(queueFile(s), JSON.stringify({ version: 1, entries: [] })));
    await until('the runner ended', () => !alive(pid));
  });
  return s;
}
const startOf = (s, name) => ['--repo', s.repo, '--name', name, ...START_ARGS];
const fromQueue = (s, box) => messages(s.data, box).filter((m) => m.from === 'start queue');

test("a recorded session's queued start is its own: only it sees or takes it out, its worker is registered under it and reports to its box; the master's as today", async (t) => {
  const s = noRoom(t);
  for (const sid of [A, B]) assert.equal(asSession(s, sid, ['--session-master']).status, 0);
  open(s, A);
  const qa = asSession(s, A, startOf(s, 'refund'));
  assert.match(qa.stdout, /refund is not started yet: it waits in the start queue.*this session's inbox says so/, said(qa));
  const qm = masterRun(s, startOf(s, 'ledger'));
  assert.match(qm.stdout, /ledger is not started yet.*the master's inbox says so/, qm.stderr);
  assert.deepEqual(queued(s).entries.map((e) => [e.name, e.session, e.session ? e.owner : '']), [['refund', true, A], ['ledger', false, '']]);
  // Each sees its own; no other takes the session's out, by --unqueue, --end or a --now start of that name.
  assert.match(asSession(s, A, ['--starts']).stdout, /^starts waiting for free memory and CPU: 1\n1\. refund /);
  assert.match(masterRun(s, ['--starts']).stdout, /^starts waiting for free memory and CPU: 1\n2\. ledger /);
  assert.equal(asSession(s, B, ['--starts']).stdout, 'no start waits\n');
  const theirs = new RegExp(`refund waits in the start queue as the start of session ${A}, which still runs: only that session takes it out or starts it now\\. Nothing was done`);
  for (const args of [['--unqueue', 'refund'], ['--end', 'refund'], [...startOf(s, 'refund'), '--now']]) {
    assert.match(masterRun(s, args).stderr, theirs, `the master: ${args[0]}`);
    assert.match(asSession(s, B, args).stderr, theirs, `session B: ${args[0]}`);
  }
  assert.match(asSession(s, A, ['--unqueue', 'ledger']).stderr, /ledger waits in the start queue as the onscope master's start: only the master takes it out/);
  // (round 5, 1) A session that is neither the master nor recorded takes no waiting start out, the master's too.
  for (const name of ['refund', 'ledger']) assert.match(asSession(s, C, ['--end', name]).stderr, new RegExp(`${name} waits in the start queue as .*Nothing was done`), name);
  assert.equal(queued(s).entries.length, 2);
  assert.deepEqual(registered(s), []);
  // Room: the runner, no claude process and with the master's variables, starts each as its owner.
  room(s, true);
  await until('both started', () => registered(s).length === 2 && registered(s).every((w) => w.session));
  await until('both results were sent', () => fromQueue(s, sessionBox(A)).length === 1 && fromQueue(s, MASTER_BOX).length === 1);
  const by = Object.fromEntries(registered(s).map((w) => [w.name, w]));
  assert.equal(by.refund.master, A, "the session's worker is registered under the session");
  assert.equal(boxOf(s.data, by.refund), sessionBox(A));
  assert.equal(boxOf(s.data, by.ledger), MASTER_BOX);
  assert.match(fromQueue(s, sessionBox(A))[0].text, /^refund left the start queue \(queued since /);
  assert.match(fromQueue(s, MASTER_BOX)[0].text, /^ledger left the start queue \(queued since /);
  const rep = asSession(s, by.refund.session, ['--report', 'refund', 'report of refund'], { kind: 'bg', env: { CLAUDE_JOB_DIR: '/j' } });
  assert.equal(rep.status, 0, said(rep));
  assert.ok(messages(s.data, sessionBox(A)).some((m) => m.text === 'report of refund'), "its report is in the session's box");
  assert.deepEqual(messages(s.data, MASTER_BOX).filter((m) => /^refund |report of refund/.test(m.text)).map((m) => [m.from, m.text]), [], "nothing of the session's start is in the master's box");
});

// The session ends while its start waits, or its record goes (it hands no work on any more).
for (const [what, lose, why] of [['no longer runs', (s, close) => close(), 'no longer runs'], ['hands no work on any more', (s) => rmSync(sessionRecordFile(s.data, A)), 'hands no work on any more']]) {
  test(`a queued start whose session ${what} is not started: the master is told, with its command`, async (t) => {
    const s = noRoom(t);
    assert.equal(asSession(s, A, ['--session-master']).status, 0);
    const close = open(s, A);
    assert.match(asSession(s, A, startOf(s, 'refund')).stdout, /waits in the start queue/);
    assert.equal(masterRun(s, ['--starts']).stdout, 'no start waits\n');
    lose(s, close);
    // The master sees the entry now, as it sees such a session's workers.
    assert.match(masterRun(s, ['--starts']).stdout, /1\. refund /);
    // (round 5, 1 and 2) No other session takes it out, and each is told who does.
    for (const sid of [B, C]) {
      const r = asSession(s, sid, ['--end', 'refund']);
      assert.equal(r.status, 1, said(r));
      assert.match(r.stderr, new RegExp(`refund waits in the start queue as the start of session ${A}, which is gone .*, so it is not started: a session that takes that one over .*\\(--takeover ${A}\\), or the onscope master takes it out \\(--unqueue refund\\)\\. Nothing was done`));
    }
    assert.equal(queued(s).entries.length, 1);
    room(s, true);
    await until('the master was told', () => fromQueue(s, MASTER_BOX).length === 1);
    const [m] = fromQueue(s, MASTER_BOX);
    assert.equal(m.kind, 'blocked');
    if (why === 'no longer runs') {
      // It stays, held, for a takeover (tests/session-takeover.test.mjs); the runner ends, and it is told once.
      assert.match(m.text, new RegExp(`^refund stays in the start queue and is not started: session ${A}, which queued it, no longer runs.*--takeover ${A}.*Its command: \\[.*"--name","refund"`));
      await until('the runner ended', () => queued(s).runner === null);
      assert.equal(queued(s).entries[0].held, true);
      assert.deepEqual(registered(s), []);
      assert.match(masterRun(s, ['--starts']).stdout, /1\. refund .*no longer runs/);
      assert.equal(queued(s).runner, null, 'a held start alone wakes no runner');
      // The session is resumed under its own id: its start goes on, as its own.
      open(s, A);
      assert.match(asSession(s, A, ['--starts']).stdout, /1\. refund /);
      await until('refund started', () => registered(s)[0]?.session);
      assert.equal(registered(s)[0].master, A);
      await until('the queue is empty', () => queued(s).entries.length === 0);
      return;
    }
    assert.match(m.text, new RegExp(`^refund left the start queue but did not start .*session ${A}, which queued it, ${why}.*it was not started\\nIts command, to run again once that is settled: \\[.*"--name","refund"`));
    assert.deepEqual(registered(s), []);
    assert.deepEqual(messages(s.data, sessionBox(A)), []);
    assert.equal(queued(s).entries.length, 0);
  });
}

test("a queued start of a session that is the one master by then starts as the master's", async (t) => {
  const s = noRoom(t);
  assert.equal(asSession(s, A, ['--session-master']).status, 0);
  open(s, A);
  assert.match(asSession(s, A, startOf(s, 'refund')).stdout, /waits in the start queue/);
  writeFileSync(join(s.data, 'master-session.json'), JSON.stringify({ sessionId: A, at: new Date().toISOString() }));
  room(s, true);
  await until('refund started', () => registered(s)[0]?.session);
  await until('the master was told', () => fromQueue(s, MASTER_BOX).length === 1);
  assert.equal(boxOf(s.data, registered(s)[0]), MASTER_BOX);
  assert.match(fromQueue(s, MASTER_BOX)[0].text, /^refund left the start queue \(queued since /);
});

test('no variable makes a start a session\'s: only the queue file\'s entry, started now by the runner that is its parent', async (t) => {
  const s = noRoom(t);
  assert.equal(asSession(s, A, ['--session-master']).status, 0);
  open(s, A);
  assert.match(asSession(s, A, startOf(s, 'refund')).stdout, /waits in the start queue/);
  // The runner is stopped, and its entry marked as being started: by the runner the file names, which is not this
  // start's parent, then by this test's own process, which is.
  const { pid } = queued(s).runner;
  process.kill(pid, 'SIGKILL');
  await until('the runner is gone', () => !alive(pid));
  const mark = (runner) => withLock(queueFile(s), () => {
    const q = queued(s);
    q.entries[0].state = 'starting';
    q.runner = runner;
    writeFileSync(queueFile(s), JSON.stringify(q));
  });
  const { ONSCOPE_MASTER: _, ONSCOPE_CWD: __, ...env } = s.env;
  const asQueued = () => spawnSync(process.execPath, [WORKER, ...startOf(s, 'refund')], { env: { ...env, CLAUDE_CODE_SESSION_ID: A, ONSCOPE_QUEUED_START: 'bypass' }, cwd: s.cwd, encoding: 'utf8', timeout: 60000 });
  mark({ pid, start: '', at: Date.now() });
  const no = asQueued();
  assert.equal(no.status, 1, said(no));
  assert.match(no.stderr, /this is not an onscope master session/);
  assert.deepEqual(registered(s), []);
  mark({ pid: process.pid, start: '', at: Date.now() });
  const yes = asQueued();
  assert.equal(yes.status, 0, said(yes));
  assert.equal(registered(s)[0].master, A);
});

// Round 5 on PR #1359.
test("the master takes a gone session's waiting start out, and is told whose it was with its command", async (t) => {
  for (const args of [['--unqueue', 'refund'], ['--end', 'refund']]) {
    const s = noRoom(t);
    assert.equal(asSession(s, A, ['--session-master']).status, 0);
    assert.equal(asSession(s, B, ['--session-master']).status, 0);
    const close = open(s, A);
    assert.match(asSession(s, A, startOf(s, 'refund')).stdout, /waits in the start queue/);
    close();
    const r = masterRun(s, args);
    assert.equal(r.code, 0, r.stderr);
    assert.match(r.stdout, new RegExp(`It was the start of session ${A}, which is gone\\. Its command, to run again as the master's: \\[.*"--name","refund"`), args[0]);
    assert.equal(queued(s).entries.length, 0);
  }
});

test('a queued start is its session only while the queue file says all of it: the entry being started, the runner by its start time, and a record that still holds', async (t) => {
  const s = noRoom(t);
  assert.equal(asSession(s, A, ['--session-master']).status, 0);
  open(s, A);
  assert.match(asSession(s, A, startOf(s, 'refund')).stdout, /waits in the start queue/);
  const { pid } = queued(s).runner;
  process.kill(pid, 'SIGKILL');
  await until('the runner is gone', () => !alive(pid));
  const mark = (state, start) => withLock(queueFile(s), () => {
    const q = queued(s);
    if (state) q.entries[0].state = state;
    else delete q.entries[0].state;
    q.runner = { pid: process.pid, start, at: Date.now() };
    writeFileSync(queueFile(s), JSON.stringify(q));
  });
  const { ONSCOPE_MASTER: _, ONSCOPE_CWD: __, ...env } = s.env;
  const asQueued = () => spawnSync(process.execPath, [WORKER, ...startOf(s, 'refund')], { env: { ...env, CLAUDE_CODE_SESSION_ID: A, ONSCOPE_QUEUED_START: 'bypass' }, cwd: s.cwd, encoding: 'utf8', timeout: 60000 });
  const mine = readStarts([process.pid]).get(process.pid);
  assert.ok(mine, 'ps reads this process start time');
  const refused = (what) => {
    const r = asQueued();
    assert.equal(r.status, 1, `${what}: ${said(r)}`);
    assert.match(r.stderr, /this is not an onscope master session/, what);
    assert.deepEqual(registered(s), [], what);
  };
  mark(null, mine);
  refused('an entry the runner is not starting');
  mark('starting', 'Mon Jan  1 00:00:00 2001');
  refused('a parent with the pid of a runner started at another time');
  mark('starting', mine);
  const rec = readFileSync(sessionRecordFile(s.data, A), 'utf8');
  rmSync(sessionRecordFile(s.data, A));
  refused('an owner whose record is gone');
  writeFileSync(sessionRecordFile(s.data, A), rec);
  const yes = asQueued();
  assert.equal(yes.status, 0, said(yes));
  assert.equal(registered(s)[0].master, A);
});

test("what came of a queued start goes to the box its owner reads once the start is over: the master's when the session became the master meanwhile", async (t) => {
  const s = noRoom(t);
  assert.equal(asSession(s, A, ['--session-master']).status, 0);
  open(s, A);
  assert.match(asSession(s, A, startOf(s, 'refund')).stdout, /waits in the start queue/);
  // The start itself is a script that makes its owner the one master while it runs.
  const script = join(s.data, 'becomes-master.mjs');
  writeFileSync(script, `import { writeFileSync } from 'node:fs';\nwriteFileSync(${JSON.stringify(join(s.data, 'master-session.json'))}, JSON.stringify({ sessionId: ${JSON.stringify(A)} }));\nconsole.log('started');\n`);
  withLock(queueFile(s), () => {
    const q = queued(s);
    q.entries[0].script = script;
    writeFileSync(queueFile(s), JSON.stringify(q));
  });
  room(s, true);
  await until('the result was sent', () => fromQueue(s, MASTER_BOX).length + fromQueue(s, sessionBox(A)).length === 1);
  assert.match(fromQueue(s, MASTER_BOX)[0]?.text ?? '', /^refund left the start queue .*: started$/);
});

// (3) --inbox master is not here: it reads the registry itself to check each report's sender, on main too.
test('the ownership check reads the registry only for a command that names a worker, and nothing with no session recorded', () => {
  const s = fixture();
  const broken = () => writeFileSync(s.registry, '{ "workers": [');
  const runs = (what) => {
    for (const args of [['--starts'], ['--ready']]) {
      const r = masterRun(s, args);
      assert.equal(r.code, 0, `${args[0]}, ${what}: ${r.stderr}`);
    }
  };
  broken();
  assert.ok(!existsSync(join(s.data, 'masters')));
  runs('no session recorded');
  // No session recorded: a command that names a worker is not held up by the check either (its own read says so).
  assert.doesNotMatch(masterRun(s, ['--reported', 'refund']).stderr, /not this session's worker/);
  writeFileSync(s.registry, JSON.stringify({ workers: [] }));
  assert.equal(asSession(s, A, ['--session-master']).status, 0);
  broken();
  runs('a session recorded');
});

// #1400: the QA line, the expected time and the reload wording.
const withQaRole = (s) => {
  const dir = join(s.cfg, 'qa-plugin');
  mkdirSync(join(s.cfg, 'plugins'), { recursive: true });
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'onscope-role.json'), JSON.stringify({ role: 'qa', brief: { v: 1, skills: ['qa'] } }));
  writeFileSync(join(s.cfg, 'plugins', 'installed_plugins.json'), JSON.stringify({ plugins: { 'qa@onscope': [{ scope: 'user', installPath: dir, version: '0.1.0' }] } }));
};
const begin = (s, name, extra = []) => {
  const r = start(s, name, ['--thread', name, ...extra]);
  assert.equal(r.code, 0, r.stderr);
  return r.stdout;
};
const entryOf = (s, name) => registered(s).find((w) => w.name === name);
const prOf = (s, name, extra = []) => {
  const r = masterRun(s, ['--pr', name, ...extra]);
  assert.equal(r.code, 0, r.stderr);
  return r.stdout.split('\n').find((l) => l.startsWith('QA: '));
};

test('#1400: a start on files a user can exercise asks for a QA worker or a reason, and --pr shows which there is', () => {
  const s = fixture();
  withQaRole(s);
  assert.match(begin(s, 'refund'), / QA: a user can exercise what refund owns: start a --role qa worker beside it with --qa-for refund, or give one line why none: --pr refund --no-qa "<reason>"\./);
  assert.match(prOf(s, 'refund'), /^QA: MISSING/);
  const qa = begin(s, 'refund-qa', ['--role', 'qa', '--qa-for', 'refund', '--owns', 'tests/qa/**']);
  assert.match(qa, / QA: tied to refund as its QA worker\./);
  assert.doesNotMatch(qa, /a user can exercise/);
  assert.equal(prOf(s, 'refund'), 'QA: worker refund-qa (registered)');
  // The link stays after the QA worker ends.
  workers(s, registered(s).filter((w) => w.name !== 'refund-qa'));
  assert.equal(prOf(s, 'refund'), 'QA: worker refund-qa (ended)');
});

test('#1400: --no-qa keeps the reason at a start or at --pr, and docs, tests and release work get no line', () => {
  const s = fixture();
  assert.doesNotMatch(begin(s, 'refund', ['--no-qa', 'a log message only']), /a user can exercise/);
  assert.equal(entryOf(s, 'refund').noQa, 'a log message only');
  assert.equal(prOf(s, 'refund'), 'QA: none, reason: a log message only');
  assert.match(begin(s, 'search', ['--owns', 'api/search/**']), /a user can exercise what search owns/);
  assert.equal(prOf(s, 'search', ['--no-qa', 'behind a flag']), 'QA: none, reason: behind a flag');
  assert.equal(entryOf(s, 'search').noQa, 'behind a flag');
  for (const [name, extra] of [['guide', ['--owns', 'docs/**,README.md']], ['cases', ['--owns', 'tests/**,src/pay.test.mjs']], ['ship-it', ['--type', 'release', '--owns', 'api/ship/**']]]) {
    assert.doesNotMatch(begin(s, name, extra), /a user can exercise/, name);
  }
  assert.match(begin(s, 'skill-text', ['--owns', 'skills/pay/SKILL.md']), /a user can exercise what skill-text owns/, 'a plugin is exercised through its text');
});

test('#1400: the start gives one expected time from at least 3 merged jobs of the same repo, else none', () => {
  const s = fixture();
  const job = (n, minutes, repoPath = s.repo, as = 'done') => ({ id: `j${n}`, repoPath, text: `job ${n}`, priority: 'normal', at: '2026-12-01T00:00:00.000Z', by: null, worker: 'w', linked: '2026-12-01T00:00:00.000Z', closed: { at: new Date(Date.parse('2026-12-01T00:00:00.000Z') + minutes * 60_000).toISOString(), as, how: 'merged as dbe2c0c16915' } });
  const jobs = (rows) => writeFileSync(join(s.data, 'jobs.json'), JSON.stringify({ version: 1, jobs: rows }));
  // Two done here, one of another repo and one dropped: not three.
  jobs([job(1, 20), job(2, 40), job(3, 5, '/elsewhere'), job(4, 5, s.repo, 'dropped')]);
  assert.doesNotMatch(begin(s, 'refund'), /Expected time/);
  // Trials closed by hand, with no merge, are not counted; each way a merge closes a job is.
  const trial = (n) => ({ ...job(n, 2), closed: { ...job(n, 2).closed, how: 'trial reported the count; read-only, no PR' } });
  const how = (n, minutes, said) => ({ ...job(n, minutes), closed: { ...job(n, minutes).closed, how: said } });
  jobs([job(1, 20), job(2, 40), trial(3), trial(4), trial(5)]);
  assert.doesNotMatch(begin(s, 'twice', ['--owns', 'api/twice/**']), /Expected time/);
  jobs([how(1, 20, 'PR #12 is merged'), how(2, 40, 'refund ended after its done report, its PR merged'), { ...how(3, 60, 'the owner has it'), merged: [13] }, trial(4), trial(5), trial(6), trial(7)]);
  assert.match(begin(s, 'thrice', ['--owns', 'api/thrice/**']), / about 40 min, from 20 min to 1 h, 3 merged jobs/);
  jobs([job(1, 20), job(2, 40), job(3, 200)]);
  assert.match(begin(s, 'search', ['--owns', 'api/search/**']), / Expected time to the finished job: about 40 min, from 20 min to 3 h 20 min, 3 merged jobs of this repo\./);
});

test('#1400: the session rules and the master skill load onscope:master again with no args', () => {
  for (const f of ['rules/session.md', 'skills/master/SKILL.md']) assert.match(readFileSync(join(ROOT, f), 'utf8'), /load [^.]{0,60}again[^.]{0,40}with no args/, f);
});

test('#1400: --fresh keeps the --no-qa reason and the QA workers that ended', () => {
  const s = fixture();
  const res = start(s, 'refund', ['--thread', 'refund', '--no-qa', '--', '- covered by hand']);
  assert.equal(res.code, 0, res.stderr);
  const [w] = registered(s);
  assert.equal(w.noQa, 'covered by hand');
  workers(s, [{ ...w, qa: ['refund-qa'] }]);
  mkdirSync(join(s.data, 'domains', 'shop-demo', 'threads'), { recursive: true });
  writeFileSync(threadFile(s, 'refund'), `---\nid: thread:refund\ndomain: shop-demo\nstatus: in-progress\nowner: ${w.session}\nwaiting_on_owner: null\n---\n# refund\n**Destination:** refunds\n**Check:** ⏳\n\n## Next\n- tests\n\n## Notes\n- 2026-12-05 10:00 ${w.session}: handoff: tests are next\n`);
  const again = masterRun(s, ['--fresh', 'refund']);
  assert.equal(again.code, 0, again.stderr);
  assert.deepEqual([registered(s)[0].noQa, registered(s)[0].qa], ['covered by hand', ['refund-qa']]);
});

test('#1400: docs and tests are judged by the path inside the repo, at the depth each name holds', () => {
  const own = (globs) => needsQa({ name: 'w', branch: 'feat/w', owns: globs, repoPath: '/h/qa/docs/demo', worktree: '/h/qa/docs/demo/.claude/worktrees/w' });
  const table = {
    asks: ['plugins/qa/**', 'src/license.ts', 'src/readme.ts', 'src/docs.ts', 'src/specs/**', 'api/specs/**', 'api/spec/**', 'api/fixtures/**', 'src/docs/**', 'app/docs/**', 'apps/web/src/docs/**', 'apps/docs/**', 'pages/docs/**', 'web/docs/**', 'site/docs/**', 'web/app/(main)/docs/page.tsx', '/h/qa/docs/demo/src/pay.ts', '/h/qa/docs/demo/.claude/worktrees/w/src/pay.ts', 'skills/pay/SKILL.md'],
    quiet: ['docs/**', 'packages/api/docs/**', 'website/docs/**', 'tests/**', './tests/pay/**', 'packages/api/tests/**', 'src/test/java/**', 'apps/web/e2e/**', '**/tests/**', 'src/__tests__/**', 'qa/**', 'specs/**', 'fixtures/**', 'README.md', 'LICENSE', 'pkg/README.md', 'src/pay.test.ts', 'pay_test.go', 'lib/test_pay.py', '/h/qa/docs/demo/docs/**', '.github/**'],
  };
  for (const [want, globs] of Object.entries(table)) for (const g of globs) assert.equal(own(g), want === 'asks', g);
});

test('#1400: an empty --no-qa reason is refused before anything starts, leading dashes are cut, a secret is refused', () => {
  const s = fixture();
  for (const extra of [['--no-qa'], ['--no-qa', ''], ['--no-qa', '--', '- -'], ['--no-qa', '<private>x</private>']]) {
    const r = start(s, 'refund', ['--thread', 'refund', ...extra]);
    assert.equal(r.code, 1, `${extra.join(' ')}: ${r.stdout}`);
    assert.match(r.stderr, /--no-qa takes a one-line reason/);
  }
  const token = `ghp_${'a1B2'.repeat(9)}`;
  const held = start(s, 'refund', ['--thread', 'refund', '--no-qa', `token ${token}`]);
  assert.equal(held.code, 1);
  assert.match(held.stderr, /--no-qa holds .*give the reason without it/);
  assert.doesNotMatch(said(held), new RegExp(token));
  assert.deepEqual(registered(s), [], 'nothing was started');
  begin(s, 'refund', ['--no-qa', '--', '- - covered <private>by Bob</private>by hand']);
  assert.equal(entryOf(s, 'refund').noQa, 'covered by hand');
  for (const extra of [['--no-qa', ''], ['--no-qa', token]]) assert.equal(masterRun(s, ['--pr', 'refund', ...extra]).code, 1, extra.join(' '));
  assert.equal(entryOf(s, 'refund').noQa, 'covered by hand', '--pr changed nothing');
});

test('#1400: a QA worker gets no line, one of another repo does not count, one started first does', () => {
  const s = fixture();
  withQaRole(s);
  assert.doesNotMatch(begin(s, 'walk', ['--role', 'qa', '--owns', 'api/walk/**']), /a user can exercise/);
  workers(s, [...registered(s), { name: 'other-qa', repoPath: '/elsewhere', role: 'qa', qaFor: 'refund' }]);
  assert.match(begin(s, 'refund'), /a user can exercise what refund owns/);
  assert.match(prOf(s, 'refund'), /^QA: MISSING/);
  const first = begin(s, 'search-qa', ['--role', 'qa', '--qa-for', 'search', '--owns', 'tests/search/**']);
  assert.match(first, / QA: no worker search is registered in this repo yet/);
  assert.doesNotMatch(begin(s, 'search', ['--owns', 'api/search/**']), /a user can exercise/);
  assert.equal(prOf(s, 'search'), 'QA: worker search-qa (registered)');
  const plainStart = begin(s, 'pay', ['--owns', 'api/pay/**', '--qa-for', 'refund']);
  assert.match(plainStart, /--qa-for goes with --role qa: ignored\./);
  assert.equal(entryOf(s, 'pay').qaFor, undefined);
  assert.match(prOf(s, 'refund'), /^QA: MISSING/);
});

test('#1400: a start that fails takes its QA link back off the implementer', () => {
  const s = fixture();
  withQaRole(s);
  begin(s, 'refund');
  writeFileSync(join(s.bin, 'mode'), 'untrusted');
  assert.equal(start(s, 'refund-qa', ['--thread', 'refund-qa', '--role', 'qa', '--qa-for', 'refund', '--owns', 'tests/qa/**']).code, 1);
  assert.deepEqual(entryOf(s, 'refund').qa, []);
});

test('#1400: a QA worker that waits in the start queue reads as waiting to start, not missing', () => {
  const s = fixture();
  withQaRole(s);
  begin(s, 'refund');
  const entry = (name, argv) => ({ id: name, name, repoPath: s.repo, priority: 'normal', argv, cwd: s.cwd, script: WORKER, at: new Date().toISOString(), why: 'memory', state: 'waiting' });
  writeFileSync(join(s.data, 'start-queue.json'), JSON.stringify({ entries: [entry('refund-qa', ['--name', 'refund-qa', '--role=qa', '--qa-for', 'refund']), entry('search-qa', ['--role', 'qa', '--qa-for=search'])], runner: { pid: process.pid, start: null, at: Date.now() }, recent: [], mail: [] }));
  assert.equal(prOf(s, 'refund'), 'QA: worker refund-qa (waiting to start)');
  const out = begin(s, 'search', ['--owns', 'api/search/**', '--now']);
  assert.match(out, / QA: worker search-qa is waiting to start\./);
  assert.doesNotMatch(out, /a user can exercise/);
});

test('#1400: a job list that cannot be read keeps the QA line, and says which read failed', () => {
  const s = fixture();
  writeFileSync(join(s.data, 'jobs.json'), '{');
  const out = begin(s, 'refund');
  assert.match(out, /a user can exercise what refund owns/);
  assert.match(out, /The expected time could not be read \(/);
});

test('#1400: the row of a held worker keeps its QA record, and its start again takes it back', () => {
  const s = fixture();
  begin(s, 'refund', ['--no-qa', 'by hand']);
  workers(s, registered(s).map((w) => ({ ...w, qa: ['refund-qa'] })));
  const [w] = registered(s);
  const git = (dir, ...a) => {
    const r = gitIn(dir, ...a);
    assert.equal(r.status, 0, `${a.join(' ')}: ${r.stderr}`);
    return r.stdout.trim();
  };
  git(s.repo, 'remote', 'add', 'origin', 'git@github.com:acme/demo-api.git');
  git(w.worktree, 'commit', '-qm', 'refund', '--allow-empty');
  const sha = git(w.worktree, 'rev-parse', 'HEAD');
  const pr = { number: 12, title: 'feat: refunds', draft: false, state: 'open', merged: false, mergeable: true, created_at: new Date().toISOString(), head: { ref: w.branch, sha, repo: { full_name: 'acme/demo-api' } }, base: { ref: 'main', repo: { full_name: 'acme/demo-api' } } };
  writeFileSync(join(s.bin, 'gh-pulls.json'), JSON.stringify([[pr]]));
  writeFileSync(join(s.bin, 'gh-one.json'), JSON.stringify(pr));
  writeFileSync(join(s.bin, 'gh'), `#!/bin/sh\ncase "$*" in *"/pulls?state=open"*) cat "${join(s.bin, 'gh-pulls.json')}";; *"/pulls/12") cat "${join(s.bin, 'gh-one.json')}";; *) echo "unexpected: $*" >&2; exit 1;; esac\n`);
  chmodSync(join(s.bin, 'gh'), 0o755);
  const parked = masterRun(s, ['--teammate', 'refund']);
  assert.equal(parked.code, 0, said(parked));
  const [row] = JSON.parse(readFileSync(join(s.data, 'teammate.json'), 'utf8')).rows;
  assert.deepEqual([row.start.noQa, row.start.qa], ['by hand', ['refund-qa']]);
  begin(s, 'refund', ['--no-qa', 'by hand']);
  assert.deepEqual(entryOf(s, 'refund').qa, ['refund-qa']);
});

// A worker started with `extra` and left with a handoff in its thread, so --fresh takes it.
const handedOff = (s, name, extra = []) => {
  begin(s, name, extra);
  const { session } = entryOf(s, name);
  mkdirSync(join(s.data, 'domains', 'shop-demo', 'threads'), { recursive: true });
  writeFileSync(threadFile(s, name), `---\nid: thread:${name}\ndomain: shop-demo\nstatus: in-progress\nowner: ${session}\nwaiting_on_owner: null\n---\n# ${name}\n**Destination:** refunds\n**Check:** ⏳\n\n## Next\n- tests\n\n## Notes\n- 2026-12-05 10:00 ${session}: handoff: tests are next\n`);
};

test('#1400: --fresh of an implementer whose QA worker ended asks for none, and a failed one names it', () => {
  const s = fixture();
  withQaRole(s);
  handedOff(s, 'refund');
  workers(s, registered(s).map((w) => ({ ...w, qa: ['refund-qa'] })));
  // A held row that cannot be read costs its own names only, never the ones --fresh hands over.
  writeFileSync(join(s.data, 'teammate.json'), '{');
  const again = masterRun(s, ['--fresh', 'refund']);
  assert.equal(again.code, 0, again.stderr);
  assert.match(again.stdout, /started refund/);
  assert.match(again.stdout, /The QA record kept for refund could not be read/);
  assert.doesNotMatch(again.stdout, /a user can exercise/);
  assert.deepEqual(entryOf(s, 'refund').qa, ['refund-qa']);
  rmSync(join(s.data, 'teammate.json'));
  writeFileSync(join(s.bin, 'mode'), 'untrusted');
  const failed = masterRun(s, ['--fresh', 'refund']);
  assert.equal(failed.code, 1, failed.stdout);
  assert.match(failed.stderr, /Its QA workers were refund-qa; start it with: /);
  assert.equal(entryOf(s, 'refund'), undefined);
  rmSync(join(s.bin, 'mode'));
  assert.match(begin(s, 'refund'), /a user can exercise/, 'nothing is stored for a later worker of that name');
});

test('#1400: the names --fresh hands over are read once, taken out of the environment and checked for shape', () => {
  const env = { KEEP: '1', ...freshQaEnv({ qa: ['refund-qa', 'Bad Name', '../x'] }) };
  assert.equal(Object.keys(env).length, 2);
  assert.deepEqual(takeFreshQa(env), ['refund-qa']);
  assert.deepEqual(env, { KEEP: '1' });
  assert.deepEqual([takeFreshQa(env), freshQaEnv({ qa: [] }), freshQaEnv({})], [[], {}, {}]);
});

test('#1400: a QA worker whose start again fails keeps the link it had before', () => {
  const s = fixture();
  withQaRole(s);
  begin(s, 'refund');
  handedOff(s, 'refund-qa', ['--role', 'qa', '--qa-for', 'refund', '--owns', 'tests/qa/**']);
  writeFileSync(join(s.bin, 'mode'), 'untrusted');
  const failed = masterRun(s, ['--fresh', 'refund-qa']);
  assert.equal(failed.code, 1, failed.stdout);
  assert.equal(entryOf(s, 'refund-qa'), undefined);
  assert.deepEqual(entryOf(s, 'refund').qa, ['refund-qa']);
});

test('#1400: --fresh of a QA worker keeps the implementer it was started for', () => {
  const s = fixture();
  withQaRole(s);
  begin(s, 'refund');
  handedOff(s, 'refund-qa', ['--role', 'qa', '--qa-for', 'refund', '--owns', 'tests/qa/**']);
  const again = masterRun(s, ['--fresh', 'refund-qa']);
  assert.equal(again.code, 0, again.stderr);
  assert.equal(entryOf(s, 'refund-qa').qaFor, 'refund');
});

test('#1400: --adopt keeps --no-qa and --qa-for, and a failed adopt takes its link off', () => {
  const s = fixture();
  withQaRole(s);
  ownSession(s);
  assert.equal(adopt(s, 'mbp-own', 'refund', ['--no-qa', 'by hand']).code, 0);
  assert.equal(entryOf(s, 'refund').noQa, 'by hand');
  const other = (id, name) => s.session(process.pid, { sessionId: `abab1212-0000-4000-8000-${id}`, cwd: s.repo, kind: 'interactive', name, status: 'idle' });
  const asQa = ['--role', 'qa', '--qa-for', 'refund', '--owns', 'tests/qa/**'];
  other('second', 'mbp-qa');
  const qa = adopt(s, 'mbp-qa', 'refund-qa', asQa);
  assert.equal(qa.code, 0, said(qa));
  assert.match(qa.stdout, /QA: tied to refund as its QA worker\./);
  assert.equal(entryOf(s, 'refund-qa').qaFor, 'refund');
  assert.deepEqual(entryOf(s, 'refund').qa, ['refund-qa']);
  other('third', 'mbp-qa2');
  mkdirSync(join(s.data, 'briefs', 'refund-qa2.md'), { recursive: true });
  const cut = adopt(s, 'mbp-qa2', 'refund-qa2', asQa);
  assert.equal(cut.code, 1, said(cut));
  assert.match(cut.stderr, /could not write the brief/);
  assert.deepEqual(entryOf(s, 'refund').qa, ['refund-qa']);
});

test('#1400: a QA worker registered already is not read from the queue as waiting', () => {
  const s = fixture();
  withQaRole(s);
  begin(s, 'refund');
  begin(s, 'refund-qa', ['--role', 'qa', '--qa-for', 'refund', '--owns', 'tests/qa/**']);
  writeFileSync(join(s.data, 'start-queue.json'), JSON.stringify({ entries: [{ id: 'q', name: 'refund-qa', repoPath: s.repo, priority: 'normal', argv: ['--role', 'qa', '--qa-for', 'refund'], cwd: s.cwd, script: WORKER, at: new Date().toISOString(), why: 'memory', state: 'starting' }], runner: { pid: process.pid, start: null, at: Date.now() }, recent: [], mail: [] }));
  assert.equal(prOf(s, 'refund'), 'QA: worker refund-qa (registered)');
});
