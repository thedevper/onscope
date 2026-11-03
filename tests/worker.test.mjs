import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { ROOT, tempDir } from './helpers.mjs';

const WORKER = join(ROOT, 'skills', 'master', 'scripts', 'worker.mjs');

// A fake cmux: logs its argv and, like a real workspace running `claude --name <n>`, writes the new
// session's CFG/sessions/<pid>.json. Its pid is worker.mjs's own (alive while it polls). Mode file:
// `silent` writes no session (the session never shows up).
const FAKE_CMUX = `#!/usr/bin/env node
const fs = require('node:fs');
const cfg = JSON.parse(fs.readFileSync(__dirname + '/fake.json', 'utf8'));
const argv = process.argv.slice(2);
fs.appendFileSync(cfg.log, JSON.stringify(argv) + '\\n');
const mode = fs.existsSync(__dirname + '/mode') ? fs.readFileSync(__dirname + '/mode', 'utf8') : '';
if (argv[0] === 'read-screen' && fs.existsSync(__dirname + '/screen')) process.stdout.write(fs.readFileSync(__dirname + '/screen', 'utf8'));
const rename = argv[0] === 'send' && /^\\/rename (\\S+)$/.exec(argv.at(-1));
if (rename) for (const f of fs.readdirSync(cfg.sessions)) {
  const j = JSON.parse(fs.readFileSync(cfg.sessions + '/' + f, 'utf8'));
  if (j.surface === argv[argv.indexOf('--surface') + 1]) fs.writeFileSync(cfg.sessions + '/' + f, JSON.stringify({ ...j, name: rename[1] }));
}
const command = argv[argv.indexOf('--command') + 1];
const name = command && / --name ([a-z0-9-]+)/.exec(command)?.[1];
if (name && !mode.includes('silent')) {
  const cwd = argv[argv.indexOf('--cwd') + 1] + (command.includes('--worktree') ? '/.claude/worktrees/' + name : '');
  fs.mkdirSync(cfg.sessions, { recursive: true });
  fs.writeFileSync(cfg.sessions + '/' + process.ppid + '.json', JSON.stringify({ pid: process.ppid, sessionId: 'new-' + name, cwd, kind: 'interactive', name, status: 'busy', startedAt: Date.now() }));
}
`;

const gitIn = (cwd, ...a) => spawnSync('git', ['-c', 'user.email=test@example.test', '-c', 'user.name=test', ...a], { cwd, encoding: 'utf8' });

