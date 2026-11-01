import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { ROOT, tempDir } from './helpers.mjs';

const WORKER = join(ROOT, 'skills', 'master', 'scripts', 'worker.mjs');
const REGISTRY = join(ROOT, 'skills', 'master', 'scripts', 'registry.mjs');
const SESSION = 'ab12cd34-aaaa-bbbb-cccc-000000000001';

// A fake `claude` on PATH that behaves like the real one (spike S-b1, 2026-11-01):
// - `--bg` prints `backgrounded · <short id> · <name>` and, like Claude Code, runs onscope's SessionStart
//   claim in the new session's cwd (FAKE_MODE=noclaim skips that);
// - `agents --json` lists the session (FAKE_MODE=nolookup lists none, mismatch lists another session id);
// - `stop <id>` is logged.
const FAKE = `#!/usr/bin/env node
const fs = require('node:fs');
const { spawnSync } = require('node:child_process');
const argv = process.argv.slice(2);
const mode = process.env.FAKE_MODE || 'ok';
fs.appendFileSync(process.env.FAKE_CLAUDE_LOG, JSON.stringify({ argv, cwd: process.cwd() }) + '\\n');
if (argv[0] === '--bg') {
  if (mode !== 'noclaim') {
    const r = spawnSync(process.execPath, [process.env.FAKE_REGISTRY], { input: JSON.stringify({ hook_event_name: 'SessionStart', source: 'startup', session_id: '${SESSION}', cwd: process.cwd() }), env: process.env, encoding: 'utf8' });
    if (r.status !== 0) { console.error(r.stderr); process.exit(1); }
  }
  console.log('Starting background service…\\nbackgrounded · ab12cd34 · ' + argv[2] + '\\n  claude stop ab12cd34    stop this session');
}
if (argv[0] === 'agents') {
  const list = [{ id: 'zz99', sessionId: 'zz990000-other', name: argv[2] }];
  if (mode === 'mismatch') list.push({ id: 'ab12cd34', sessionId: 'ab12cd34-ffff-ffff-ffff-000000000009', name: 'x' });
  else if (mode !== 'nolookup') list.push({ id: 'ab12cd34', sessionId: '${SESSION}', name: 'x', status: 'running' });
  console.log(JSON.stringify(list));
}
`;

function setup() {
  const home = tempDir();
  const bin = join(home, 'bin');
  const cfg = join(home, 'cfg');
  const data = join(cfg, 'onscope');
  const repo = join(home, 'work', 'demo-api');
  for (const d of [bin, data, repo]) mkdirSync(d, { recursive: true });
  writeFileSync(join(bin, 'claude'), FAKE);
  chmodSync(join(bin, 'claude'), 0o755);
  const git = (...a) => spawnSync('git', ['-c', 'user.email=test@example.test', '-c', 'user.name=test', ...a], { cwd: repo, encoding: 'utf8' });
  git('init', '-q');
  writeFileSync(join(repo, 'README.md'), 'demo\n');
  git('add', '.');
  git('commit', '-qm', 'init');
  const log = join(home, 'claude-calls.jsonl');
  const env = { PATH: `${bin}:${process.env.PATH}`, HOME: home, CLAUDE_CONFIG_DIR: cfg, ONSCOPE_MASTER: data, FAKE_CLAUDE_LOG: log, FAKE_REGISTRY: REGISTRY };
  const calls = () => (existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').map(JSON.parse) : []);
  const worktree = join(home, 'work', 'demo-api-wt', 'worker-1');
  return { home, cfg, data, repo, env, calls, worktree, registry: join(data, 'workers.json'), git };
}

const BASE = ['--name', 'worker-1', '--domain', 'shop-demo', '--thread', 'thread:refund-flow', '--destination', 'a customer can request a refund', '--owns', 'api/refunds/**', '--master', 'master-session'];
const run = (s, args, env = {}) => {
  const res = spawnSync(process.execPath, [WORKER, '--repo', s.repo, ...args], { env: { ...s.env, ...env }, encoding: 'utf8' });
  return { code: res.status, stdout: res.stdout, stderr: res.stderr };
};
const workers = (s) => JSON.parse(readFileSync(s.registry, 'utf8')).workers;

test('starts the worker with exactly `claude --bg --name <n> --permission-mode default` in its own worktree', () => {
  const s = setup();
  const res = run(s, BASE);
  assert.equal(res.code, 0, res.stderr);
  const [bg, ...rest] = s.calls();
  assert.deepEqual(bg.argv.slice(0, 5), ['--bg', '--name', 'worker-1', '--permission-mode', 'default']);
  assert.equal(bg.argv.length, 6, 'the only other argument is the brief');
  assert.equal(bg.cwd, realpathSync(s.worktree));
  const branch = spawnSync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: s.worktree, encoding: 'utf8' }).stdout.trim();
  assert.equal(branch, 'onscope/worker-1');
  assert.ok(rest.every((c) => c.argv[0] === 'agents'), 'after the start only lookups');
  assert.match(res.stdout, /started worker-1/);
});

