import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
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
// \`denied\`: what cmux answers a process it did not start (a master in cmux's local-tmux).
if (mode.includes('denied')) {
  process.stderr.write('Error: ERROR: Access denied - only processes started inside cmux can connect\\n');
  process.exit(1);
}
const command = argv[argv.indexOf('--command') + 1];
const name = command && / --name ([a-z0-9-]+)/.exec(command)?.[1];
if (name && !mode.includes('silent')) {
  const cwd = argv[argv.indexOf('--cwd') + 1] + (command.includes('--worktree') ? '/.claude/worktrees/' + name : '');
  fs.mkdirSync(cfg.sessions, { recursive: true });
  fs.writeFileSync(cfg.sessions + '/' + process.ppid + '.json', JSON.stringify({ pid: process.ppid, sessionId: 'new-' + name, cwd, kind: 'interactive', name, status: 'busy', startedAt: Date.now() }));
}
`;

// A fake osascript: logs its argv and, like a Terminal window running \`cd <cwd> && <line>\`, writes the
// new session's file (argv ends with cwd, line).
const FAKE_OSA = `#!/usr/bin/env node
const fs = require('node:fs');
const cfg = JSON.parse(fs.readFileSync(__dirname + '/fake.json', 'utf8'));
const argv = process.argv.slice(2);
fs.appendFileSync(cfg.osaLog, JSON.stringify(argv) + '\\n');
const [cwd0, line] = argv.slice(-2);
const name = / --name ([a-z0-9-]+)/.exec(line)?.[1];
if (name) {
  fs.mkdirSync(cfg.sessions, { recursive: true });
  fs.writeFileSync(cfg.sessions + '/' + process.ppid + '.json', JSON.stringify({ pid: process.ppid, sessionId: 'new-' + name, cwd: cwd0 + '/.claude/worktrees/' + name, kind: 'interactive', name, status: 'busy', startedAt: Date.now() }));
}
`;

const gitIn = (cwd, ...a) => spawnSync('git', ['-c', 'user.email=test@example.test', '-c', 'user.name=test', ...a], { cwd, encoding: 'utf8' });

function setup({ register = true, trust = true, pathFirst = '' } = {}) {
  const home = tempDir();
  const bin = join(home, 'bin');
  const cfg = join(home, 'cfg');
  const data = join(cfg, 'onscope');
  const repo = join(home, 'work', 'demo-api');
  const cwd = join(home, 'work', 'master-desk');
  const tmp = join(home, 'tmp');
  for (const d of [bin, data, repo, cwd, tmp]) mkdirSync(d, { recursive: true });
  for (const [n, body] of [['cmux', FAKE_CMUX], ['osascript', FAKE_OSA], ['claude', '#!/bin/sh\nexit 0\n']]) {
    writeFileSync(join(bin, n), body);
    chmodSync(join(bin, n), 0o755);
  }
  const log = join(home, 'cmux-calls.jsonl');
  const osaLog = join(home, 'osascript-calls.jsonl');
  writeFileSync(join(bin, 'fake.json'), JSON.stringify({ log, osaLog, sessions: join(cfg, 'sessions') }));
  gitIn(repo, 'init', '-q');
  writeFileSync(join(repo, 'README.md'), 'demo\n');
  gitIn(repo, 'add', '.');
  gitIn(repo, 'commit', '-qm', 'init');
  const env = { PATH: [pathFirst, bin, process.env.PATH].filter(Boolean).join(':'), HOME: home, CLAUDE_CONFIG_DIR: cfg, TMPDIR: tmp, CMUX_SOCKET_PATH: join(home, 'cmux.sock'), ONSCOPE_LOOKUP_TRIES: '6', ONSCOPE_OSASCRIPT: join(bin, 'osascript') };
  // The owner accepted Claude Code's trust dialog for the repo once (CFG/.claude.json).
  if (trust) writeFileSync(join(cfg, '.claude.json'), JSON.stringify({ projects: { [realpathSync(repo)]: { hasTrustDialogAccepted: true } } }));
  if (register) writeFileSync(join(data, 'broker.json'), JSON.stringify({ version: 1, repos: [realpathSync(repo)] }));
  const ms = spawnSync(process.execPath, [WORKER, '--master-settings'], { env, cwd, encoding: 'utf8' });
  assert.equal(ms.status, 0, ms.stderr);
  Object.assign(env, JSON.parse(readFileSync(join(data, 'master-settings.json'), 'utf8')).env);
  const calls = () => (existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').map(JSON.parse) : []);
  const session = (pid, s) => {
    mkdirSync(join(cfg, 'sessions'), { recursive: true });
    writeFileSync(join(cfg, 'sessions', `${pid}.json`), JSON.stringify({ pid, kind: 'interactive', startedAt: Date.now(), ...s }));
  };
  const osaCalls = () => (existsSync(osaLog) ? readFileSync(osaLog, 'utf8').trim().split('\n').map(JSON.parse) : []);
  return { home, bin, cfg, data, repo: realpathSync(repo), cwd, env, calls, osaCalls, session, registry: join(data, 'workers.json') };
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

// A package-manager upgrade removes node's versioned folder (Homebrew: Cellar/node/<version>/bin/node) and
// repoints its stable link (bin/node). The recorded node was the versioned file, so the master could no
// longer start workers.
function brewNode() {
  const brew = join(tempDir(), 'brew');
  const cellar = (v) => join(brew, 'Cellar', 'node', v);
  const install = (v) => {
    mkdirSync(join(cellar(v), 'bin'), { recursive: true });
    symlinkSync(realpathSync(process.execPath), join(cellar(v), 'bin', 'node'));
  };
  const link = join(brew, 'bin', 'node');
  const point = (v) => {
    rmSync(link, { force: true });
    symlinkSync(join('..', 'Cellar', 'node', v, 'bin', 'node'), link);
  };
  mkdirSync(join(brew, 'bin'), { recursive: true });
  install('1.0.0');
  point('1.0.0');
  const upgrade = () => {
    install('2.0.0');
    point('2.0.0');
    rmSync(cellar('1.0.0'), { recursive: true });
  };
  return { bin: join(brew, 'bin'), link, upgrade };
}

test("master settings record PATH's stable node link, so workers still start after an upgrade replaces the versioned folder", () => {
  const brew = brewNode();
  const s = setup({ pathFirst: brew.bin });
  const m = JSON.parse(readFileSync(join(s.data, 'master-settings.json'), 'utf8'));
  assert.equal(m.env.ONSCOPE_NODE, brew.link);
  assert.ok(m.permissions.allow.every((r) => r.startsWith(`Bash(${brew.link} `)), m.permissions.allow.join('\n'));
  brew.upgrade();
  // The master runs worker.mjs with the recorded node, as --master-settings prints.
  const res = spawnSync(m.env.ONSCOPE_NODE, [WORKER, '--repo', s.repo, '--name', 'refund', ...BASE], { env: s.env, cwd: s.cwd, encoding: 'utf8' });
  assert.equal(res.status, 0, res.stderr);
  assert.equal(workers(s)[0].session, 'new-refund');
});

test('a node first on PATH that is another binary is not recorded; the running one is', () => {
  const other = join(tempDir(), 'other');
  mkdirSync(other);
  writeFileSync(join(other, 'node'), '#!/bin/sh\nexit 0\n');
  chmodSync(join(other, 'node'), 0o755);
  const s = setup({ pathFirst: other });
  assert.equal(s.env.ONSCOPE_NODE, process.execPath);
});

test('a recorded node that is gone says to redo the master settings', () => {
  const brew = brewNode();
  const t = setup({ pathFirst: brew.bin });
  rmSync(brew.link);
  const res = run(t, ['--repo', t.repo, '--name', 'refund', ...BASE]);
  assert.notEqual(res.code, 0);
  assert.match(res.stderr, /node .* is not an executable file \(an upgrade may have moved it\)\. Run node .* --master-settings/);
});

test('an idle session already open in the repo folder is never taken; a new session opens in a worktree', () => {
  const s = setup();
  s.session(process.pid, { sessionId: 'idle-sid', cwd: s.repo, name: 'demo-api-1a', status: 'idle' });
  const res = start(s, 'refund');
  assert.equal(res.code, 0, res.stderr);
  assert.equal(s.calls().filter((c) => c[0] === 'new-workspace').length, 1);
  assert.equal(workers(s)[0].session, 'new-refund');
});

test('opens a new bypass session in its own worktree of the repo in a cmux workspace, with the brief as its first prompt', () => {
  const s = setup();
  const res = start(s, 'refund');
  assert.equal(res.code, 0, res.stderr);
  const [argv] = s.calls();
  assert.equal(argv[0], 'new-workspace');
  assert.equal(argv[argv.indexOf('--name') + 1], 'refund');
  assert.equal(argv[argv.indexOf('--cwd') + 1], s.repo);
  assert.equal(argv[argv.indexOf('--focus') + 1], 'false', 'the owner stays in the master');
  const command = argv[argv.indexOf('--command') + 1];
  assert.match(command, /--permission-mode bypassPermissions --name refund --worktree refund '/);
  // A prompt suggestion would read as a draft and block the pane's answer.
  // Through env, with claude's absolute path quoted: runs in any shell.
  assert.match(command, /^env CLAUDE_CODE_ENABLE_PROMPT_SUGGESTION=false '\/[^']+' --permission-mode /);
  assert.doesNotMatch(command, /--settings|--bg/);
  assert.match(command, /Read your onscope worker brief at .*briefs\/refund\.md and start/);
  const brief = readFileSync(join(s.data, 'briefs', 'refund.md'), 'utf8');
  for (const want of ['a customer can request a refund', 'shop-demo/refund-flow', 'api/refunds/**', 'feat/refund', 'onscope git skill', 'waiting_on_owner', '[อนุมัติ]', `your own git worktree of ${s.repo}`]) assert.ok(brief.includes(want), want);
  assert.doesNotMatch(brief, /\{\{\w+\}\}|Done-check|Out of scope/);
  const [w] = workers(s);
  assert.equal(w.session, 'new-refund');
  assert.equal(w.master, 'master-sid');
  assert.equal(w.repoPath, s.repo);
  assert.equal(w.worktree, join(s.repo, '.claude', 'worktrees', 'refund'));
  assert.match(res.stdout, /started refund in a new cmux workspace.*in its own worktree/);
});

test('--type picks the branch prefix of the git standard; anything else is refused', () => {
  const s = setup();
  assert.equal(start(s, 'login-loop', ['--type', 'fix']).code, 0);
  assert.match(readFileSync(join(s.data, 'briefs', 'login-loop.md'), 'utf8'), /branch fix\/login-loop,/);
  const bad = start(s, 'docs-x', ['--type', 'docs']);
  assert.equal(bad.code, 1);
  assert.match(bad.stderr, /--type must be feat, fix, hotfix, release or chore/);
});

test('two workers in the same repo each get their own worktree', () => {
  const s = setup();
  assert.equal(start(s, 'one').code, 0);
  assert.equal(start(s, 'two').code, 0);
  assert.deepEqual(workers(s).map((w) => w.worktree), ['one', 'two'].map((n) => join(s.repo, '.claude', 'worktrees', n)));
});

test('--check and --out-of-scope reach the brief, survive --rebrief, and each is left out when not given', () => {
  const s = setup();
  assert.equal(start(s, 'both', ['--check', 'npm test', '--out-of-scope', 'api/payments/**']).code, 0);
  const line = (n) => readFileSync(join(s.data, 'briefs', `${n}.md`), 'utf8').split('\n').find((l) => /Done-check|Out of scope/.test(l));
  assert.equal(line('both'), '**Done-check:** npm test. **Out of scope:** api/payments/**.');
  assert.equal(start(s, 'check-only', ['--check', 'npm test']).code, 0);
  assert.equal(line('check-only'), '**Done-check:** npm test.');
  assert.equal(start(s, 'dollar', ['--check', "npm test -- --grep '$$' $& $'"]).code, 0);
  assert.equal(line('dollar'), "**Done-check:** npm test -- --grep '$$' $& $'.");
  assert.equal(start(s, 'scope-only', ['--out-of-scope', 'docs/**']).code, 0);
  assert.equal(line('scope-only'), '**Out of scope:** docs/**.');
  assert.equal(run(s, ['--rebrief', 'all']).code, 0);
  assert.equal(line('both'), '**Done-check:** npm test. **Out of scope:** api/payments/**.');
  assert.equal(line('scope-only'), '**Out of scope:** docs/**.');
});

test('a session that never shows up rolls the entry back and says so', () => {
  const s = setup();
  writeFileSync(join(s.bin, 'mode'), 'silent');
  const res = start(s, 'refund');
  assert.equal(res.code, 1);
  assert.match(res.stderr, /no session named refund showed up/);
  assert.deepEqual(workers(s), []);
});

test('a folder whose trust dialog the owner has not accepted opens only the trust session, never the worker', () => {
  const s = setup({ trust: false });
  const res = start(s, 'refund');
  assert.equal(res.code, 1);
  assert.match(res.stderr, /is not trusted yet.*opened a Claude Code session in .* accepts its trust dialog there, then quits it \(\/exit\)\. Then start the worker again/);
  const calls = s.calls();
  assert.equal(calls.length, 1);
  assert.match(calls[0][calls[0].indexOf('--command') + 1], / --name onscope-trust$/);
  assert.deepEqual(s.osaCalls(), []);
  assert.deepEqual(workers(s), []);
  assert.ok(!existsSync(join(s.cfg, '.claude.json')), 'onscope never accepts it for the owner');
});

// Claude Code stops its trust walk at the git root: a trusted folder above the repo does not cover it, and a
// start that counted one opened a session stuck at the dialog until the 30s timeout.
test('a trusted folder above the repo does not count; a symlinked entry for the repo itself does', () => {
  const s = setup({ trust: false });
  const trustFile = join(s.cfg, '.claude.json');
  const trustOnly = (p) => writeFileSync(trustFile, JSON.stringify({ projects: { [p]: { hasTrustDialogAccepted: true } } }));
  trustOnly(join(s.home, 'work'));
  const res = run(s, ['--repo', s.repo, '--name', 'refund', ...BASE, '--dry-run']);
  assert.equal(res.code, 1);
  assert.match(res.stderr, /is not trusted yet/);
  const link = join(s.home, 'link-to-repo');
  symlinkSync(s.repo, link);
  trustOnly(link);
  const ok = run(s, ['--repo', s.repo, '--name', 'refund', ...BASE, '--dry-run']);
  assert.equal(ok.code, 0, ok.stderr);
  assert.equal(readFileSync(trustFile, 'utf8'), JSON.stringify({ projects: { [link]: { hasTrustDialogAccepted: true } } }), 'read only, never written');
});

test('--trust opens a plain session in front in a registered repo not trusted yet, and nothing once it is', () => {
  const s = setup({ trust: false });
  const res = run(s, ['--trust', s.repo]);
  assert.equal(res.code, 0, res.stderr);
  assert.match(res.stdout, /accepts its trust dialog there, then quits it/);
  const [argv] = s.calls();
  assert.equal(argv[argv.indexOf('--cwd') + 1], s.repo);
  assert.equal(argv[argv.indexOf('--focus') + 1], 'true', 'the owner sees the dialog');
  const command = argv[argv.indexOf('--command') + 1];
  assert.match(command, /^env CLAUDE_CODE_ENABLE_PROMPT_SUGGESTION=false '\/[^']+' --name onscope-trust$/);
  assert.deepEqual(workers(s), [], 'it is not a worker');
  assert.ok(!existsSync(join(s.cfg, '.claude.json')), 'onscope never accepts it for the owner');
  writeFileSync(join(s.cfg, '.claude.json'), JSON.stringify({ projects: { [s.repo]: { hasTrustDialogAccepted: true } } }));
  const again = run(s, ['--trust', s.repo]);
  assert.match(again.stdout, /is trusted already/);
  assert.equal(s.calls().length, 1);
});

test('a trust session already open in the repo is not opened twice; --trust takes no worker flags', () => {
  const s = setup({ trust: false });
  s.session(process.pid, { sessionId: 'trust-sid', cwd: s.repo, name: 'onscope-trust', status: 'idle' });
  const res = start(s, 'refund');
  assert.equal(res.code, 1);
  assert.match(res.stderr, /is open in .* already \(onscope-trust, pid \d+\)/);
  assert.match(run(s, ['--trust', s.repo]).stdout, /already/);
  assert.deepEqual(s.calls(), []);
  for (const t of [s.repo, '']) {
    const both = run(s, ['--trust', t, '--repo', s.repo]);
    assert.equal(both.code, 1);
    assert.match(both.stderr, /--trust takes only the folder/);
  }
});

test('--trust runs from a normal session too (no master needed)', () => {
  const s = setup({ trust: false });
  const res = run(s, ['--trust', s.repo], { ONSCOPE_MASTER: '' });
  assert.equal(res.code, 0, res.stderr);
  assert.equal(s.calls().length, 1);
});

test('--trust refuses a repo that is neither registered nor bound', () => {
  const s = setup({ trust: false, register: false });
  const res = run(s, ['--trust', s.repo]);
  assert.equal(res.code, 1);
  assert.match(res.stderr, /neither bound to a map domain nor registered/);
  assert.deepEqual(s.calls(), []);
});

test('a dry run reports an untrusted folder too', () => {
  const s = setup({ trust: false });
  const res = run(s, ['--repo', s.repo, '--name', 'refund', ...BASE, '--dry-run']);
  assert.equal(res.code, 1);
  assert.match(res.stderr, /is not trusted yet.*opens Claude Code in .* once and accepts it/);
  assert.deepEqual(s.calls(), [], 'a dry run opens nothing');
});

test('cmux refusing this process opens a Terminal window and says so, with how answers reach it', () => {
  const s = setup();
  writeFileSync(join(s.bin, 'mode'), 'denied');
  const res = start(s, 'refund');
  assert.equal(res.code, 0, res.stderr);
  assert.equal(s.calls()[0][0], 'new-workspace');
  const [osa] = s.osaCalls();
  assert.equal(osa.at(-2), s.repo);
  assert.match(osa.at(-1), /^env CLAUDE_CODE_ENABLE_PROMPT_SUGGESTION=false '\/[^']+' .*--name refund --worktree refund/);
  assert.match(res.stdout, /started refund in a new Terminal window/);
  assert.match(res.stdout, /cmux refused to open a workspace \(Error: ERROR: Access denied - only processes started inside cmux can connect\)/);
  assert.match(res.stdout, /The master pane types answers into its Terminal tab/);
  assert.equal(workers(s)[0].session, 'new-refund');
});

test('outside cmux a Terminal window opens without a cmux refusal in the message', () => {
  const s = setup();
  const t = run(s, ['--repo', s.repo, '--name', 'plain', ...BASE], { CMUX_SOCKET_PATH: '' });
  assert.equal(t.code, 0, t.stderr);
  assert.match(t.stdout, /started plain in a new Terminal window/);
  assert.doesNotMatch(t.stdout, /cmux refused/);
  assert.match(t.stdout, /The master pane types answers into its Terminal tab/);
});

test('a folder neither mapped nor registered is refused', () => {
  const s = setup({ register: false });
  const res = start(s, 'refund');
  assert.equal(res.code, 1);
  assert.match(res.stderr, /neither bound to a map domain nor registered/);
  assert.deepEqual(s.calls(), []);
});

test('a repo with no commit yet is refused: its worktree would have nothing to branch from', () => {
  const s = setup();
  const empty = join(s.home, 'work', 'empty-repo');
  mkdirSync(empty, { recursive: true });
  gitIn(empty, 'init', '-q');
  writeFileSync(join(s.data, 'broker.json'), JSON.stringify({ version: 1, repos: [realpathSync(empty)] }));
  const res = run(s, ['--repo', empty, '--name', 'refund', ...BASE]);
  assert.equal(res.code, 1);
  assert.match(res.stderr, /has no commit yet/);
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
  const wt = join(s.repo, '.claude', 'worktrees', 'refund');
  mkdirSync(wt, { recursive: true });
  s.session(process.pid, { sessionId: 'live-refund', cwd: wt, name: 'refund', status: 'idle' });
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

test('a start killed outright while it waits can still be bound to its session in the worktree', async () => {
  const s = setup();
  writeFileSync(join(s.bin, 'mode'), 'silent');
  const { spawn } = await import('node:child_process');
  const child = spawn(process.execPath, [WORKER, '--repo', s.repo, '--name', 'refund', ...BASE], { env: { ...s.env, ONSCOPE_LOOKUP_TRIES: '200' }, cwd: s.cwd });
  for (let i = 0; i < 100 && !workers(s).length; i++) await new Promise((r) => setTimeout(r, 50));
  child.kill('SIGKILL');
  await new Promise((r) => child.on('exit', r));
  assert.equal(workers(s)[0].session, null);
  const wt = join(s.repo, '.claude', 'worktrees', 'refund');
  mkdirSync(wt, { recursive: true });
  s.session(process.pid, { sessionId: 'late-refund', cwd: wt, name: 'refund', status: 'busy' });
  const res = run(s, ['--bind', 'refund']);
  assert.equal(res.code, 0, res.stderr);
  assert.equal(workers(s)[0].session, 'late-refund');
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
