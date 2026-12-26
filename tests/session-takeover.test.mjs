import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { boxOf, inboxFile, MASTER_BOX, messages, moveBox, ownerNow, roleOf, send, take, takeovers, unread } from '../scripts/lib/inbox.mjs';
import { withLock } from '../scripts/lib/lock.mjs';
import { sessionBox, sessionRecordFile } from '../scripts/lib/master.mjs';
import { startWords } from '../scripts/lib/proc.mjs';
import { alive, readStarts } from '../scripts/lib/sessions.mjs';
import { questionId } from '../skills/master/scripts/lib/approve.mjs';
import { ROOT, tempDir } from './helpers.mjs';

// docs/design/any-session.md, PR 4: what a session that no longer runs had becomes another's, by the owner's typed order
// or, for a session whose id /clear changed, by itself.
const WORKER = realpathSync(join(ROOT, 'skills', 'master', 'scripts', 'worker.mjs'));
const HOOK = realpathSync(join(ROOT, 'skills', 'master', 'scripts', 'master-start.mjs'));
const [A, B, C, M] = ['7a1b2c3d-0000-4000-8000-0000000a0001', '8b1b2c3d-0000-4000-8000-0000000b0002', '9c1b2c3d-0000-4000-8000-0000000c0003', '6d1b2c3d-0000-4000-8000-0000000d0004'];
const said = (r) => `${r.stdout}${r.stderr}`;
const ago = (ms) => new Date(Date.now() - ms).toISOString();
let orders = 0;
const typed = () => ago(60_000 + orders++); // the time of an order of the owner's, another one each time