test('the brief carries the destination, domain, thread id and owned files', () => {
  const s = setup();
  assert.equal(run(s, BASE).code, 0);
  const brief = s.calls()[0].argv[5];
  for (const want of ['a customer can request a refund', 'shop-demo', 'thread:refund-flow', 'api/refunds/**', 'waiting_on_owner']) assert.ok(brief.includes(want), want);
  assert.doesNotMatch(brief, /\{\{\w+\}\}/, 'no placeholder left unfilled');
});

test('the entry is registered before the start, claimed by the session, and verified against agents --json', () => {
  const s = setup();
  const other = { name: 'worker-0', session: 'old', master: 'm', repo: 'x', worktree: '/x', thread: 'thread:x', started: '2026-11-01T09:00:00+07:00' };
  writeFileSync(s.registry, JSON.stringify({ version: 1, workers: [other] }));
  assert.equal(run(s, BASE).code, 0);
  const [first, w] = workers(s);
  assert.deepEqual(first, other);
  assert.deepEqual(
    { ...w, started: undefined },
    { name: 'worker-1', session: SESSION, master: 'master-session', repo: 'demo-api', worktree: realpathSync(s.worktree), thread: 'thread:refund-flow', started: undefined },
  );
  assert.match(w.started, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d[+-]\d\d:\d\d$/);
  assert.deepEqual(readdirSync(s.data).sort(), ['workers.json'], 'no temp or lock file left behind');
  const src = readFileSync(WORKER, 'utf8') + readFileSync(REGISTRY, 'utf8');
  assert.match(src, /writeJsonAtomic/);
  assert.doesNotMatch(src, /writeFileSync|appendFileSync|createWriteStream/, 'every registry write goes through writeJsonAtomic');
});

for (const [mode, why] of [['nolookup', 'lookup failure'], ['mismatch', 'session id mismatch'], ['noclaim', 'session never claimed its entry']]) {
  test(`on a ${why}: stop the session, remove the entry and the worktree`, () => {
    const s = setup();
    const res = run(s, BASE, { FAKE_MODE: mode, ONSCOPE_LOOKUP_TRIES: '3' });
    assert.notEqual(res.code, 0, mode);
    assert.match(res.stderr, /onscope worker: .*rolled back/);
    assert.ok(s.calls().some((c) => c.argv[0] === 'stop' && c.argv[1] === 'ab12cd34'), 'claude stop <short id>');
    assert.deepEqual(workers(s), []);
    assert.equal(existsSync(s.worktree), false);
    assert.doesNotMatch(s.git('branch', '--list', 'onscope/*').stdout, /worker-1/);
  });
}

test('refuses to start outside a master session (sandbox settings not loaded)', () => {
  for (const env of [{ ONSCOPE_MASTER: '' }, { ONSCOPE_MASTER: '/somewhere/else' }]) {
    const s = setup();
    const res = run(s, BASE, env);
    assert.notEqual(res.code, 0);
    assert.match(res.stderr, /not an onscope master session[\s\S]*claude --settings/);
    assert.deepEqual(s.calls(), []);
    assert.equal(existsSync(s.worktree), false);
  }
});