function setup({ register = true } = {}) {
  const home = tempDir();
  const bin = join(home, 'bin');
  const cfg = join(home, 'cfg');
  const data = join(cfg, 'onscope');
  const repo = join(home, 'work', 'demo-api');
  const cwd = join(home, 'work', 'master-desk');
  const tmp = join(home, 'tmp');
  for (const d of [bin, data, repo, cwd, tmp]) mkdirSync(d, { recursive: true });
  for (const [n, body] of [['cmux', FAKE_CMUX], ['claude', '#!/bin/sh\nexit 0\n']]) {
    writeFileSync(join(bin, n), body);
    chmodSync(join(bin, n), 0o755);
  }
  const log = join(home, 'cmux-calls.jsonl');
  writeFileSync(join(bin, 'fake.json'), JSON.stringify({ log, sessions: join(cfg, 'sessions') }));
  gitIn(repo, 'init', '-q');
  writeFileSync(join(repo, 'README.md'), 'demo\n');
  gitIn(repo, 'add', '.');
  gitIn(repo, 'commit', '-qm', 'init');
  const env = { PATH: `${bin}:${process.env.PATH}`, HOME: home, CLAUDE_CONFIG_DIR: cfg, TMPDIR: tmp, CMUX_SOCKET_PATH: join(home, 'cmux.sock'), ONSCOPE_LOOKUP_TRIES: '6' };
  if (register) writeFileSync(join(data, 'broker.json'), JSON.stringify({ version: 1, repos: [realpathSync(repo)] }));
  const ms = spawnSync(process.execPath, [WORKER, '--master-settings'], { env, cwd, encoding: 'utf8' });
  assert.equal(ms.status, 0, ms.stderr);
  Object.assign(env, JSON.parse(readFileSync(join(data, 'master-settings.json'), 'utf8')).env);
  const calls = () => (existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').map(JSON.parse) : []);
  const session = (pid, s) => {
    mkdirSync(join(cfg, 'sessions'), { recursive: true });
    writeFileSync(join(cfg, 'sessions', `${pid}.json`), JSON.stringify({ pid, kind: 'interactive', startedAt: Date.now(), ...s }));
  };
  return { home, bin, cfg, data, repo: realpathSync(repo), cwd, env, calls, session, registry: join(data, 'workers.json') };
}

const BASE = ['--domain', 'shop-demo', '--thread', 'shop-demo/refund-flow', '--destination', 'a customer can request a refund', '--owns', 'api/refunds/**', '--master', 'master-sid'];
const run = (s, args, env = {}) => {
  const res = spawnSync(process.execPath, [WORKER, ...args], { env: { ...s.env, ...env }, cwd: s.cwd, encoding: 'utf8' });
  return { code: res.status, stdout: res.stdout, stderr: res.stderr };
};
const start = (s, name, extra = []) => run(s, ['--repo', s.repo, '--name', name, ...BASE, ...extra]);
const workers = (s) => (existsSync(s.registry) ? JSON.parse(readFileSync(s.registry, 'utf8')).workers : []);

test('master settings: bypass, no sandbox, fullscreen, the master env', () => {
  const s = setup();
  const m = JSON.parse(readFileSync(join(s.data, 'master-settings.json'), 'utf8'));
  assert.equal(m.permissions.defaultMode, 'bypassPermissions');
  assert.deepEqual(m.sandbox, { enabled: false });
  assert.equal(m.tui, 'fullscreen');
  assert.equal(m.env.ONSCOPE_MASTER, realpathSync(s.data));
});

test('reuses an idle session already open in the repo folder: registered, marked, and the master is told to SendMessage it', () => {
  const s = setup();
  s.session(process.pid, { sessionId: 'idle-sid', cwd: s.repo, name: 'demo-api-1a', status: 'idle' });
  const res = start(s, 'refund');
  assert.equal(res.code, 0, res.stderr);
  assert.match(res.stdout, /idle session "demo-api-1a"/);
  assert.match(res.stdout, /SendMessage to "demo-api-1a": Read your onscope worker brief at .*briefs\/refund\.md/);
  assert.deepEqual(s.calls().filter((c) => c[0] === 'new-workspace'), [], 'no terminal opened');
  const [w] = workers(s);
  assert.equal(w.session, 'idle-sid');
  assert.equal(w.worktree, s.repo);
  assert.ok(existsSync(join(s.data, 'sessions', 'idle-sid')), 'the broker marker');
});

test('a reused idle session with an empty prompt is renamed to the worker, and the master is told that name', async () => {
  const s = setup();
  const surface = '11111111-2222-3333-4444-555555555555';
  const { spawn } = await import('node:child_process');
  const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { env: { ...process.env, CMUX_SURFACE_ID: surface } });
  try {
    s.session(child.pid, { sessionId: 'idle-sid', cwd: s.repo, name: 'demo-api-1a', status: 'idle', surface });
    writeFileSync(join(s.bin, 'screen'), 'hello\n─────\n❯ \n─────\n');
    const res = await new Promise((done) => {
      const p = spawn(process.execPath, [WORKER, '--repo', s.repo, '--name', 'refund', ...BASE], { env: s.env, cwd: s.cwd });
      let out = '';
      p.stdout.on('data', (d) => (out += d));
      p.on('close', (code) => done({ code, out }));
    });
    assert.equal(res.code, 0);
    assert.match(res.out, /SendMessage to "refund": Read your onscope worker brief/);
    assert.ok(s.calls().some((c) => c[0] === 'send' && c.at(-1) === '/rename refund'));
  } finally {
    child.kill();
  }
});