function setup() {
  const home = realpathSync(tempDir());
  const [bin, cfg] = [join(home, 'bin'), join(home, 'cfg')];
  const data = join(cfg, 'onscope');
  const desk = join(home, 'work', 'desk');
  for (const d of [bin, data, desk, join(cfg, 'sessions'), join(cfg, 'projects', 'desk'), join(home, 'tmp')]) mkdirSync(d, { recursive: true });
  writeFileSync(join(bin, 'claude'), '#!/bin/sh\nexit 0\n');
  chmodSync(join(bin, 'claude'), 0o755);
  return { home, cfg, data, desk, env: { HOME: home, CLAUDE_CONFIG_DIR: cfg, PATH: `${bin}:${process.env.PATH}`, TMPDIR: join(home, 'tmp'), ONSCOPE_MASTER: '', ONSCOPE_CWD: '' } };
}
// One claude process that goes through `steps` in turn, each under its session id, as Claude Code does it: its session
// file names the id (`file`: the id it still names, at a /resume in place), and the step's command runs under it. Each
// step gives { args } for worker.mjs or { source } for the SessionStart hook. Returns each step's { status, stdout, stderr }.
let runs = 0;
function claude(s, steps, { kind = 'interactive', entrypoint = 'cli', env = {} } = {}) {
  const dir = join(s.home, `run${runs++}`);
  mkdirSync(dir);
  const text = steps.map((x, i) => {
    writeFileSync(join(dir, `in${i}`), x.source ? JSON.stringify({ session_id: x.sid, cwd: s.desk, source: x.source, hook_event_name: 'SessionStart' }) : '');
    writeFileSync(join(dir, `args${i}.json`), JSON.stringify(x.args ?? []));
    // `patch`: what it does to A's record `r` first, given this claude's `pid` and its real `start` time.
    if (x.patch) writeFileSync(join(dir, `patch${i}.mjs`), `import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { startWords } from ${JSON.stringify(join(ROOT, 'scripts', 'lib', 'proc.mjs'))};
import { readStarts } from ${JSON.stringify(join(ROOT, 'scripts', 'lib', 'sessions.mjs'))};
const [file, pid] = [${JSON.stringify(sessionRecordFile(s.data, A))}, Number(process.argv[2])];
const [was, start] = [readFileSync(file, 'utf8'), startWords(readStarts([pid]).get(pid))];
assert.ok(start);
const r = JSON.parse(was);
${x.patch};
writeFileSync(file, JSON.stringify(r));
assert.notEqual(readFileSync(file, 'utf8'), was);
`);
    const patch = x.patch ? `"${process.execPath}" "${dir}/patch${i}.mjs" $$ || exit 9\n` : '';
    return `${patch}printf '{"pid":%s,"sessionId":"${x.file ?? x.sid}","kind":"${kind}","entrypoint":"${entrypoint}","cwd":"${s.desk}","name":"plain"}' "$$" > "${s.cfg}/sessions/$$.json"
CLAUDE_CODE_SESSION_ID=${x.sid} "${process.execPath}" "${dir}/go.mjs" ${i} < "${dir}/in${i}" > "${dir}/out${i}" 2> "${dir}/err${i}"; echo $? > "${dir}/code${i}"`;
  });
  writeFileSync(join(dir, 'go.mjs'), `import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
const i = process.argv[2];
const args = JSON.parse(readFileSync(new URL('args' + i + '.json', import.meta.url), 'utf8'));
const r = spawnSync(process.execPath, [args.length ? ${JSON.stringify(WORKER)} : ${JSON.stringify(HOOK)}, ...args], { stdio: 'inherit' });
process.exit(r.status ?? 1);
`);
  writeFileSync(join(dir, 'run.sh'), `${text.join('\n')}\nrm -f "${s.cfg}/sessions/$$.json"\n`);
  const r = spawnSync('/bin/sh', [join(dir, 'run.sh')], { argv0: 'claude', env: { ...s.env, ...env }, cwd: s.desk, encoding: 'utf8', timeout: 120_000 });
  assert.equal(r.status, 0, said(r));
  const read = (n) => readFileSync(join(dir, n), 'utf8');
  return steps.map((_, i) => ({ status: Number(read(`code${i}`)), stdout: read(`out${i}`), stderr: read(`err${i}`) }));
}
const as = (s, sid, args, opts) => claude(s, [{ sid, args }], opts)[0];
// Session `sid` stays open between commands: a session file under this test's pid. Returns what closes it.
function open(s, sid) {
  const file = join(s.cfg, 'sessions', `open-${sid}.json`);
  writeFileSync(file, JSON.stringify({ pid: process.pid, sessionId: sid, kind: 'interactive', entrypoint: 'cli', cwd: s.desk, name: 'plain', startedAt: Date.now() }));
  return () => rmSync(file);
}
// The chat of session `sid`: Claude's `reply`, then the owner's typed `text` (`row` changes that entry).
const chat = (s, sid, text, reply = 'ok', row = {}) => writeFileSync(join(s.cfg, 'projects', 'desk', `${sid}.jsonl`), [
  { type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: reply }] }, timestamp: ago(2000) },
  { type: 'user', message: { role: 'user', content: text }, origin: { kind: 'human' }, promptSource: 'typed', timestamp: ago(1000), ...row },
].map((r) => `${JSON.stringify(r)}\n`).join(''));
const entry = (name, master) => ({ name, kind: 'bg', session: null, master, repo: 'r', repoPath: '/r', worktree: `/r/.claude/worktrees/${name}`, branch: `feat/${name}`, thread: `thread:${name}` });
const json = (s, f) => JSON.parse(readFileSync(join(s.data, f), 'utf8'));
const put = (s, f, v) => writeFileSync(join(s.data, f), JSON.stringify(v));
const start = (name, owner) => ({ name, priority: 'normal', argv: ['--repo', 'r', '--name', name], cwd: '/old', script: '/none/worker.mjs', mode: 'bypass', owner, ownerRecorded: false, session: true, id: `q-${name}`, at: ago(5000), why: 'no room', held: true });
const SHIP_Q = '[อนุมัติ] ship wa? [yes | no]';
// Session `sid` has one of everything a row can carry an owner's id on, and C has the same, which must stay as it is.
function fill(s, sid) {
  // No room on the machine, so no waiting start is run for real.
  put(s, 'heavy-slots.json', { floor: 100 });
  const rows = (a, c) => [[a, sid], [c, C]];
  put(s, 'workers.json', { workers: rows('wa', 'wc').map(([n, m]) => entry(n, m)) });
  put(s, 'start-queue.json', { version: 1, runner: null, recent: [], entries: rows('sa', 'sc').map(([n, m]) => start(n, m)), mail: [] });
  put(s, 'ready.json', { version: 1, written: ago(9000), tasks: rows('ra', 'rc').map(([n, m]) => ({ id: `s-${n}`, at: ago(9000), heldAt: ago(9000), repoPath: '/r', github: 'acme/r', names: [n], branches: [`feat/${n}`], prs: [1], ready: { worker: n, at: ago(9000), repo: 'r', github: 'acme/r', pr: 1, branch: `feat/${n}`, base: 'main', head: 'a'.repeat(40), line: 'x', master: m } })) });
  put(s, 'teammate.json', { version: 1, rows: rows('ta', 'tc').map(([n, m]) => ({ worker: n, github: 'acme/r', pr: 2, repoPath: '/r', at: ago(9000), master: m })) });
  writeFileSync(join(s.data, 'asks.jsonl'), rows('', '').map(([, m]) => `${JSON.stringify({ at: ago(8000), worker: MASTER_BOX, id: questionId(`${SHIP_Q}${m}`), what: `${SHIP_Q}${m}`, ship: true, master: m })}\n`).join(''));
  for (const [n, m] of rows('wa', 'wc')) {
    send(s.data, sessionBox(m), { from: n, text: `read report of ${n}` });
    take(s.data, sessionBox(m));
    for (const i of [1, 2]) send(s.data, sessionBox(m), { from: n, text: `report ${i} of ${n}`, kind: i === 1 ? 'plan' : undefined });
  }
}
// Who owns each row now, and what is unread where: the whole state a takeover changes.
const lastAsk = (s, sid) => readFileSync(join(s.data, 'asks.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l)).findLast((r) => r.id === questionId(`${SHIP_Q}${sid}`))?.master;
const state = (s, from) => ({
  workers: Object.fromEntries(json(s, 'workers.json').workers.map((w) => [w.name, w.master])),
  starts: Object.fromEntries(json(s, 'start-queue.json').entries.map((e) => [e.name, [e.owner, e.session === true]])),
  held: Object.fromEntries(json(s, 'ready.json').tasks.map((x) => [x.ready.worker, x.ready.master])),
  teammate: Object.fromEntries(json(s, 'teammate.json').rows.map((r) => [r.worker, r.master])),
  asks: [lastAsk(s, from), lastAsk(s, C)],
  boxes: Object.fromEntries([A, B, C].map((x) => [x, unread(s.data, sessionBox(x)).map((m) => m.text)]).concat([[MASTER_BOX, unread(s.data, MASTER_BOX).map((m) => m.text)]])),
  records: [A, B, C].filter((x) => existsSync(sessionRecordFile(s.data, x))),
});
const movedTo = (to, master = false) => ({
  workers: { wa: to, wc: C }, starts: { sa: [to, !master], sc: [C, true] }, held: { ra: master ? undefined : to, rc: C }, teammate: { ta: master ? undefined : to, tc: C }, asks: [to, C],
  boxes: { [A]: [], [B]: master ? [] : ['report 1 of wa', 'report 2 of wa'], [C]: ['report 1 of wc', 'report 2 of wc'], [MASTER_BOX]: master ? ['report 1 of wa', 'report 2 of wa'] : [] },
  records: [B, C],
});
// A, B and C recorded; A gone with its work, C open.
function gone() {
  const s = setup();
  for (const sid of [A, B, C]) assert.equal(as(s, sid, ['--session-master']).status, 0);
  fill(s, A);
  open(s, C);
  return s;
}

test("a session that ended is taken over whole on the owner's typed order: every row, waiting start and unread report", () => {
  const s = gone();
  const before = unread(s.data, sessionBox(A));
  const list = as(s, B, ['--takeover']);
  assert.equal(list.status, 0, said(list));
  assert.match(list.stdout, new RegExp(`^${A} \\| ${s.desk} \\| since .* \\| workers wa, waiting starts sa, 2 unread reports, 1 held PR, 1 PR at a teammate, 1 open ask\\n`));
  assert.doesNotMatch(list.stdout, new RegExp(C), 'a running session is not listed');
  chat(s, B, 'take over 7a1b2c3d');
  const r = as(s, B, ['--takeover', A]);
  assert.equal(r.status, 0, said(r));
  assert.deepEqual(state(s, A), movedTo(B));
  assert.deepEqual(unread(s.data, sessionBox(B)), before, 'each report as it was: its id, time, sender and kind');
  assert.match(as(s, B, ['--inbox', 'master']).stdout, /report 1 of wa[^]*report 2 of wa/);
  assert.match(as(s, B, ['--pending']).stdout, /ship wa\?/);
  const watch = spawnSync(process.execPath, [join(ROOT, 'scripts', 'broker.mjs'), '--watch', '--once', '--for', '1'], { env: { ...s.env, CLAUDE_CODE_SESSION_ID: A }, encoding: 'utf8' });
  assert.equal(watch.status, 2);
  assert.match(watch.stderr, new RegExp(`workers are session ${B}'s now.*--watch --once --fresh again`));
  // The worker's next report goes to B's box, and nobody takes A over again.
  assert.equal(boxOf(s.data, json(s, 'workers.json').workers[0]), sessionBox(B));
  chat(s, C, 'take over 7a1b2c3d');
  const again = as(s, C, ['--takeover', A]);
  assert.equal(again.status, 1);
  assert.match(again.stderr, new RegExp(`were taken over by session ${B}`));
  assert.deepEqual(state(s, A).workers, movedTo(B).workers);
});

test('the one master takes a session over the same way: the rows are its own, and a start of it runs in its folder', async () => {
  const s = gone();
  put(s, 'master-session.json', { sessionId: M, at: ago(9000) });
  // Its folder is the one its settings name, wherever its Bash is now.
  put(s, 'master-settings.json', { env: { ONSCOPE_CWD: '/work/master' } });
  const env = { ONSCOPE_MASTER: s.data };
  chat(s, M, 'merge 1 2');
  assert.match(as(s, M, ['--takeover', A], { env }).stderr, /no plain order to take it over/);
  chat(s, M, 'take over 7a1b2c3d');
  const r = as(s, M, ['--takeover', A], { env });
  assert.equal(r.status, 0, said(r));
  assert.deepEqual(state(s, A), movedTo(M, true));
  const e = json(s, 'start-queue.json').entries.find((x) => x.name === 'sa');
  assert.deepEqual([e.cwd, e.ownerRecorded, e.argv[1], e.held], ['/work/master', true, '/old/r', undefined]);
});

test("a running session is never taken over, and neither is one without the owner's own order", () => {
  const s = gone();
  const before = state(s, A);
  const close = open(s, A);
  chat(s, B, 'take over 7a1b2c3d');
  const runs = as(s, B, ['--takeover', A]);
  assert.equal(runs.status, 1);
  assert.match(runs.stderr, /still runs, and a running session's workers are never taken over/);
  close();
  for (const [what, text, reply, row] of [
    ['a peer', 'take over 7a1b2c3d', 'ok', { origin: { kind: 'peer' }, isMeta: true }],
    ['an old order', 'take over 7a1b2c3d', 'ok', { timestamp: ago(2 * 3600e3) }],
    ['a no', "don't take over 7a1b2c3d"], ['a question', 'take over 7a1b2c3d?'], ['a delay', 'take over 7a1b2c3d later'], ['another session', 'take over 9c1b2c3d'],
    ['another matter', 'fix the login page'], ['a yes to nothing shown', 'yes'],
  ]) {
    chat(s, B, text, reply, row);
    const r = as(s, B, ['--takeover', A]);
    assert.equal(r.status, 1, `${what}: ${said(r)}`);
    assert.match(r.stderr, /taken over only on the owner's own order[^]*Nothing was changed/, what);
  }
  rmSync(join(s.cfg, 'projects', 'desk', `${B}.jsonl`));
  assert.match(as(s, B, ['--takeover', A]).stderr, /no transcript of this session/);
  assert.deepEqual(state(s, A), before);
});

test('a worker, a background session, a headless run and a session with no record take nothing over', () => {
  const s = gone();
  const before = state(s, A);
  chat(s, B, 'take over 7a1b2c3d');
  for (const [what, opts, why] of [
    ['a background session', { env: { CLAUDE_JOB_DIR: '/j' } }, /a background session/], ['a worker', { env: { ONSCOPE_CLAIM: 't' } }, /an onscope worker/],
    ['kind bg', { kind: 'bg' }, /a background session/], ['a headless run', { entrypoint: 'sdk-cli' }, /a headless run/],
  ]) {
    const r = as(s, B, ['--takeover', A], opts);
    assert.equal(r.status, 1, what);
    assert.match(r.stderr, why, what);
  }
  chat(s, M, 'take over 7a1b2c3d');
  assert.match(as(s, M, ['--takeover', A]).stderr, /--session-master first/);
  assert.deepEqual(state(s, A), before);
});

test("what counts as the owner's order", async () => {
  const { orderRefusal } = await library(setup());
  const had = (w) => ({ workers: w, starts: [] });
  const [x, y] = [{ id: A, cwd: '/w/desk', had: had(['refund']) }, { id: C, cwd: '/w/shop', had: had(['ledger']) }];
  const ok = (text, reply = '', all = [x, y]) => orderRefusal(text, reply, x, all, [A, B, C]) === '';
  for (const t of ['take over 7a1b2c3d', `Take over session ${A} now.`, "take over refund's session please", 'take over desk', 'รับช่วง 7a1b2c3d เลยครับ', 'รับช่วงต่อจาก 7a1b2c3d', 'รับงานต่อของ refund',
    'ช่วยรับช่วง 7a1b2c3d ต่อให้หน่อย', 'ใช่ รับช่วง 7a1b2c3d', 'รับช่วงเซสชัน 7a1b2c3d', 'รับช่วงเซสชั่น 7a1b2c3d ครับ', 'take 7a1b2c3d over', 'yes, take over the session in desk']) assert.ok(ok(t), t);
  for (const t of ['take over', 'take over it', 'take over ledger', 'take over refund and ledger', 'take over 7a1b', 'yes', 'take over refund once CI is green', 'ไม่ต้องรับช่วง 7a1b2c3d', 'รับช่วง 7a1b2c3d ไหม',
    'take over 7a1b2c3d in', 'take over 7a1b2c3d in please', 'take over 7a1b2c3d and', 'take over 7a1b2c3d in the', 'รับช่วง 7a1b2c3d และ', "don't take 7a1b2c3d over", 'take nothing over', 'take 7a1b2c3d over in an hour', 'take ledger over', 'ไม่ใช่ รับช่วง 7a1b2c3d', 'รับช่วง 7a1b2c3d ให้ ledger', 'รับช่วง 7a1b2c3d ให้ไหม']) assert.ok(!ok(t), t);
  for (const t of ['take over', 'รับงาน', 'รับงานต่อเลย', 'take over it']) assert.ok(!ok(t, '', [x]), `${t}: the only one there is, but no message showed it`);
  assert.ok(!ok('yes', `Sessions ${A} and ${B} ended`, [x]), 'the other one shown is taken over by now');
  for (const t of ['yes', 'take over it', 'take over', 'รับงานต่อเลย', 'โอเค', 'yes take it over', 'yes, take it over please', 'ใช่ รับช่วงต่อให้หน่อย']) assert.ok(ok(t, `Session ${A} (refund) ended: take it over?`), t);
  assert.ok(!ok('yes', `Sessions ${A} and ${C} ended`), 'a yes to two');
  assert.ok(!ok('yes take it over', `Sessions ${A} and ${C} ended`), 'it, after two');
  assert.ok(!ok('yes take it over'), 'it, after none');
  assert.ok(!ok('yes', '', [x]), 'a yes after a message that showed none');
});

// The review of PR #1383, 1: with one session left, a bare "take over" counted for whichever that was.
test('one typed order takes one session over, whichever is tried first', () => {
  for (const [first, second] of [[A, B], [B, A]]) {
    const s = setup();
    for (const sid of [A, B, C]) assert.equal(as(s, sid, ['--session-master']).status, 0);
    fill(s, A);
    put(s, 'workers.json', { workers: [entry('wa', A), entry('wb', B)] });
    const owners = () => json(s, 'workers.json').workers.map((w) => w.master);
    chat(s, C, 'take over', `Session ${A} ended with worker wa. Take it over?`);
    const got = [first, second].map((sid) => as(s, C, ['--takeover', sid]));
    assert.deepEqual(got.map((r) => r.status), first === A ? [0, 1] : [1, 0], got.map(said).join('\n'));
    assert.deepEqual(owners(), [C, B]);
    // The message is spent, also for the same session once it hands work on and ends again.
    assert.equal(as(s, A, ['--session-master']).status, 0);
    put(s, 'workers.json', { workers: [entry('wa', A), entry('wb', B)] });
    const again = as(s, C, ['--takeover', A]);
    assert.equal(again.status, 1, said(again));
    assert.match(again.stderr, /that message was used for a takeover already/);
    assert.deepEqual(owners(), [A, B]);
  }
});

// The library against this fixture's data folder: it reads CLAUDE_CONFIG_DIR at each call.
async function library(s) {
  process.env.CLAUDE_CONFIG_DIR = s.cfg;
  return import('../skills/master/scripts/lib/takeover.mjs');
}

test('cut off before any step, the takeover loses nothing and leaves one owner: before the commit the old one, after it the new', async () => {
  const steps = ['commit', 'workers', 'starts', 'held', 'teammate', 'asks', 'box', 'record', 'late'];
  const { settle, takeOver } = await library(setup());
  const none = () => false;
  for (const cut of steps) {
    const s = setup();
    for (const sid of [A, B, C]) {
      mkdirSync(join(s.data, 'masters'), { recursive: true });
      put(s, `masters/${sid}.json`, { sessionId: sid, at: ago(9000), cwd: s.desk, session: true });
    }
    fill(s, A);
    await library(s);
    const before = state(s, A);
    const seen = [];
    assert.throws(() => takeOver(s.data, A, B, { runs: none, by: 'order', order: typed(), at: (x) => { seen.push(x); if (x === cut) throw new Error('cut'); } }), /^Error: cut$/);
    assert.deepEqual(seen, steps.slice(0, steps.indexOf(cut) + 1), 'the steps this test cuts are the steps there are');
    if (cut === 'commit') {
      settle(s.data);
      assert.deepEqual(state(s, A), before, 'nothing was changed');
      continue;
    }
    // One owner at once, by the one identity rule, also while the files still name the old id.
    assert.equal(roleOf(s.data, A), '', cut);
    assert.equal(ownerNow(s.data, A), B);
    assert.equal(boxOf(s.data, { master: A }), sessionBox(B));
    assert.throws(() => takeOver(s.data, A, C, { runs: none, by: 'order', order: typed() }), new RegExp(`taken over by session ${B}`));
    settle(s.data);
    assert.deepEqual(state(s, A), movedTo(B), cut);
    assert.equal(messages(s.data, sessionBox(B)).length, 2, `no report twice: ${cut}`);
    settle(s.data);
    assert.deepEqual(state(s, A), movedTo(B));
  }
});

test('rows written late under the old id, and a chain of takeovers, reach the last owner', async () => {
  const s = gone();
  const { settle, takeOver } = await library(s);
  takeOver(s.data, A, B, { runs: () => false, by: 'order', order: typed() });
  // A start and a report that had read the old owner before the takeover.
  put(s, 'workers.json', { workers: [...json(s, 'workers.json').workers, entry('late', A)] });
  send(s.data, sessionBox(A), { from: 'late', text: 'late report' });
  assert.equal(boxOf(s.data, { master: A }), sessionBox(B));
  takeOver(s.data, B, C, { runs: () => false, by: 'order', order: typed() });
  settle(s.data);
  assert.deepEqual(json(s, 'workers.json').workers.map((w) => w.master), [C, C, C]);
  assert.ok(unread(s.data, sessionBox(C)).some((m) => m.text === 'late report'));
  assert.deepEqual(unread(s.data, sessionBox(A)), []);
  assert.deepEqual(unread(s.data, sessionBox(B)), []);
  // A is resumed and hands work on again: it starts with nothing, and what it starts now stays its own.
  const [, r] = claude(s, [{ sid: A, args: ['--session-master'] }, { sid: A, args: ['--pending'] }]);
  assert.equal(r.status, 0, said(r));
  put(s, 'workers.json', { workers: [...json(s, 'workers.json').workers, entry('again', A)] });
  settle(s.data);
  assert.equal(json(s, 'workers.json').workers.at(-1).master, A);
  assert.equal(roleOf(s.data, A), 'session');
});

test('two sessions taking one over at the same time: one has all of it, the other is told who', async () => {
  const s = gone();
  rmSync(join(s.cfg, 'sessions', `open-${C}.json`));
  const lib = join(ROOT, 'skills', 'master', 'scripts', 'lib', 'takeover.mjs');
  const one = (to) => new Promise((res) => {
    const p = spawn(process.execPath, ['--input-type=module', '-e', `const { takeOver } = await import(${JSON.stringify(lib)}); try { takeOver(${JSON.stringify(s.data)}, ${JSON.stringify(A)}, ${JSON.stringify(to)}, { runs: () => false, by: 'order', order: ${JSON.stringify(typed())} }); console.log('took'); } catch (err) { console.log(err.message); }`], { env: { ...process.env, ...s.env } });
    let out = '';
    p.stdout.on('data', (d) => (out += d));
    p.stderr.on('data', (d) => (out += d));
    p.on('close', () => res(out.trim()));
  });
  const got = await Promise.all([one(B), one(C)]);
  const won = got.indexOf('took');
  assert.ok(won >= 0, got.join('\n'));
  assert.match(got[1 - won], new RegExp(`taken over by session ${[B, C][won]}`));
  const own = [B, C][won];
  assert.equal(json(s, 'workers.json').workers[0].master, own);
  assert.deepEqual(unread(s.data, sessionBox(own)).filter((m) => m.from === 'wa').length, 2);
  assert.deepEqual(unread(s.data, sessionBox([B, C][1 - won])).filter((m) => m.from === 'wa').length, 0);
  assert.deepEqual(takeovers(s.data).map((m) => [m.from, m.to]), [[A, own]]);
});

const context = (r) => (r.stdout ? JSON.parse(r.stdout).hookSpecificOutput.additionalContext : '');
// Session A records itself, then has its work, in the same process as what follows.
function clearing(steps, opts) {
  const s = setup();
  assert.equal(as(s, C, ['--session-master']).status, 0);
  open(s, C);
  fill(s, A);
  const [first, ...rest] = claude(s, [{ sid: A, args: ['--session-master'] }, ...steps], opts);
  assert.equal(first.status, 0, said(first));
  return { s, rest };
}

test("/clear gives the same process a new id: its own work is the new id's by itself, with no order", () => {
  const { s, rest: [hook, pending] } = clearing([{ sid: B, source: 'clear' }, { sid: B, args: ['--pending'] }]);
  assert.deepEqual(state(s, A), movedTo(B), said(hook));
  assert.match(context(hook), /had another id until now[^]*workers wa, waiting starts sa, 2 unread reports[^]*--watch --once --fresh/);
  assert.match(context(hook), /not the one onscope master/, 'the page, since its context is new');
  assert.match(pending.stdout, /ship wa\?/);
  assert.equal(json(s, `masters/${B}.json`).cwd, s.desk);
});

test('a /clear whose hook did not run is made good by the next command, and a /resume in place goes back the same way', () => {
  const { s, rest } = clearing([{ sid: B, args: ['--pending'] }]);
  assert.match(rest[0].stderr, new RegExp(`this session was ${A} before its id changed`));
  assert.deepEqual(state(s, A), movedTo(B));
  // /clear to B, then /resume back to A: at that hook the session file still names B.
  const back = clearing([{ sid: B, source: 'clear' }, { sid: A, file: B, source: 'resume' }, { sid: A, args: ['--inbox', 'master'] }]);
  assert.equal(json(back.s, 'workers.json').workers[0].master, A);
  assert.match(back.rest[2].stdout, /report 1 of wa/);
  assert.equal(roleOf(back.s.data, B), '');
  assert.equal(ownerNow(back.s.data, A), A);
});

// The review of PR #1383, 3: every record of this process moved, so another chat opened in the same window lost its own.
test('/resume of another recorded session in the same window moves nothing: each keeps its own', () => {
  const s = setup();
  for (const sid of [B, C]) assert.equal(as(s, sid, ['--session-master']).status, 0);
  fill(s, A);
  const [rec, ...rest] = claude(s, [{ sid: A, args: ['--session-master'] }, { sid: C, file: A, source: 'resume' }, { sid: C, args: ['--pending'] }, { sid: A, file: C, source: 'resume' }, { sid: A, args: ['--pending'] }]);
  assert.equal(rec.status, 0, said(rec));
  assert.deepEqual(json(s, 'workers.json').workers.map((w) => [w.name, w.master]), [['wa', A], ['wc', C]]);
  assert.deepEqual([A, C].map((x) => unread(s.data, sessionBox(x)).length), [2, 2]);
  assert.deepEqual(takeovers(s.data), []);
  for (const r of rest) assert.doesNotMatch(said(r), /before its id changed|another id until now/);
});

test('a start held while its session had gone to another in the same window waits again at the first command after it is back', () => {
  const s = setup();
  fill(s, A);
  const [, back] = claude(s, [{ sid: A, args: ['--session-master'] }, { sid: A, args: ['--jobs'] }]);
  assert.equal(back.status, 0, said(back));
  assert.deepEqual(json(s, 'start-queue.json').entries.map((e) => [e.name, e.held]), [['sa', undefined], ['sc', true]]);
});

test('a /clear cut off between the new record and the takeover is finished by the next command, and is no second session', async () => {
  const s = setup();
  fill(s, A);
  const { takeOwn } = await library(s);
  const { proc, self } = own(B);
  mkdirSync(join(s.data, 'masters'));
  put(s, `masters/${A}.json`, { sessionId: A, at: ago(9000), cwd: s.desk, session: true, pid: proc.pid, procStart: startWords(proc.start) });
  const give = { proc, self, live: [self], argv: ['claude'], env: {} };
  assert.throws(() => takeOwn(s.data, { ...give, at: (x) => { if (x === 'commit') throw new Error('cut'); } }), /^Error: cut$/);
  assert.equal(roleOf(s.data, B), 'session', 'the record is written first');
  assert.equal(json(s, 'workers.json').workers[0].master, A);
  assert.deepEqual(takeOwn(s.data, give).map((t) => t.from), [A]);
  assert.equal(json(s, 'workers.json').workers[0].master, B);
});

test('takeOwn gives nothing to the master or a worker, nor the work of a past id that runs elsewhere', async () => {
  const { takeOwn } = await library(setup());
  for (const [what, prepare, elsewhere] of [
    ['the master', (s) => put(s, 'master-session.json', { sessionId: B, at: ago(9000) })],
    ['a worker', (s) => put(s, 'workers.json', { workers: [entry('wa', A), { ...entry('me', M), session: B }] })],
    ['runs elsewhere', () => {}, true],
  ]) {
    const s = setup();
    fill(s, A);
    const { proc, self } = own(B);
    mkdirSync(join(s.data, 'masters'));
    put(s, `masters/${A}.json`, { sessionId: A, at: ago(9000), cwd: s.desk, session: true, pid: proc.pid, procStart: startWords(proc.start) });
    prepare(s);
    await library(s);
    assert.deepEqual(takeOwn(s.data, { proc, self, live: [self, ...(elsewhere ? [{ ...self, pid: 1, sessionId: A }] : [])], argv: ['claude'], env: {} }), [], what);
    assert.equal(json(s, 'workers.json').workers[0].master, A, what);
  }
});

test('nothing but the same process proves it: another process, a reused pid, a headless or background run, or a record with no pid', () => {
  const other = setup();
  for (const sid of [A, C]) assert.equal(as(other, sid, ['--session-master']).status, 0);
  fill(other, A);
  const before = json(other, 'workers.json');
  // Another claude in the same folder, with the old id in its environment.
  claude(other, [{ sid: B, source: 'clear' }, { sid: B, args: ['--pending'] }], { env: { CLAUDE_CODE_SESSION_ID: A } });
  assert.deepEqual(json(other, 'workers.json'), before);
  assert.equal(existsSync(sessionRecordFile(other.data, B)), false);

  for (const [what, patch, owner] of [
    ['the same pid and start time', 'Object.assign(r, { pid, procStart: start })', B],
    ['a reused pid', "Object.assign(r, { pid, procStart: 'Fri Dec 25 01:00:00 2020' })", A],
    ['no pid', 'r.procStart = start; delete r.pid', A], ['no start time', 'r.pid = pid; delete r.procStart', A],
  ]) {
    const s = setup();
    assert.equal(as(s, A, ['--session-master']).status, 0);
    fill(s, A);
    claude(s, [{ sid: B, patch, source: 'clear' }]);
    assert.equal(json(s, 'workers.json').workers[0].master, owner, what);
  }
});

// The review of this PR: the hook took the id on its stdin for the session's own, so a subagent's Bash call could give it
// an ended session's id, and the next command took that session's work with no order.
test("the SessionStart hook run by hand with another session's id takes nothing and writes nothing", () => {
  const s = gone();
  const before = [state(s, A), json(s, `masters/${A}.json`), json(s, `masters/${B}.json`).at];
  for (const source of ['resume', 'clear', 'startup']) claude(s, [{ sid: A, file: B, source }, { sid: B, args: ['--starts'] }]);
  assert.deepEqual([state(s, A), json(s, `masters/${A}.json`), json(s, `masters/${B}.json`).at], before);
  // Nor does a session's own work go to an id it does not have.
  const own = clearing([{ sid: B, file: A, source: 'clear' }, { sid: A, args: ['--starts'] }]);
  assert.equal(json(own.s, 'workers.json').workers[0].master, A);
  assert.deepEqual(takeovers(own.s.data), []);
});

test('--resume under the same id needs no takeover: all is its own, its record names the new process, and a later /clear is proved', () => {
  const s = setup();
  for (const sid of [A, C]) assert.equal(as(s, sid, ['--session-master']).status, 0);
  fill(s, A);
  const old = json(s, `masters/${A}.json`);
  const before = state(s, A);
  const [resume, inbox] = claude(s, [{ sid: A, source: 'resume' }, { sid: A, args: ['--takeover'] }]);
  assert.match(context(resume), /not the one onscope master/);
  assert.doesNotMatch(context(resume), /another id until now/);
  assert.equal(inbox.status, 0, said(inbox));
  assert.deepEqual(state(s, A), before);
  const now = json(s, `masters/${A}.json`);
  assert.notDeepEqual([now.pid, now.procStart], [old.pid, undefined]);
  assert.deepEqual([now.at, now.cwd], [old.at, old.cwd]);
  assert.notEqual(now.pid, old.pid);
  const start = json(s, 'start-queue.json').entries;
  assert.deepEqual(start.map((e) => [e.name, e.held]), [['sa', undefined], ['sc', true]], 'its held start waits for room again');
  claude(s, [{ sid: A, source: 'resume' }, { sid: B, source: 'clear' }]);
  assert.equal(json(s, 'workers.json').workers[0].master, B);
});

test('moveBox writes a report to the new box before it is read in the old one, and once', () => {
  const s = setup();
  const m = send(s.data, sessionBox(A), { from: 'wa', text: 'a report' });
  assert.equal(moveBox(s.data, sessionBox(A), sessionBox(B)), 1);
  assert.equal(moveBox(s.data, sessionBox(A), sessionBox(B)), 0);
  assert.deepEqual(unread(s.data, sessionBox(B)).map((x) => x.id), [m.id]);
  // Cut off between the two writes: in both boxes, and a second move adds none.
  const cut = readFileSync(inboxFile(s.data, sessionBox(A)), 'utf8').split('\n').filter((l) => !l.includes('"read"')).join('\n');
  writeFileSync(inboxFile(s.data, sessionBox(A)), cut);
  moveBox(s.data, sessionBox(A), sessionBox(B));
  assert.equal(messages(s.data, sessionBox(B)).length, 1);
});

// This test's own process as a claude that holds id `sid`.
const own = (sid) => ({ proc: { pid: process.pid, start: readStarts([process.pid]).get(process.pid) }, self: { pid: process.pid, sessionId: sid, kind: 'interactive', entrypoint: 'cli' } });
async function until(what, fn) {
  for (const end = Date.now() + 20_000; Date.now() < end; await new Promise((r) => setTimeout(r, 50))) if (fn()) return;
  assert.fail(`never: ${what}`);
}
// The start queue's runner on this fixture, with room for a start; it ends with its queue.
async function runner(t, s, entries) {
  Object.assign(s.env, { ONSCOPE_START_POLL_MS: '100', ONSCOPE_START_LOAD: '0' });
  put(s, 'heavy-slots.json', { floor: 0 });
  put(s, 'start-queue.json', { version: 1, runner: null, recent: [], entries, mail: [] });
  const file = join(s.data, 'start-queue.json');
  t.after(async () => {
    if (!existsSync(file)) return; // the folder is gone, and with it the runner's reason to run
    const pid = json(s, 'start-queue.json').runner?.pid;
    withLock(file, () => put(s, 'start-queue.json', { version: 1, entries: [] }));
    await until('the runner ended', () => !alive(pid));
  });
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', `(await import(${JSON.stringify(join(ROOT, 'skills', 'master', 'scripts', 'lib', 'start-gate.mjs'))})).resumeQueue()`], { env: { ...process.env, ...s.env }, encoding: 'utf8' });
  assert.equal(r.status, 0, said(r));
  return () => json(s, 'start-queue.json');
}
const free = (e) => { const { held, ...rest } = e; return rest; };

// The review of PR #1383, 2: the entry stayed first, so each look took it again, and each stamped a start that was none.
test("a start whose session's claude has another id now stands in no other start's way, and is held after a while", async (t) => {
  const s = setup();
  mkdirSync(join(s.data, 'masters'));
  const { proc } = own(A);
  put(s, `masters/${A}.json`, { sessionId: A, at: ago(9000), cwd: s.desk, session: true, pid: proc.pid, procStart: startWords(proc.start) });
  const { session, ...other } = free(start('sx', null));
  const queue = await runner(t, s, [free(start('sa', A)), other]);
  await until('the other start had its turn', () => !queue().entries.some((e) => e.name === 'sx'));
  await new Promise((r) => setTimeout(r, 500));
  const q = queue();
  assert.deepEqual(q.entries.map((e) => [e.name, e.held, e.state]), [['sa', undefined, undefined]]);
  assert.equal(q.recent.length, 1, 'one start was made');
  assert.match(q.entries[0].why, /another id/);
  // Its session's claude never came to take it: held, and the master is told once.
  withLock(join(s.data, 'start-queue.json'), () => { const now = queue(); now.entries[0].lostAt = ago(3600e3); put(s, 'start-queue.json', now); });
  await until('it is held', () => queue().entries[0].held === true);
  await until('the runner ended', () => queue().runner === null);
  assert.equal(messages(s.data, MASTER_BOX).filter((m) => /^sa stays in the start queue/.test(m.text)).length, 1);
});

// The review of PR #1383, 4: from the takeover's one write until its queue step, the entry's owner read as no session.
test('a runner that looks inside a cut-off takeover gives the start to the new owner, and drops none', async (t) => {
  for (const to of [B, M]) {
    const s = setup();
    mkdirSync(join(s.data, 'masters'));
    for (const sid of [A, B]) put(s, `masters/${sid}.json`, { sessionId: sid, at: ago(9000), cwd: s.desk, session: true });
    put(s, 'master-session.json', { sessionId: M, at: ago(9000) });
    fill(s, A);
    const { takeOver } = await library(s);
    assert.throws(() => takeOver(s.data, A, to, { runs: () => false, by: 'order', order: typed(), ...(to === M && { home: '/work/master' }), at: (x) => { if (x === 'starts') throw new Error('cut'); } }), /^Error: cut$/);
    // No room yet, so the start waits; then what it is run as is read from what the look left.
    const queue = await runner(t, s, [free(start('sa', A))]);
    if (to === B) await until('held for its new owner, which does not run', () => queue().entries[0]?.held === true);
    else await until('it ran as the master\'s', () => messages(s.data, MASTER_BOX).some((m) => /^sa left the start queue but did not start/.test(m.text)));
    if (to === B) assert.deepEqual(queue().entries.map((e) => [e.name, e.owner, e.session]), [['sa', B, true]]);
    else assert.match(messages(s.data, MASTER_BOX).find((m) => /^sa left/.test(m.text)).text, /"\/old\/r"/, 'its repo made whole from the old folder');
    assert.ok(!messages(s.data, MASTER_BOX).some((m) => /hands no work on any more/.test(m.text)));
  }
});

test('any worker.mjs command finishes a takeover that was cut off', async () => {
  const s = gone();
  const { takeOver } = await library(s);
  assert.throws(() => takeOver(s.data, A, B, { runs: () => false, by: 'order', order: typed(), at: (x) => { if (x === 'workers') throw new Error('cut'); } }), /^Error: cut$/);
  assert.equal(json(s, 'workers.json').workers[0].master, A);
  // The master's command: a session's own may finish it on another path, as it writes the session's record.
  put(s, 'master-session.json', { sessionId: M, at: ago(9000) });
  assert.equal(as(s, M, ['--jobs'], { env: { ONSCOPE_MASTER: s.data } }).status, 0);
  assert.deepEqual(state(s, A), movedTo(B));
});

test('a session that was taken over and is the master now takes its taker over with no circle', async () => {
  const s = gone();
  const { takeOver } = await library(s);
  takeOver(s.data, A, B, { runs: () => false, by: 'order', order: typed() });
  put(s, 'master-session.json', { sessionId: A, at: ago(10) });
  takeOver(s.data, B, A, { runs: () => false, by: 'order', order: typed() });
  assert.deepEqual([ownerNow(s.data, A), ownerNow(s.data, B)], [A, A]);
  assert.deepEqual(takeovers(s.data).map((m) => [m.from, m.to]), [[B, A]]);
});

// The review of PR #1383, 7.
test('a finished takeover leaves the file after a day, and its old id is still nobody to take over', async () => {
  const s = gone();
  const { settle, takeOver } = await library(s);
  takeOver(s.data, A, B, { runs: () => false, by: 'order', order: typed() });
  const age = (ms) => put(s, 'takeovers.json', { ...json(s, 'takeovers.json'), moves: takeovers(s.data).map((m) => ({ ...m, at: ago(ms) })) });
  age(23 * 3600e3);
  settle(s.data);
  assert.equal(takeovers(s.data).length, 1, 'a late report may still come');
  // Past the day, but a row still names the old id: moved first, the takeover kept for it.
  age(25 * 3600e3);
  put(s, 'workers.json', { workers: [...json(s, 'workers.json').workers, entry('late', A)] });
  settle(s.data);
  assert.equal(json(s, 'workers.json').workers.at(-1).master, B);
  settle(s.data);
  assert.deepEqual(takeovers(s.data), []);
  assert.equal(roleOf(s.data, A), '');
  assert.throws(() => takeOver(s.data, A, C, { runs: () => false, by: 'order', order: typed() }), /no session .* is recorded/);
  assert.deepEqual(state(s, A), { ...movedTo(B), workers: { ...movedTo(B).workers, late: B } });
});

// The second review of PR #1383, 1: a session left by /resume kept the proof that this process had held it, so a later
// /clear took its work as well.
test('/clear takes over the session this process was right before it, and none it left earlier', () => {
  const run = (...steps) => {
    const s = setup();
    assert.equal(as(s, C, ['--session-master']).status, 0); // C is the other recorded chat, M an id with no record
    fill(s, A);
    const [rec, ...rest] = claude(s, [{ sid: A, args: ['--session-master'] }, ...steps]);
    // A command of M that took nothing over is refused: M has no record.
    for (const [i, r] of [rec, ...rest].entries()) assert.ok(r.status === 0 || (i && steps[i - 1].sid === M && /not an onscope master session/.test(r.stderr)), said(r));
    return Object.fromEntries(json(s, 'workers.json').workers.map((w) => [w.name, w.master]));
  };
  const resumed = { sid: C, file: A, source: 'resume' };
  const command = (sid) => ({ sid, args: ['--starts'] });
  assert.deepEqual(run(resumed, command(C), { sid: M, source: 'clear' }, command(M)), { wa: A, wc: M }, 'a command ran in C');
  assert.deepEqual(run(resumed, { sid: M, source: 'clear' }, command(M)), { wa: A, wc: C }, 'none ran in C: nothing proves it was C');
  assert.deepEqual(run(resumed, command(C), { sid: M, file: C, source: 'resume' }, command(M)), { wa: A, wc: M }, '/resume to a chat with no record');
  assert.deepEqual(run(resumed, command(C), { sid: A, file: C, source: 'resume' }, command(A), { sid: M, source: 'clear' }, command(M)), { wa: M, wc: C }, 'back in A first');
  assert.deepEqual(run(command(A), { sid: C, args: ['--starts'] }, { sid: M, source: 'clear' }), { wa: A, wc: M }, 'the hook of the /resume did not run');
});

test('a /clear cut off, then a second /clear: the last id has the work of both', async () => {
  const s = setup();
  fill(s, A);
  const { takeOwn, writeRecord } = await library(s);
  const { proc, self } = own(B);
  mkdirSync(join(s.data, 'masters'));
  put(s, `masters/${A}.json`, { sessionId: A, at: ago(9000), cwd: s.desk, session: true, pid: proc.pid, procStart: startWords(proc.start) });
  writeRecord(s.data, B, { cwd: s.desk, proc });
  const last = { ...self, sessionId: M };
  assert.deepEqual(takeOwn(s.data, { proc, self: last, live: [last], argv: ['claude'], env: {} }).map((t) => t.from).sort(), [A, B]);
  assert.equal(json(s, 'workers.json').workers[0].master, M);
});

test('a session in `came` that hands work on anew since keeps it', async () => {
  const s = setup();
  fill(s, A);
  const { takeOwn, writeRecord } = await library(s);
  const { proc, self } = own(B);
  const at = ago(9000);
  const proved = { cwd: s.desk, session: true, pid: proc.pid, procStart: startWords(proc.start) };
  mkdirSync(join(s.data, 'masters'));
  put(s, `masters/${B}.json`, { sessionId: B, at: ago(8000), ...proved, came: { [A]: at } });
  const give = { proc, self, live: [self], argv: ['claude'], env: {} };
  put(s, `masters/${A}.json`, { sessionId: A, at: ago(10), ...proved });
  assert.deepEqual(takeOwn(s.data, give), []);
  assert.equal(json(s, 'workers.json').workers[0].master, A);
  put(s, `masters/${A}.json`, { sessionId: A, at, ...proved });
  // This process goes on to C before B took A's work: nothing says any more that it was A or B.
  const kept = [A, B].map((x) => json(s, `masters/${x}.json`));
  writeRecord(s.data, C, { cwd: s.desk, proc });
  put(s, `masters/${C}.json`, { ...json(s, `masters/${C}.json`), came: undefined });
  writeRecord(s.data, C, { cwd: s.desk, proc });
  for (const [i, x] of [A, B].entries()) {
    const { pid, procStart, came, ...rest } = kept[i];
    assert.deepEqual(json(s, `masters/${x}.json`), rest);
    put(s, `masters/${x}.json`, kept[i]);
  }
  rmSync(sessionRecordFile(s.data, C));
  assert.deepEqual(takeOwn(s.data, give).map((t) => t.from), [A], 'the same record');
});

// The second review, 2: the old asker's line of a moved ask lived on under the new one.
test('a moved ask is its new owner\'s alone: not listed or approved for the one master or under the old id', () => {
  const s = gone();
  const id = questionId(`${SHIP_Q}${A}`);
  chat(s, B, 'take over 7a1b2c3d');
  assert.equal(as(s, B, ['--takeover', A]).status, 0);
  open(s, B);
  put(s, 'master-session.json', { sessionId: M, at: ago(9000) });
  const master = (args) => as(s, M, args, { env: { ONSCOPE_MASTER: s.data } });
  chat(s, M, `yes ${id}`, `master (${id}) ship wa? ${SHIP_Q}${A}`);
  chat(s, A, `yes ${id}`, `master (${id}) ship wa? ${SHIP_Q}${A}`);
  assert.doesNotMatch(master(['--pending']).stdout, new RegExp(id));
  // Refused as no question of theirs, not for the words of the yes.
  const refused = (r) => assert.ok(r.status !== 0 && !/latest prompt/.test(r.stderr), said(r));
  refused(master(['--approve', 'master', id, 'allow', 'yes']));
  assert.equal(as(s, A, ['--session-master']).status, 0);
  assert.doesNotMatch(as(s, A, ['--pending']).stdout, new RegExp(id));
  refused(as(s, A, ['--approve', 'master', id, 'allow', 'yes']));
  rmSync(join(s.cfg, 'sessions', `open-${B}.json`));
  assert.match(as(s, B, ['--pending']).stdout, new RegExp(id), 'still open for its owner');
  chat(s, B, `yes ${id}`, `master (${id}) ship wa? ${SHIP_Q}${A}`);
  const yes = as(s, B, ['--approve', 'master', id, 'allow', 'yes']);
  assert.equal(yes.status, 0, said(yes));
});

test('two askers of one question: neither hides the other\'s, and a takeover moves only its own', async () => {
  const s = gone();
  const { newestAsks, holdings } = await library(s);
  const ask = (master, at, was) => ({ id: 'x', at, worker: MASTER_BOX, master, ...(was && { was }) });
  const of = (rows) => newestAsks(rows).map((r) => [r.master, r.at]);
  assert.deepEqual(of([ask(A, 1), ask(C, 2)]), [[A, 1], [C, 2]]);
  assert.deepEqual(of([ask(A, 1), ask(C, 2), ask(B, 1, A)]), [[C, 2], [B, 1]]);
  assert.deepEqual(of([ask(A, 1), ask(B, 1, A), ask(A, 3)]), [[B, 1], [A, 3]], 'asked again under the old id');
  assert.deepEqual(of([ask(A, 1), ask(A, 2), ask(undefined, 3)]), [[A, 2], [undefined, 3]]);
  assert.deepEqual(of([ask(A, 1), ask(B, 2), ask(B, 1, A)]), [[B, 2]], "the new owner's own newer ask stays");
  assert.deepEqual(of([ask(A, 2), ask(B, 1), ask(B, 2, A)]), [[B, 2]]);
  const q = `${SHIP_Q}same`;
  writeFileSync(join(s.data, 'asks.jsonl'), [A, C].map((m) => `${JSON.stringify({ at: ago(8000), worker: MASTER_BOX, id: questionId(q), what: q, ship: true, master: m })}\n`).join(''));
  assert.equal(holdings(s.data, A).asks, 1);
  chat(s, B, 'take over 7a1b2c3d');
  assert.equal(as(s, B, ['--takeover', A]).status, 0);
  assert.deepEqual([A, B, C].map((x) => holdings(s.data, x).asks), [0, 1, 1]);
});

// The second review, 3: a session seen running at the first looks, ended before the last one, was taken with no order.
test('no order read, no takeover: at the library, and for a session that ends while the command looks', async () => {
  const s = gone();
  const { takeOver } = await library(s);
  assert.throws(() => takeOver(s.data, A, B, { runs: () => false, by: 'order' }), /no order of the owner's was read/);
  assert.equal(json(s, 'workers.json').workers[0].master, A);
  const close = open(s, A);
  // The takeovers' lock is held from the first command's end, so the second one's last look comes after A has ended.
  const code = join(s.home, `run${runs}`, 'code0');
  const holder = spawn(process.execPath, ['--input-type=module', '-e', `
import { existsSync, readFileSync, rmSync } from 'node:fs';
const { withLock } = await import(${JSON.stringify(join(ROOT, 'scripts', 'lib', 'lock.mjs'))});
const wait = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
while (!existsSync(${JSON.stringify(code)})) wait(5);
withLock(${JSON.stringify(join(s.data, 'takeovers.json'))}, () => { wait(2500); rmSync(${JSON.stringify(join(s.cfg, 'sessions', `open-${A}.json`))}); });
`], { stdio: 'inherit' });
  const ended = new Promise((r) => holder.on('close', r));
  const [, r] = claude(s, [{ sid: B, args: ['--starts'] }, { sid: B, args: ['--takeover', A] }]);
  assert.equal(await ended, 0);
  assert.equal(r.status, 1, said(r));
  assert.match(r.stderr, /still runs[^]*Nothing was changed/);
  assert.equal(json(s, 'workers.json').workers[0].master, A);
  assert.equal(typeof close, 'function');
});

// The second review, 4.
test('a step that fails after the takeover is made is not called no change, and the next command finishes it', () => {
  const s = gone();
  chat(s, B, 'take over 7a1b2c3d');
  const lock = join(s.data, 'ready.json.lock');
  writeFileSync(lock, `${process.pid} held-by-the-test`);
  const r = as(s, B, ['--takeover', A], { env: { ONSCOPE_LOCK_WAIT_MS: '300' } });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /is taken over and its work is this session's, but a step after that failed \(.*locked[^]*next worker\.mjs command finishes the rest/);
  assert.doesNotMatch(r.stderr, /Nothing was changed/);
  assert.equal(json(s, 'workers.json').workers[0].master, B);
  rmSync(lock);
  assert.equal(as(s, B, ['--starts']).status, 0);
  assert.deepEqual(state(s, A), movedTo(B));
});

// The second review, 5 and 6.
test('a report written late under the old id reaches the new owner, also over a day after the takeover', async () => {
  for (const ms of [1000, 25 * 3600e3]) {
    const s = gone();
    const { settle, takeOver } = await library(s);
    takeOver(s.data, A, B, { runs: () => false, by: 'order', order: typed() });
    put(s, 'takeovers.json', { ...json(s, 'takeovers.json'), moves: takeovers(s.data).map((m) => ({ ...m, at: ago(ms) })) });
    send(s.data, sessionBox(A), { from: 'wa', text: 'late report' });
    settle(s.data);
    assert.deepEqual(unread(s.data, sessionBox(A)), [], String(ms));
    assert.ok(unread(s.data, sessionBox(B)).some((m) => m.text === 'late report'), String(ms));
    settle(s.data);
    assert.equal(takeovers(s.data).length, ms > 24 * 3600e3 ? 0 : 1);
  }
});

test("a waiting result of the start queue goes to the new owner's box, or the one master's", async () => {
  for (const to of [B, M]) {
    const s = gone();
    const { takeOver } = await library(s);
    put(s, 'master-session.json', { sessionId: M, at: ago(9000) });
    // This process counts as the runner, so none is started that would send the results.
    const runner = { pid: process.pid, start: readStarts([process.pid]).get(process.pid), at: Date.now() };
    const mail = [A, C].map((x) => ({ text: `result of ${x}`, kind: 'note', box: sessionBox(x) }));
    put(s, 'start-queue.json', { ...json(s, 'start-queue.json'), runner, mail });
    takeOver(s.data, A, to, { runs: () => false, by: 'order', order: typed(), ...(to === M && { home: '/work/master' }) });
    assert.deepEqual(json(s, 'start-queue.json').mail.map((m) => m.box), [to === M ? undefined : sessionBox(B), sessionBox(C)]);
  }
});

// The second review, 8.
test('the watch says of a held start that it does not start by itself', async () => {
  const s = gone();
  await library(s);
  const { queueWatch } = await import('../skills/master/scripts/lib/start-gate.mjs');
  const runner = { pid: process.pid, start: readStarts([process.pid]).get(process.pid), at: Date.now() };
  const late = (name, owner, held) => ({ ...free(start(name, owner)), at: ago(3600e3), ...(held && { held }) });
  put(s, 'start-queue.json', { version: 1, runner, recent: [], entries: [late('sa', A, true), late('sc', C, true), late('sd', C)], mail: [] });
  const line = Object.fromEntries(queueWatch()().map(([key, text]) => [key.replace('start-late:q-', ''), text]));
  assert.match(line.sa, /does not start by itself: session .* is gone[^]*--takeover/);
  assert.match(line.sc, /It is held, and waits for room again at the next worker\.mjs command/);
  for (const k of ['sa', 'sc']) assert.doesNotMatch(line[k], /still starts by itself|--now/);
  assert.match(line.sd, /still starts by itself once there is room[^]*only that session runs either/);
});