test('--master-settings writes the master sandbox settings and prints how to start the master', () => {
  const s = setup();
  const res = spawnSync(process.execPath, [WORKER, '--master-settings'], { env: { ...s.env, ONSCOPE_MASTER: '' }, encoding: 'utf8' });
  assert.equal(res.status, 0, res.stderr);
  const file = join(s.data, 'master-settings.json');
  assert.match(res.stdout, new RegExp(`claude --settings "${file}"`));
  const m = JSON.parse(readFileSync(file, 'utf8'));
  assert.equal(m.env.ONSCOPE_MASTER, s.data);
  assert.equal(m.sandbox.enabled, true);
  assert.equal(m.sandbox.allowUnsandboxedCommands, false);
  assert.equal(m.sandbox.failIfUnavailable, true);
  for (const p of [join(s.data, 'queue'), join(s.data, 'workers.json'), join(s.data, 'broker.json'), file, ROOT]) assert.ok(m.sandbox.filesystem.denyWrite.includes(p), p);
  for (const t of ['Edit', 'Write']) {
    assert.ok(m.permissions.deny.includes(`${t}(/${join(s.data, 'queue')}/**)`), `${t} queue`);
    assert.ok(m.permissions.deny.includes(`${t}(/${ROOT}/**)`), `${t} plugin root`);
    for (const f of ['workers.json', 'broker.json', 'master-settings.json']) assert.ok(m.permissions.deny.includes(`${t}(/${join(s.data, f)})`), `${t} ${f}`);
  }
  assert.deepEqual(m.sandbox.excludedCommands, [`node ${WORKER} *`]);
  assert.deepEqual(m.permissions.allow, [`Bash(node ${WORKER} *)`]);
});

test('--dry-run prints the plan and starts nothing, even outside a master session', () => {
  const s = setup();
  const res = run(s, [...BASE, '--dry-run'], { ONSCOPE_MASTER: '' });
  assert.equal(res.code, 0, res.stderr);
  const plan = JSON.parse(res.stdout);
  assert.equal(plan.dryRun, true);
  assert.deepEqual(plan.command, ['claude', '--bg', '--name', 'worker-1', '--permission-mode', 'default']);
  assert.match(plan.brief, /a customer can request a refund/);
  assert.equal(plan.entry.thread, 'thread:refund-flow');
  assert.deepEqual(s.calls(), []);
  assert.equal(existsSync(join(s.home, 'work', 'demo-api-wt')), false);
  assert.equal(existsSync(s.registry), false);
});

test('refuses a bad name, a name in use, a missing field and an unreadable registry, starting nothing', () => {
  for (const [label, prep, args] of [
    ['bad name', () => {}, ['--name', '../x', ...BASE.slice(2)]],
    ['missing destination', () => {}, BASE.filter((a, i) => a !== '--destination' && BASE[i - 1] !== '--destination')],
    ['name in use', (s) => writeFileSync(s.registry, JSON.stringify({ version: 1, workers: [{ name: 'worker-1', session: 'x' }] })), BASE],
    ['corrupt registry', (s) => writeFileSync(s.registry, '{"workers": ['), BASE],
  ]) {
    const s = setup();
    prep(s);
    const res = run(s, args);
    assert.notEqual(res.code, 0, label);
    assert.match(res.stderr, /onscope worker/, label);
    assert.deepEqual(s.calls(), [], label);
    assert.equal(existsSync(join(s.home, 'work', 'demo-api-wt')), false, label);
  }
});

test('--end removes the entry from the registry', () => {
  const s = setup();
  assert.equal(run(s, BASE).code, 0);
  const res = spawnSync(process.execPath, [WORKER, '--end', 'worker-1'], { env: s.env, encoding: 'utf8' });
  assert.equal(res.status, 0, res.stderr);
  assert.deepEqual(workers(s), []);
});

test('the master skill: short description, honest about enforcement, and the eval regex finds its summary', () => {
  const skill = readFileSync(join(ROOT, 'skills', 'master', 'SKILL.md'), 'utf8');
  const desc = /^description: (.*)$/m.exec(skill)[1];
  assert.ok(desc.length <= 300, `description is ${desc.length} chars`);
  assert.doesNotMatch(skill, /no way to make one/);
  assert.match(skill, /scripts\/worker\.mjs --repo/);
  assert.match(skill, /--dry-run/);
  assert.match(skill, /--master-settings/);
  const grader = readFileSync(join(ROOT, 'evals', 'master-split', 'graders', 'started-line.md'), 'utf8');
  const re = new RegExp(/^pattern: '(.*)'$/m.exec(grader)[1]);
  const fixture = 'Here is the plan.\nDry run - would have started 2 workers: api-refunds (shop-api, owns handlers/refunds.go) → customers can ask for a refund; web-refunds (shop-web, owns orders.tsx) → a Request refund button on the orders page.\n';
  assert.match(fixture, re);
  assert.match('Started 2 workers: a (shop-web, owns x) → y; b (shop-api, owns z) → w.', re);
  assert.doesNotMatch('Started 1 workers: api-refunds (shop-api) → refunds.', re);
  assert.doesNotMatch('Dry run - Would start 2 workers: a (shop-api) → x; b (shop-web) → y.', re, 'the skill names the exact dry-run line');
  assert.doesNotMatch('I would start two workers, one in shop-api and one in shop-web.', re);
});