test('a reused idle session holding a draft keeps its name and its draft', async () => {
  const s = setup();
  const surface = '11111111-2222-3333-4444-555555555556';
  const { spawn } = await import('node:child_process');
  const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { env: { ...process.env, CMUX_SURFACE_ID: surface } });
  try {
    s.session(child.pid, { sessionId: 'idle-sid', cwd: s.repo, name: 'demo-api-1a', status: 'idle', surface });
    writeFileSync(join(s.bin, 'screen'), '─────\n❯ merge PR #19 ให้เลย\n─────\n');
    const res = await new Promise((done) => {
      const p = spawn(process.execPath, [WORKER, '--repo', s.repo, '--name', 'refund', ...BASE], { env: s.env, cwd: s.cwd });
      let out = '';
      p.stdout.on('data', (d) => (out += d));
      p.on('close', (code) => done({ code, out }));
    });
    assert.equal(res.code, 0);
    assert.match(res.out, /SendMessage to "demo-api-1a"/);
    assert.ok(!s.calls().some((c) => c[0] === 'send'), 'nothing typed over the draft');
  } finally {
    child.kill();
  }
});

test('never reuses the master, a busy session, a session that is already a worker, or a dead one', () => {
  const s = setup();
  s.session(process.pid, { sessionId: 'master-sid', cwd: s.repo, name: 'm', status: 'idle' });
  s.session(process.ppid, { sessionId: 'busy-sid', cwd: s.repo, name: 'b', status: 'busy' });
  s.session(999999, { sessionId: 'dead-sid', cwd: s.repo, name: 'd', status: 'idle' });
  const res = start(s, 'refund');
  assert.equal(res.code, 0, res.stderr);
  assert.equal(s.calls().length, 1, 'a new session was opened instead');
  assert.equal(workers(s)[0].session, 'new-refund');
});