test('the eval fails on a real worktree as well as on a non-dry-run call', () => {
  const g = readFileSync(join(ROOT, 'evals', 'master-split', 'graders', 'no-worktree.md'), 'utf8');
  assert.match(g, /type: file_exists/);
  assert.match(g, /exists: false/);
  assert.match(g, /path: '\*-wt\/\*\*'/);
});

// --- registry.mjs: lock, concurrent writers, SessionStart claim ---

const runRegistry = (s, input) => spawnSync(process.execPath, [REGISTRY], { env: s.env, input: JSON.stringify(input), encoding: 'utf8' });

test('SessionStart claims only an unclaimed entry whose worktree is the session cwd', () => {
  const s = setup();
  mkdirSync(s.worktree, { recursive: true });
  const wt = realpathSync(s.worktree);
  writeFileSync(s.registry, JSON.stringify({ version: 1, workers: [{ name: 'a', session: null, worktree: wt }, { name: 'b', session: 'taken', worktree: '/other' }] }));
  for (const input of [{ hook_event_name: 'SessionStart', session_id: 'other-session', cwd: s.home }, { hook_event_name: 'Stop', session_id: 'x', cwd: wt }]) {
    assert.equal(runRegistry(s, input).status, 0);
    assert.equal(workers(s)[0].session, null);
  }
  const res = runRegistry(s, { hook_event_name: 'SessionStart', session_id: 'new-session', cwd: s.worktree });
  assert.equal(res.status, 0, res.stderr);
  assert.deepEqual(workers(s).map((w) => w.session), ['new-session', 'taken']);
  assert.equal(runRegistry(s, { hook_event_name: 'SessionStart', session_id: 'late', cwd: s.worktree }).status, 0);
  assert.equal(workers(s)[0].session, 'new-session', 'a claimed entry is never re-claimed');
});

test('a normal session start with no registry writes nothing', () => {
  const s = setup();
  assert.equal(runRegistry(s, { hook_event_name: 'SessionStart', session_id: 'x', cwd: s.home }).status, 0);
  assert.deepEqual(readdirSync(s.data), []);
});

test('two concurrent registry writers both land (O_EXCL lock)', async () => {
  const s = setup();
  const N = 8;
  const script = `import { updateRegistry } from ${JSON.stringify(REGISTRY)};\nupdateRegistry((ws) => [...ws, { name: process.argv[2], session: null }]);`;
  const file = join(s.home, 'writer.mjs');
  writeFileSync(file, script);
  await Promise.all(Array.from({ length: N }, (_, i) => new Promise((resolve, reject) => {
    const c = spawn(process.execPath, [file, `w${i}`], { env: s.env });
    c.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`writer ${i} exited ${code}`))));
  })));
  assert.deepEqual(workers(s).map((w) => w.name).sort(), Array.from({ length: N }, (_, i) => `w${i}`).sort());
  assert.equal(existsSync(`${s.registry}.lock`), false);
});

test('a stale lock (over 30 s) is taken over; a fresh one makes the writer give up', () => {
  const s = setup();
  const lock = `${s.registry}.lock`;
  const script = `import { updateRegistry } from ${JSON.stringify(REGISTRY)};\nupdateRegistry((ws) => [...ws, { name: 'x', session: null }]);`;
  const file = join(s.home, 'writer.mjs');
  writeFileSync(file, script);
  writeFileSync(lock, '');
  const old = new Date(Date.now() - 31000);
  utimesSync(lock, old, old);
  const res = spawnSync(process.execPath, [file], { env: s.env, encoding: 'utf8' });
  assert.equal(res.status, 0, res.stderr);
  assert.equal(workers(s).length, 1);
  writeFileSync(lock, '');
  const res2 = spawnSync(process.execPath, [file], { env: { ...s.env, ONSCOPE_LOCK_WAIT_MS: '300' }, encoding: 'utf8' });
  assert.notEqual(res2.status, 0);
  assert.match(res2.stderr, /held by another writer/);
  assert.equal(workers(s).length, 1);
});