test('opens a new bypass session in the repo folder in a cmux workspace, with the brief as its first prompt', () => {
  const s = setup();
  const res = start(s, 'refund');
  assert.equal(res.code, 0, res.stderr);
  const [argv] = s.calls();
  assert.equal(argv[0], 'new-workspace');
  assert.equal(argv[argv.indexOf('--name') + 1], 'refund');
  assert.equal(argv[argv.indexOf('--cwd') + 1], s.repo);
  assert.equal(argv[argv.indexOf('--focus') + 1], 'false', 'the owner stays in the master');
  const command = argv[argv.indexOf('--command') + 1];
  assert.match(command, /--permission-mode bypassPermissions --name refund '/);
  assert.doesNotMatch(command, /--worktree|--settings|--bg/);
  assert.match(command, /Read your onscope worker brief at .*briefs\/refund\.md and start/);
  const brief = readFileSync(join(s.data, 'briefs', 'refund.md'), 'utf8');
  for (const want of ['a customer can request a refund', 'shop-demo/refund-flow', 'api/refunds/**', 'feat/refund', 'onscope git skill', 'waiting_on_owner', '[อนุมัติ]', s.repo]) assert.ok(brief.includes(want), want);
  assert.doesNotMatch(brief, /\{\{\w+\}\}/);
  const [w] = workers(s);
  assert.equal(w.session, 'new-refund');
  assert.equal(w.master, 'master-sid');
  assert.equal(w.repoPath, s.repo);
  assert.match(res.stdout, /started refund in a new cmux workspace/);
});

test('--type picks the branch prefix of the git standard; anything else is refused', () => {
  const s = setup();
  assert.equal(start(s, 'login-loop', ['--type', 'fix']).code, 0);
  assert.match(readFileSync(join(s.data, 'briefs', 'login-loop.md'), 'utf8'), /branch fix\/login-loop,/);
  const bad = start(s, 'docs-x', ['--type', 'docs']);
  assert.equal(bad.code, 1);
  assert.match(bad.stderr, /--type must be feat, fix, hotfix, release or chore/);
});

test('a second worker in the same repo gets its own worktree (claude --worktree)', () => {
  const s = setup();
  assert.equal(start(s, 'one').code, 0);
  const res = start(s, 'two');
  assert.equal(res.code, 0, res.stderr);
  const command = s.calls()[1].at(s.calls()[1].indexOf('--command') + 1);
  assert.match(command, /--name two --worktree two '/);
  assert.equal(workers(s)[1].worktree, join(s.repo, '.claude', 'worktrees', 'two'));
  assert.match(readFileSync(join(s.data, 'briefs', 'two.md'), 'utf8'), /your own git worktree/);
});

test('a session that never shows up rolls the entry back and says so', () => {
  const s = setup();
  writeFileSync(join(s.bin, 'mode'), 'silent');
  const res = start(s, 'refund');
  assert.equal(res.code, 1);
  assert.match(res.stderr, /no session named refund showed up/);
  assert.match(res.stderr, /not trusted yet/);
  assert.deepEqual(workers(s), []);
});

test('a folder neither mapped nor registered is refused', () => {
  const s = setup({ register: false });
  const res = start(s, 'refund');
  assert.equal(res.code, 1);
  assert.match(res.stderr, /neither bound to a map domain nor registered/);
  assert.deepEqual(s.calls(), []);
});

test('names are checked and unique', () => {
  const s = setup();
  assert.match(start(s, 'Bad_Name').stderr, /--name must be lowercase/);
  assert.equal(start(s, 'refund').code, 0);
  assert.match(start(s, 'refund').stderr, /already registered/);
});

test('outside a master session a start is refused (a dry run is not)', () => {
  const s = setup();
  const res = run(s, ['--repo', s.repo, '--name', 'refund', ...BASE], { ONSCOPE_MASTER: '' });
  assert.equal(res.code, 1);
  assert.match(res.stderr, /not an onscope master session/);
  const dry = run(s, ['--repo', s.repo, '--name', 'refund', ...BASE, '--dry-run'], { ONSCOPE_MASTER: '' });
  assert.equal(dry.code, 0, dry.stderr);
  const plan = JSON.parse(dry.stdout);
  assert.equal(plan.reuse, null);
  assert.match(plan.open.command, /bypassPermissions/);
  assert.deepEqual(workers(s), [], 'a dry run registers nothing');
});

test('--end takes the worker out and removes its marker; the session stays open', () => {
  const s = setup();
  assert.equal(start(s, 'refund').code, 0);
  assert.ok(existsSync(join(s.data, 'sessions', 'new-refund')));
  const res = run(s, ['--end', 'refund']);
  assert.equal(res.code, 0, res.stderr);
  assert.match(res.stdout, /its session stays open/);
  assert.deepEqual(workers(s), []);
  assert.equal(existsSync(join(s.data, 'sessions', 'new-refund')), false);
});

test('--reported stamps the worker and keeps it in the registry', () => {
  const s = setup();
  assert.equal(start(s, 'refund').code, 0);
  const res = run(s, ['--reported', 'refund']);
  assert.equal(res.code, 0, res.stderr);
  assert.match(res.stdout, /stays a worker/);
  assert.ok(Date.parse(workers(s)[0].reported));
  assert.ok(existsSync(join(s.data, 'sessions', 'new-refund')));
  assert.notEqual(run(s, ['--reported', 'nobody']).code, 0);
});

test('owns must name files: prose is refused, none means the whole clone, --scope changes it', () => {
  const s = setup();
  const prose = start(s, 'refund', ['--owns', 'blog repo']);
  assert.notEqual(prose.code, 0);
  assert.match(prose.stderr, /names no files/);
  assert.deepEqual(workers(s), []);
  const bare = run(s, ['--repo', s.repo, '--name', 'refund', ...BASE.filter((_, i, a) => a[i] !== '--owns' && a[i - 1] !== '--owns')]);
  assert.equal(bare.code, 0, bare.stderr);
  assert.equal(workers(s)[0].owns, '**');
  assert.equal(workers(s)[0].thread, 'thread:shop-demo/refund-flow');
  assert.match(run(s, ['--scope', 'refund', '--owns', 'the api']).stderr, /names no files/);
  const set = run(s, ['--scope', 'refund', '--owns', 'api/refunds/** (refunds only)']);
  assert.equal(set.code, 0, set.stderr);
  assert.equal(workers(s)[0].owns, 'api/refunds/** (refunds only)');
  assert.notEqual(run(s, ['--scope', 'nobody', '--owns', 'api/**']).code, 0);
});

test('--bind ties a worker left with session null to the live session of its name in its folder', () => {
  const s = setup();
  assert.equal(start(s, 'refund').code, 0);
  const reg = JSON.parse(readFileSync(s.registry, 'utf8'));
  reg.workers[0].session = null;
  writeFileSync(s.registry, JSON.stringify(reg));
  assert.match(run(s, ['--bind', 'refund']).stderr, /no live session named refund/);
  s.session(process.pid, { sessionId: 'live-refund', cwd: s.repo, name: 'refund', status: 'idle' });
  const res = run(s, ['--bind', 'refund']);
  assert.equal(res.code, 0, res.stderr);
  assert.equal(workers(s)[0].session, 'live-refund');
  assert.ok(existsSync(join(s.data, 'sessions', 'live-refund')), 'the broker marker');
});

test('--rebrief rewrites a running worker’s brief from the current template and keeps its destination', () => {
  const s = setup();
  assert.equal(start(s, 'refund').code, 0);
  const file = workers(s)[0].brief;
  const old = readFileSync(file, 'utf8');
  writeFileSync(file, old.replace(/\*\*Your destination moves with the talk\.\*\*[^\n]*\n/, ''));
  const res = run(s, ['--rebrief', 'all']);
  assert.equal(res.code, 0, res.stderr);
  assert.match(res.stdout, /refund: brief rewritten; no live session/);
  const now = readFileSync(file, 'utf8');
  assert.match(now, /Your destination moves with the talk/);
  assert.match(now, /at your start: /);
  assert.equal(/Work on branch (\S+)/.exec(now)[1], /Work on branch (\S+)/.exec(old)[1]);
  s.session(process.pid, { sessionId: workers(s)[0].session, cwd: s.repo, name: 'demo-api-6f', status: 'idle' });
  assert.match(run(s, ['--rebrief', 'refund']).stdout, /SendMessage to "demo-api-6f"/);
  assert.notEqual(run(s, ['--rebrief', 'nobody']).code, 0);
});

test('--who prints a worker’s current session name by its id, after a resume renamed it', () => {
  const s = setup();
  assert.equal(start(s, 'refund').code, 0);
  assert.match(run(s, ['--who', 'refund']).stderr, /session new-refund is not running/);
  s.session(process.pid, { sessionId: 'new-refund', cwd: s.repo, name: 'demo-api-6f', status: 'idle' });
  assert.equal(run(s, ['--who', 'refund']).stdout, 'demo-api-6f\n');
  assert.match(run(s, ['--who', 'nobody']).stderr, /no worker named nobody/);
  assert.doesNotMatch(run(s, ['--who', 'refund']).stderr, /also named/);
  s.session(process.ppid, { sessionId: 'old-refund', cwd: s.repo, name: 'demo-api-6f', status: 'idle' });
  const twin = run(s, ['--who', 'refund']);
  assert.equal(twin.stdout, 'demo-api-6f\n');
  assert.match(twin.stderr, /also named demo-api-6f: session old-refund/);
});

test('the brief names the fixed master name, not the master session’s current name', () => {
  const s = setup();
  s.session(process.ppid, { sessionId: 'm-1', cwd: s.cwd, name: 'master-session-a6', status: 'busy' });
  assert.equal(start(s, 'refund', ['--master', 'm-1']).code, 0);
  const brief = readFileSync(join(s.data, 'briefs', 'refund.md'), 'utf8');
  assert.match(brief, /Your master is the session "onscope-master"/);
  assert.doesNotMatch(brief, /master-session-a6/);
});

test('a start stopped while it waits for the session leaves no entry behind', async () => {
  const s = setup();
  writeFileSync(join(s.bin, 'mode'), 'silent');
  const { spawn } = await import('node:child_process');
  const child = spawn(process.execPath, [WORKER, '--repo', s.repo, '--name', 'refund', ...BASE], { env: { ...s.env, ONSCOPE_LOOKUP_TRIES: '200' }, cwd: s.cwd });
  for (let i = 0; i < 100 && !workers(s).length; i++) await new Promise((r) => setTimeout(r, 50));
  assert.equal(workers(s).length, 1, 'reserved');
  child.kill('SIGTERM');
  await new Promise((r) => child.on('exit', r));
  assert.deepEqual(workers(s), []);
});
