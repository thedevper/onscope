// Shared fixture of the worker.mjs tests split from tests/worker.test.mjs (#873) so node --test runs them in parallel:
// tests/worker-{adopt,start-wake-end,end-worktree,rebrief-thread,approve,approve-press,pane-press,role-open}.test.mjs.
// The fakes (cmux, osascript, claude, orca), setup() and the helpers moved here unchanged.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT, tempDir } from '../helpers.mjs';
import { alive } from '../../scripts/lib/sessions.mjs';
import { default as interactiveSample } from '../fixtures/real/session-interactive.ts';
import { default as bgSample } from '../fixtures/real/session-bg.ts';

export const WORKER = join(ROOT, 'skills', 'master', 'scripts', 'worker.mjs');

// A fake cmux: logs its argv and, like a real workspace running `claude --name <n>`, writes the new
// session's CFG/sessions/<pid>.json. Its pid is worker.mjs's own (alive while it polls). Mode file:
// `silent` writes no session (the session never shows up).
export const FAKE_CMUX = `#!/usr/bin/env node
const fs = require('node:fs');
const cfg = JSON.parse(fs.readFileSync(__dirname + '/fake.json', 'utf8'));
const argv = process.argv.slice(2);
fs.appendFileSync(cfg.log, JSON.stringify(argv) + '\\n');
const mode = fs.existsSync(__dirname + '/mode') ? fs.readFileSync(__dirname + '/mode', 'utf8') : '';
// \`denied\`: what cmux answers a process it did not start (a master in cmux's local-tmux).
// \`hang\`: cmux does not answer (cut off by worker.mjs's timeout); it may still open the workspace later.
if (mode.includes('hang')) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5000);
if (mode.includes('denied')) {
  process.stderr.write('Error: ERROR: Access denied - only processes started inside cmux can connect\\n');
  process.exit(1);
}
// \`local-tmux list --json\`: bin/tmux.json as it is (no sessions when there is none); other local-tmux calls exit 0.
// \`tmuxfail\`: every local-tmux call exits 1.
if (argv[0] === 'local-tmux') {
  if (mode.includes('tmuxfail')) {
    process.stderr.write('Error: local-tmux is broken\\n');
    process.exit(1);
  }
  if (argv[1] === 'list') process.stdout.write(fs.existsSync(__dirname + '/tmux.json') ? fs.readFileSync(__dirname + '/tmux.json', 'utf8') : '{"count":0,"sessions":[]}');
  if (argv[1] !== 'start') process.exit(0);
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
export const FAKE_OSA = `#!/usr/bin/env node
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
// osa-fail: Terminal ran the line, then osascript failed (#645: a window opened although it exited 1).
if (fs.existsSync(__dirname + '/osa-fail')) process.exit(1);
`;

// A fake claude: logs its argv, cwd and the ONSCOPE_/CMUX_ variables it got, and for `--bg` does what Claude Code
// 2.1.318 did when measured (docs/spikes/worker-event-stream.md): prints "backgrounded · <job> · <name>" and
// writes CFG/sessions/<pid>.json with kind "bg", its jobId and a sessionId that starts with the job id, cwd its
// worktree. Mode file: `untrusted` exits 1 with Claude Code's trust error; `silent` writes no session.
export const FAKE_CLAUDE = `#!/usr/bin/env node
const fs = require('node:fs');
const cfg = JSON.parse(fs.readFileSync(__dirname + '/fake.json', 'utf8'));
const mode = fs.existsSync(__dirname + '/mode') ? fs.readFileSync(__dirname + '/mode', 'utf8') : '';
// \`hold\` (--bg only): a claude still starting when its start is killed. bin/held says it waits (its pid); it waits until bin/release is
// there, its own folder is gone or the test run that made it has ended, never for a set time: a hold that ended by itself let an orphan
// start its job before --end under load, and --end then read a started job (#380). Killed with its start's process group it never goes on;
// left alive (an orphan), it goes on as the test's temp dir is removed, so what it writes lands mid-remove and fails it (ENOTEMPTY).
if (mode.includes('hold') && process.argv[2] === '--bg') {
  fs.writeFileSync(__dirname + '/held', String(process.pid));
  const running = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
  while (fs.existsSync(__dirname) && !fs.existsSync(__dirname + '/release') && running(cfg.testPid)) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1);
}
const argv = process.argv.slice(2);
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => /^(ONSCOPE_|CMUX_)/.test(k)));
fs.appendFileSync(cfg.claudeLog, JSON.stringify({ argv, cwd: process.cwd(), env }) + '\\n');
// \`claude stop <job>\`: the session file of that job goes (\`nostop\`: it stays, as a stop that did not take).
// \`stopfails\`: claude stop exits 1.
if (argv[0] === 'stop' && mode.includes('stopfails')) process.exit(1);
// \`stopstarts\`: as the stop ends it, another session starts in the stopped one's folder (under the caller's pid, which runs).
if (argv[0] === 'stop' && !mode.includes('nostop')) {
  for (const f of fs.existsSync(cfg.sessions) ? fs.readdirSync(cfg.sessions) : []) {
    try {
      const s = JSON.parse(fs.readFileSync(cfg.sessions + '/' + f, 'utf8'));
      if (s.jobId !== argv[1]) continue;
      fs.rmSync(cfg.sessions + '/' + f);
      if (mode.includes('stopstarts')) fs.writeFileSync(cfg.sessions + '/' + process.ppid + '.json', JSON.stringify({ pid: process.ppid, sessionId: 'feed0004-0000-4000-8000-late', cwd: s.cwd, kind: 'interactive', name: 'late', status: 'busy', startedAt: Date.now() }));
    } catch {}
  }
}
// \`claude agents --json\`: bin/agents.json as it is (\`[]\` when there is none), for the late-job lookup.
if (argv[0] === 'agents') process.stdout.write(fs.existsSync(__dirname + '/agents.json') ? fs.readFileSync(__dirname + '/agents.json', 'utf8') : '[]');
// \`claude --resume <id> --bg <text>\`: Claude Code 2.1.319's line for a session it woke (tests/mods/wake.test.ts).
// \`wordless\`: it prints nothing, lists the session as running and writes the text to its transcript, as a user message.
if (argv[0] === '--resume' && mode.includes('wordless')) {
  const [w] = JSON.parse(fs.readFileSync(cfg.sessions + '/../onscope/workers.json', 'utf8')).workers;
  fs.writeFileSync(__dirname + '/agents.json', JSON.stringify([{ id: argv[1].slice(0, 8), pid: process.pid, sessionId: argv[1], kind: 'background', name: w.name, cwd: w.worktree, status: 'busy', state: 'working', startedAt: Date.now() }]));
  const dir = cfg.sessions + '/../projects/' + w.worktree.replace(/[^A-Za-z0-9]/g, '-');
  fs.mkdirSync(dir, { recursive: true });
  // \`big\`: 2 MB of earlier entries first (a real transcript runs to many MB). \`peer\`: the same words as a
  // cross-session message, which never confirms a wake. \`lost\`: the transcript does not get it.
  if (mode.includes('big')) fs.appendFileSync(dir + '/' + argv[1] + '.jsonl', (JSON.stringify({ type: 'assistant', message: { content: 'x'.repeat(1000) } }) + '\\n').repeat(2000));
  const entry = mode.includes('peer') ? { origin: { kind: 'peer', body: argv[3] }, message: { content: '<cross-session-message from-name="x">' + argv[3] + '</cross-session-message>' } } : { message: { content: argv[3] } };
  if (!mode.includes('lost')) fs.appendFileSync(dir + '/' + argv[1] + '.jsonl', JSON.stringify({ type: 'user', timestamp: new Date().toISOString(), ...entry }) + '\\n');
} else if (argv[0] === '--resume') {
  // The real one writes the text to the session's transcript too, as a user message (#1115); \`lost\`: it does not.
  const [w] = JSON.parse(fs.readFileSync(cfg.sessions + '/../onscope/workers.json', 'utf8')).workers;
  const dir = cfg.sessions + '/../projects/' + w.worktree.replace(/[^A-Za-z0-9]/g, '-');
  fs.mkdirSync(dir, { recursive: true });
  if (!mode.includes('lost')) fs.appendFileSync(dir + '/' + argv[1] + '.jsonl', JSON.stringify({ type: 'user', timestamp: new Date().toISOString(), message: { content: argv[3] } }) + '\\n');
  process.stdout.write('note: woke session ' + argv[1].slice(0, 8) + ' with its saved options (--name).\\n');
}
if (argv[0] !== '--bg') process.exit(0);
if (mode.includes('untrusted')) {
  process.stderr.write('Workspace not trusted. Run \\x60claude\\x60 in ' + process.cwd() + ' once and accept the trust prompt, then retry.\\n');
  process.exit(1);
}
const name = argv[argv.indexOf('--name') + 1];
const job = 'ab12cd34';
process.stderr.write('Starting background service…\\n');
// \`noline\`: started, but the job line is worded otherwise (a later Claude Code).
process.stdout.write(mode.includes('noline') ? 'started in the background\\n' : 'backgrounded · ' + job + ' · ' + name + '\\n  claude attach ' + job + '    open in this terminal\\n');
if (!mode.includes('silent')) {
  fs.mkdirSync(cfg.sessions, { recursive: true });
  fs.writeFileSync(cfg.sessions + '/' + process.ppid + '.json', JSON.stringify({ pid: process.ppid, sessionId: job + '-0000-4000-8000-' + name, jobId: job, cwd: process.cwd(), kind: 'bg', name, status: 'busy', startedAt: Date.now() }));
}
`;

export const CMUX_OWN = { __CFBundleIdentifier: 'com.cmuxterm.app', TERM_PROGRAM: 'ghostty' };

export const gitIn = (cwd, ...a) => spawnSync('git', ['-c', 'user.email=test@example.test', '-c', 'user.name=test', ...a], { cwd, encoding: 'utf8' });

export function setup({ register = true, trust = true, master = true } = {}) {
  const home = tempDir();
  const bin = join(home, 'bin');
  const cfg = join(home, 'cfg');
  const data = join(cfg, 'onscope');
  const repo = join(home, 'work', 'demo-api');
  const cwd = join(home, 'work', 'master-desk');
  const tmp = join(home, 'tmp');
  for (const d of [bin, data, repo, cwd, tmp]) mkdirSync(d, { recursive: true });
  for (const [n, body] of [['cmux', FAKE_CMUX], ['osascript', FAKE_OSA], ['claude', FAKE_CLAUDE]]) {
    writeFileSync(join(bin, n), body);
    chmodSync(join(bin, n), 0o755);
  }
  const log = join(home, 'cmux-calls.jsonl');
  const osaLog = join(home, 'osascript-calls.jsonl');
  const claudeLog = join(home, 'claude-calls.jsonl');
  writeFileSync(join(bin, 'fake.json'), JSON.stringify({ log, osaLog, claudeLog, sessions: join(cfg, 'sessions'), testPid: process.pid }));
  gitIn(repo, 'init', '-q', '-b', 'main');
  writeFileSync(join(repo, 'README.md'), 'demo\n');
  gitIn(repo, 'add', '.');
  gitIn(repo, 'commit', '-qm', 'init');
  // Run as from a shell in cmux's own terminal (the env such a shell had when read on 2026-11-09, cmux 0.65).
  const env = { PATH: `${bin}:${process.env.PATH}`, HOME: home, CLAUDE_CONFIG_DIR: cfg, TMPDIR: tmp, ...CMUX_OWN, CMUX_SOCKET_PATH: join(home, 'cmux.sock'), ONSCOPE_LOOKUP_TRIES: '6', ONSCOPE_HEAVY_SLOTS: '0', ONSCOPE_OSASCRIPT: join(bin, 'osascript'), npm_config_cache: join(home, 'npm-cache') };
  // The owner accepted Claude Code's trust dialog for the repo once (CFG/.claude.json).
  if (trust) writeFileSync(join(cfg, '.claude.json'), JSON.stringify({ projects: { [realpathSync(repo)]: { hasTrustDialogAccepted: true } } }));
  if (register) writeFileSync(join(data, 'broker.json'), JSON.stringify({ version: 1, repos: [realpathSync(repo)] }));
  const ms = spawnSync(process.execPath, [WORKER, '--master-settings'], { env, cwd, encoding: 'utf8' });
  assert.equal(ms.status, 0, ms.stderr);
  Object.assign(env, JSON.parse(readFileSync(join(data, 'master-settings.json'), 'utf8')).env);
  // The master's own start recorded its id (master-start.mjs), as every master on this onscope has.
  if (master) writeFileSync(join(data, 'master-session.json'), JSON.stringify({ sessionId: 'master-sid', at: '2026-11-08T00:00:00.000Z' }));
  const calls = () => (existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').map(JSON.parse) : []);
  const session = (pid, s) => {
    mkdirSync(join(cfg, 'sessions'), { recursive: true });
    writeFileSync(join(cfg, 'sessions', `${pid}.json`), JSON.stringify({ pid, kind: 'interactive', startedAt: Date.now(), ...s }));
  };
  const osaCalls = () => (existsSync(osaLog) ? readFileSync(osaLog, 'utf8').trim().split('\n').map(JSON.parse) : []);
  const claudeCalls = () => (existsSync(claudeLog) ? readFileSync(claudeLog, 'utf8').trim().split('\n').map(JSON.parse) : []);
  return { home, bin, cfg, data, repo: realpathSync(repo), cwd, env, calls, osaCalls, claudeCalls, session, registry: join(data, 'workers.json') };
}

export const BASE = ['--domain', 'shop-demo', '--thread', 'shop-demo/refund-flow', '--destination', 'a customer can request a refund', '--owns', 'api/refunds/**', '--master', 'master-sid', '--model', 'opus'];
export const run = (s, args, env = {}) => {
  const res = spawnSync(process.execPath, [WORKER, ...args], { env: { ...s.env, ...env }, cwd: s.cwd, encoding: 'utf8' });
  return { code: res.status, stdout: res.stdout, stderr: res.stderr };
};
export const start = (s, name, extra = []) => run(s, ['--repo', s.repo, '--name', name, ...BASE, ...extra]);
export const workers = (s) => (existsSync(s.registry) ? JSON.parse(readFileSync(s.registry, 'utf8')).workers : []);
// A start SIGKILLed alone while its claude --bg holds: returns the orphan's pid, still alive. Waits for bin/held or the
// start's exit, never a set time: a 5 s cap failed 4 runs in 64 under load (#478).
export const cutOffStart = async (s) => {
  writeFileSync(join(s.bin, 'mode'), 'hold');
  const child = spawn(process.execPath, [WORKER, '--repo', s.repo, '--name', 'refund', ...BASE], { env: { ...s.env, ONSCOPE_LOOKUP_TRIES: '200' }, cwd: s.cwd });
  const exited = new Promise((r) => child.on('exit', r));
  const held = () => (existsSync(join(s.bin, 'held')) ? Number(readFileSync(join(s.bin, 'held'), 'utf8')) : 0);
  while (!held() && child.exitCode === null && child.signalCode === null) await new Promise((r) => setTimeout(r, 50));
  const orphan = held();
  assert.ok(orphan > 0, 'claude --bg is still starting when the start is killed');
  child.kill('SIGKILL');
  await exited;
  assert.ok(alive(orphan), 'claude --bg outlived its start');
  return orphan;
};
export const gone = async (pid) => {
  for (let i = 0; i < 200 && alive(pid); i++) await new Promise((r) => setTimeout(r, 50));
  return !alive(pid);
};
// A worker from 0.3.10 or before: its registry entry has no kind (a terminal worker).
export const terminalWorker = (s) => {
  const reg = JSON.parse(readFileSync(s.registry, 'utf8'));
  delete reg.workers[0].kind;
  writeFileSync(s.registry, JSON.stringify(reg));
};

// node, git and claude are found on PATH when used, never recorded. A node upgrade removed a
// recorded versioned node path and the master could no longer start workers.
export const STALE = ['ONSCOPE_GIT', 'ONSCOPE_CLAUDE', 'ONSCOPE_NODE'];
export const settingsOf = (s) => JSON.parse(readFileSync(join(s.data, 'master-settings.json'), 'utf8'));

// Settings written before 0.3.1: the recorded tool paths in env, that node in every allow rule.
export function legacy(s) {
  const m = settingsOf(s);
  const node = '/opt/homebrew/Cellar/node/1.0.0/bin/node';
  const old = { ...m, env: { ONSCOPE_MASTER: m.env.ONSCOPE_MASTER, ONSCOPE_GIT: '/usr/bin/git', ONSCOPE_CLAUDE: '/gone/claude', ONSCOPE_NODE: node, ONSCOPE_CWD: m.env.ONSCOPE_CWD }, permissions: { ...m.permissions, allow: m.permissions.allow.map((r) => r.replace('Bash(node ', `Bash(${node} `)) } };
  writeFileSync(join(s.data, 'master-settings.json'), JSON.stringify(old));
  return { ...s.env, ...old.env };
}

// --adopt (owner 2026-11-16: work sent straight to an open session left the owner unable to tell where it went). The
// master hands new work only to a registered worker: a session the owner names is registered first, then briefed.
export const ADOPT = ['--domain', 'shop-demo', '--destination', 'a customer can request a refund', '--owns', 'api/refunds/**', '--master', 'master-sid'];
export const adopt = (s, who, name = 'refund', extra = []) => run(s, ['--adopt', who, '--name', name, ...ADOPT, ...extra]);
export const ownSession = (s, over = {}) => s.session(process.pid, { sessionId: 'abab1212-0000-4000-8000-owner', cwd: s.repo, kind: 'interactive', name: 'mbp-own', status: 'idle', ...over });

// A repo with an origin: the clone's own default branch on a bare remote, fetched (origin/HEAD set).
export const withOrigin = (s) => {
  const remote = join(s.home, 'remote.git');
  gitIn(s.home, 'init', '-q', '-b', 'main', '--bare', remote);
  gitIn(s.repo, 'remote', 'add', 'origin', remote);
  gitIn(s.repo, 'push', '-q', 'origin', 'HEAD');
  gitIn(s.repo, 'fetch', '-q', 'origin');
  gitIn(s.repo, 'remote', 'set-head', 'origin', '-a');
  return remote;
};

// Master review 6: the ahead check counted commit ids, so a branch already merged by squash or rebase (new ids, the
// same changes) was refused, and so was every shallow clone.
export const ownBranch = (s, files = ['a', 'b']) => {
  const main = gitIn(s.repo, 'symbolic-ref', '--short', 'refs/remotes/origin/HEAD').stdout.trim().replace(/^origin\//, '');
  gitIn(s.repo, 'switch', '-q', '-c', 'feat/own');
  for (const n of files) {
    writeFileSync(join(s.repo, `${n}.txt`), n);
    gitIn(s.repo, 'add', `${n}.txt`);
    gitIn(s.repo, 'commit', '-qm', n);
  }
  return main;
};
// Lands feat/own on origin's default branch the way a PR site does, then goes back to feat/own.
export const landed = (s, main, how) => {
  gitIn(s.repo, 'switch', '-q', main);
  if (how === 'squash') {
    gitIn(s.repo, 'merge', '-q', '--squash', 'feat/own');
    gitIn(s.repo, 'commit', '-qm', 'feat: own (#1)');
  } else {
    writeFileSync(join(s.repo, 'other.txt'), 'merged first');
    gitIn(s.repo, 'add', 'other.txt');
    gitIn(s.repo, 'commit', '-qm', 'other');
    for (const c of gitIn(s.repo, 'rev-list', '--reverse', `${main}..feat/own`).stdout.trim().split('\n')) gitIn(s.repo, 'cherry-pick', c);
  }
  assert.equal(gitIn(s.repo, 'push', '-q', 'origin', main).status, 0);
  gitIn(s.repo, 'switch', '-q', 'feat/own');
};

// Master review 7: work the default branch lacks that a merge of HEAD into it, or a patch-id match, read as there.
export const LATER = String.raw`Its work may already be in origin\/\S+ with later edits there: the owner can check that before pushing\. `;
export const refusedAhead = (s, n) => {
  ownSession(s);
  const res = adopt(s, 'mbp-own');
  assert.equal(res.code, 1, res.stdout);
  assert.match(res.stderr, new RegExp(String.raw`is on feat\/own in .*, ${n} commits? ahead of origin\/\S+ whose changes it lacks: .*${LATER}Nothing adopted\.`));
  assert.deepEqual(workers(s), []);
};
// lib/worktrees.mjs landed() (#504): a branch merged by squash or rebase whose file the default branch edited again on
// another line since adds nothing, so it is taken; the same with one commit of its own the default branch lacks is not.
export const LINES = 'a\nb\nc\nd\ne\nf\ng\nh\n';
export const editedLater = (s, how, extra) => {
  writeFileSync(join(s.repo, 'f.txt'), LINES);
  gitIn(s.repo, 'add', 'f.txt');
  gitIn(s.repo, 'commit', '-qm', 'f');
  withOrigin(s);
  const main = gitIn(s.repo, 'symbolic-ref', '--short', 'refs/remotes/origin/HEAD').stdout.trim().replace(/^origin\//, '');
  gitIn(s.repo, 'switch', '-q', '-c', 'feat/own');
  writeFileSync(join(s.repo, 'f.txt'), LINES.replace('b', 'B'));
  gitIn(s.repo, 'commit', '-qam', 'B');
  landed(s, main, how);
  gitIn(s.repo, 'switch', '-q', main);
  writeFileSync(join(s.repo, 'f.txt'), LINES.replace('b', 'B').replace('h', 'H'));
  gitIn(s.repo, 'commit', '-qam', 'H');
  assert.equal(gitIn(s.repo, 'push', '-q', 'origin', main).status, 0);
  gitIn(s.repo, 'switch', '-q', 'feat/own');
  if (extra) {
    writeFileSync(join(s.repo, 'c.txt'), 'c');
    gitIn(s.repo, 'add', 'c.txt');
    gitIn(s.repo, 'commit', '-qm', 'c');
  }
};

// claude agents --json rows as Claude Code 2.1.319 prints them: a background job still starting (no pid, no session
// file yet), an older job of the same name, another worker's, and an interactive session of that name.
// startedAt an hour ahead: worker.mjs keeps jobs started since its own start less 2 s, and a start that reaches it more than
// 3 s after the row was written (a loaded host) read the row as an older job (#873; .onscope/parked.md, 2026-11-14).
export const agentRow = (over) => ({ cwd: '/w/demo-api/.claude/worktrees/refund', kind: 'background', startedAt: Date.now() + 3600e3, sessionId: `${over.id}-f0e3-42a3-9036-5d7264d888c3`, name: 'refund', state: 'working', ...over });

// worker.mjs run under a claude whose command line carries `mode` (the master's own flags, read from ps as
// scripts/lib/caller.mjs does): a relay process whose argv[0] is …/claude.
export const RELAY = `const { spawnSync } = require('node:child_process');
const r = spawnSync(process.execPath, process.argv.slice(process.argv.indexOf('--') + 1), { stdio: 'inherit' });
process.exit(r.status ?? 1);
`;
export const runUnder = (s, mode, args) => {
  const relay = join(s.home, 'relay.cjs');
  writeFileSync(relay, RELAY);
  const res = spawnSync(process.execPath, [relay, ...mode, '--', WORKER, ...args], { argv0: '/opt/fake/bin/claude', env: s.env, cwd: s.cwd, encoding: 'utf8' });
  return { code: res.status, stdout: res.stdout, stderr: res.stderr };
};

// --wake (incident 2026-11-11, 4 times: the master's SendMessage to a worker whose process had ended reached nothing).
// bin/agents.json is what `claude agents --json` lists; a worker started here is not running (the fake writes no pid).
export const listAgents = (s, list) => writeFileSync(join(s.bin, 'agents.json'), JSON.stringify(list));
export const resumes = (s) => s.claudeCalls().map((c) => c.argv).filter((a) => a[0] === '--resume');
export const stops = (s) => s.claudeCalls().map((c) => c.argv).filter((a) => a[0] === 'stop');

// #734: the started worker's registered worktree, set to a path of the test's own.
export const setWorktree = (s, tree) => {
  const reg = JSON.parse(readFileSync(s.registry, 'utf8'));
  reg.workers[0].worktree = tree;
  writeFileSync(s.registry, JSON.stringify(reg));
};
export const refundTree = (s) => join(s.repo, '.claude', 'worktrees', 'refund'); // where a start makes it
// #734: one --end against a fake ps whose body is given; the worker is started again for each, and `before` runs after
// the start.
export const endWithPs = (s, body, before = () => {}) => {
  const ps = join(s.home, 'fake-ps');
  writeFileSync(ps, `#!/bin/sh\n${body}\n`);
  chmodSync(ps, 0o755);
  assert.equal(start(s, 'refund').code, 0);
  before();
  const res = run(s, ['--end', 'refund'], { ONSCOPE_PS: ps });
  assert.equal(res.code, 0, res.stderr);
  return res.stdout;
};
export const heredoc = (rows) => `cat <<'EOF'\n${rows.join('\n')}\nEOF`;
export const namedPids = (out) => [...(out.split('\n').find((l) => l.startsWith('still running')) ?? '').matchAll(/pid (\d+) \(ppid \d+\) /g)].map((m) => m[1]);

// --end --remove-worktree (#288): the worker's registered worktree made a real git worktree of the demo repo, on its own
// branch, with a bare origin. `push` pushes the branch with its upstream set; `merged` lands its change on the default
// branch by squash (one new commit, pushed), as a merged PR does.
// The worktree a start made (owner 2026-11-27: worker.mjs makes it), gone with its branch, for a test that sets one up
// itself.
export function dropStartTree(s, tree) {
  if (!existsSync(tree)) return;
  assert.equal(gitIn(s.repo, 'worktree', 'remove', '--force', tree).status, 0);
  gitIn(s.repo, 'branch', '-q', '-D', 'feat/refund');
}
export function realTree(s, { push = false, merged = false } = {}) {
  const [w] = workers(s);
  withOrigin(s);
  dropStartTree(s, w.worktree); // made again from the repo's HEAD now, after the test's own commits
  assert.equal(gitIn(s.repo, 'worktree', 'add', '-q', '-b', 'feat/refund', w.worktree).status, 0);
  writeFileSync(join(w.worktree, 'refund.md'), 'a refund\n');
  gitIn(w.worktree, 'add', 'refund.md');
  gitIn(w.worktree, 'commit', '-qm', 'feat: refund');
  if (push) assert.equal(gitIn(w.worktree, 'push', '-q', '-u', 'origin', 'feat/refund').status, 0);
  if (merged) {
    writeFileSync(join(s.repo, 'refund.md'), 'a refund\n');
    gitIn(s.repo, 'add', 'refund.md');
    gitIn(s.repo, 'commit', '-qm', 'feat: refund (#1)');
    assert.equal(gitIn(s.repo, 'push', '-q', 'origin', 'HEAD').status, 0);
  }
  return w.worktree;
}
export const branches = (s) => gitIn(s.repo, 'branch', '--format=%(refname:short)').stdout.split('\n').filter(Boolean);

// lib/worktrees.mjs landed() (#504) for --end too: merged by squash or rebase, then the default branch edited a file
// of it again on another line.
export const endEditedLater = (s, how, extra) => {
  assert.equal(start(s, 'refund').code, 0);
  writeFileSync(join(s.repo, 'f.txt'), LINES);
  gitIn(s.repo, 'add', 'f.txt');
  gitIn(s.repo, 'commit', '-qm', 'f');
  const tree = realTree(s, { push: true });
  writeFileSync(join(tree, 'f.txt'), LINES.replace('b', 'B'));
  gitIn(tree, 'commit', '-qam', 'B');
  assert.equal(gitIn(tree, 'push', '-q', 'origin', 'feat/refund').status, 0);
  if (how === 'rebase') {
    writeFileSync(join(s.repo, 'other.txt'), 'merged first\n');
    gitIn(s.repo, 'add', 'other.txt');
    gitIn(s.repo, 'commit', '-qm', 'other');
    for (const c of gitIn(s.repo, 'rev-list', '--reverse', 'HEAD..feat/refund').stdout.trim().split('\n')) assert.equal(gitIn(s.repo, 'cherry-pick', c).status, 0);
  } else {
    assert.equal(gitIn(s.repo, 'merge', '-q', '--squash', 'feat/refund').status, 0);
    gitIn(s.repo, 'commit', '-qm', 'feat: refund (#1)');
  }
  writeFileSync(join(s.repo, 'f.txt'), LINES.replace('b', 'B').replace('h', 'H'));
  gitIn(s.repo, 'commit', '-qam', 'H');
  assert.equal(gitIn(s.repo, 'push', '-q', 'origin', 'HEAD').status, 0);
  if (extra) {
    writeFileSync(join(tree, 'more.md'), 'more\n');
    gitIn(tree, 'add', 'more.md');
    gitIn(tree, 'commit', '-qm', 'more');
  }
  return tree;
};

// #510: a merged worker's own scratch files (tmp/, untracked or ignored) kept its worktree at every --end. They go to the
// Trash (a fake trash here, into HOME/.Trash) and the worktree goes; any other file, a tracked tmp/ file or a trash that
// fails still keeps it.
export const fakeTrash = (s, body = 'mkdir -p "$HOME/.Trash" && mv "$1" "$HOME/.Trash/"') => {
  writeFileSync(join(s.bin, 'trash'), `#!/bin/sh\n${body}\n`);
  chmodSync(join(s.bin, 'trash'), 0o755);
};
export const scratchTree = (s) => {
  assert.equal(start(s, 'refund').code, 0);
  const tree = realTree(s, { push: true, merged: true });
  s.session(process.pid, { sessionId: workers(s)[0].session, jobId: 'ab12cd34', cwd: tree, kind: 'bg', name: 'refund', status: 'idle' });
  mkdirSync(join(tree, 'tmp', 'probe'), { recursive: true });
  writeFileSync(join(tree, 'tmp', 'probe', 'notes.md'), 'scratch\n');
  writeFileSync(join(tree, 'tmp', 'out.log'), 'log\n');
  return tree;
};

// Claude Code locks a session's worktree ("claude session <name> (pid <pid> start <UTC start>)") and the lock can
// outlive the session; git worktree remove refuses any lock.
export const lockTree = (s, tree, reason) => assert.equal(gitIn(s.repo, 'worktree', 'lock', '--reason', reason, tree).status, 0);
export const startOf = (pid) => spawnSync('ps', ['-p', String(pid), '-o', 'lstart='], { encoding: 'utf8', env: { PATH: '/bin:/usr/bin', TZ: 'UTC', LC_ALL: 'C' } }).stdout.trim();

// The skills line of the brief: skills installed for this user (CFG/skills/<name>/SKILL.md) and plugins in CFG's install record.
export const skill = (s, name) => {
  mkdirSync(join(s.cfg, 'skills', name), { recursive: true });
  writeFileSync(join(s.cfg, 'skills', name, 'SKILL.md'), `---\nname: ${name}\n---\n`);
};
export const plugins = (s, list) => {
  const record = {};
  for (const [id, skills] of Object.entries(list)) {
    const path = join(s.home, 'plugin-cache', id);
    for (const n of skills) {
      mkdirSync(join(path, 'skills', n), { recursive: true });
      writeFileSync(join(path, 'skills', n, 'SKILL.md'), `---\nname: ${n}\n---\n`);
    }
    mkdirSync(path, { recursive: true });
    record[id] = [{ scope: 'user', installPath: path }];
  }
  mkdirSync(join(s.cfg, 'plugins'), { recursive: true });
  writeFileSync(join(s.cfg, 'plugins', 'installed_plugins.json'), JSON.stringify({ version: 2, plugins: record }));
};
// onscope's role plugins installed for the user, added to the record: their recommend catalogs then count.
export const roles = (s, ...names) => {
  const file = join(s.cfg, 'plugins', 'installed_plugins.json');
  const record = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : { version: 2, plugins: {} };
  for (const n of names) record.plugins[`${n}@onscope`] = [{ scope: 'user', installPath: join(ROOT, 'plugins', n) }];
  mkdirSync(join(s.cfg, 'plugins'), { recursive: true });
  writeFileSync(file, JSON.stringify(record));
};
export const briefOf = (s, name) => {
  const res = start(s, name, ['--dry-run']);
  assert.equal(res.code, 0, res.stderr);
  return JSON.parse(res.stdout).brief;
};
export const fitLine = (brief) => brief.split('\n').find((l) => l.startsWith('**Skills that fit this repo:**'));

// From a master in Orca (TERM_PROGRAM Orca, 2026-11-25): the trust session opens in a new Orca tab under the repo in
// Orca's sidebar, the repo added to Orca first when Orca does not know it. The fake CLI runs as worker.mjs runs Orca's
// (env -i, PATH /usr/bin:/bin), so it is a /bin/sh script: it logs each call's argv (one per line, fields split by
// \x1f), knows the repo once `repo add` ran, and with `refuse` in bin/orca-mode fails every call as a stopped Orca does
// (`hang`: a terminal call outlasts a 1 s timeout).
export const FAKE_ORCA = `#!/bin/sh
d=$(dirname "$0")
for a; do printf '%s\\037' "$a"; done >> "$d/orca-calls.log"
printf '\\n' >> "$d/orca-calls.log"
if [ -f "$d/orca-mode" ] && grep -q hang "$d/orca-mode" && [ "$1" = terminal ]; then sleep 3; fi
if [ -f "$d/orca-mode" ] && grep -q refuse "$d/orca-mode"; then printf '{"ok":false,"error":{"code":"runtime_unavailable","message":"Orca is not running"}}\\n'; exit 1; fi
case "$1 $2" in
  "terminal create") if [ -f "$d/orca-known" ]; then printf '{"ok":true,"result":{"terminal":{"handle":"term_1"}}}\\n'; else printf '{"ok":false,"error":{"code":"selector_not_found","message":"No worktree matches"}}\\n'; exit 1; fi ;;
  "repo list") printf '{"ok":true,"result":{"repos":[]}}\\n' ;;
  "repo add") : > "$d/orca-known"; printf '{"ok":true,"result":{}}\\n' ;;
  *) printf '{"ok":true,"result":{}}\\n' ;;
esac
`;
export const withOrca = (s) => {
  writeFileSync(join(s.bin, 'orca'), FAKE_ORCA);
  chmodSync(join(s.bin, 'orca'), 0o755);
  return { ONSCOPE_ORCA_CLI: join(s.bin, 'orca'), TERM_PROGRAM: 'Orca', __CFBundleIdentifier: 'com.stablyai.orca' };
};
export const orcaCalls = (s) => (existsSync(join(s.bin, 'orca-calls.log')) ? readFileSync(join(s.bin, 'orca-calls.log'), 'utf8').trim().split('\n').filter(Boolean).map((l) => l.split('\x1f').slice(0, -1)) : []);

export const endedPid = () => Number(spawnSync(process.execPath, ['-e', 'process.stdout.write(String(process.pid))'], { encoding: 'utf8' }).stdout);

// 2026-11-06: a worker started with --thread of the master's umbrella thread took it over and overwrote its
// destination, so the master's Next was lost. The map's owner of a thread holds it as a worker does.
export const MAP = join(ROOT, 'skills', 'map', 'scripts', 'map.mjs');
export const map = (s, args) => {
  const res = spawnSync(process.execPath, [MAP, ...args], { env: s.env, cwd: s.cwd, encoding: 'utf8' });
  assert.equal(res.status, 0, res.stderr);
};
export const threadFile = (s, name) => join(s.data, 'domains', 'shop-demo', 'threads', `${name}.md`);
export const NO_THREAD = BASE.filter((a, i) => a !== '--thread' && BASE[i - 1] !== '--thread');
// A session file as Claude Code writes it (CFG/sessions/<pid>.json): the captured sample of its kind (tests/fixtures/real,
// so a refreshed sample reaches holderOf here too) at this pid, now (its procStart that pid's own start, as Claude Code writes it), then `over`. Each field `over` sets is one the
// test is about; the rest stay as captured (the interactive one's tmux, the bg one's peer name source).
// A bg one's jobId is its sessionId's first 8 characters, as in the sample.
export const realSession = (s, pid, over = {}) => s.session(pid, { ...(over.kind === 'bg' ? { ...bgSample, jobId: over.sessionId?.slice(0, 8) ?? bgSample.jobId } : interactiveSample), pid, cwd: s.cwd, startedAt: Date.now(), messagingSocketPath: `/tmp/cc-socks/${pid}.sock`, procStart: startOf(pid), ...over });

// --pending, --approve, --approved (owner 2026-11-16: the owner works over remote control and cannot press the pane or
// open a worker's session; an order given through the master is the owner's own). The master's transcript is
// CFG/projects/<folder>/master-sid.jsonl; a prompt as Claude Code 2.1.325 writes it (origin, promptSource).
export const PUSH_Q = '[อนุมัติ] push feat/refund and open the PR? [push | wait]';
export function approvals(s, { question = PUSH_Q } = {}) {
  assert.equal(run(s, ['--repo', s.repo, '--name', 'refund', ...NO_THREAD]).code, 0);
  const [w] = workers(s);
  mkdirSync(join(s.data, 'domains', 'shop-demo', 'threads'), { recursive: true });
  writeFileSync(threadFile(s, 'refund'), `---\nid: thread:refund\ndomain: shop-demo\nstatus: waiting\nowner: ${w.session}\nwaiting_on_owner: which region? [eu | us] ;; ${question}\n---\n# refund\n`);
  mkdirSync(join(s.data, 'queue'), { recursive: true });
  const req = { id: '1763300000000-4242', nonce: 'f'.repeat(32), tool: 'Bash', input: { command: 'git push -u origin feat/refund' }, cwd: w.worktree, session: w.session, worker: 'refund', created: new Date().toISOString(), expires: new Date(Date.now() + 600_000).toISOString() };
  writeFileSync(join(s.data, 'queue', `${req.id}.json`), JSON.stringify(req));
  const dir = join(s.cfg, 'projects', '-master-desk');
  mkdirSync(dir, { recursive: true });
  const transcript = join(dir, 'master-sid.jsonl');
  const say = (rows) => writeFileSync(transcript, rows.map((r) => JSON.stringify(r)).join('\n') + '\n');
  const reply = (text) => ({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text }] } });
  const prompt = (text, over = {}) => ({ type: 'user', message: { role: 'user', content: text }, origin: { kind: 'human' }, promptSource: 'typed', timestamp: new Date().toISOString(), ...over });
  const decision = () => (existsSync(join(s.data, 'queue', `${req.id}.decision`)) ? readFileSync(join(s.data, 'queue', `${req.id}.decision`), 'utf8') : null);
  const records = () => (existsSync(join(s.data, 'approvals.jsonl')) ? readFileSync(join(s.data, 'approvals.jsonl'), 'utf8').trim().split('\n').map(JSON.parse) : []);
  return { w, req, say, reply, prompt, decision, records, qid: /^refund (a-[0-9a-f]{8}) question \[อนุมัติ\]/m };
}

// #352: the owner's press in the master's own AskUserQuestion is the owner's yes, read the way scripts/safety-confirm.mjs
// confirmPressed reads a pressed safety answer (the shape of a real master transcript, 2026-11-19): Claude's tool_use
// with only the questions, then the result with permissionDecision source user_temporary and toolUseResult.answers.
export let presses = 0;
export function pressRows(question, answer, { decision = { decision: 'accept', source: 'user_temporary', grantScope: 'once', reasonCode: 'unknown' }, tool = 'AskUserQuestion', input, timestamp = new Date().toISOString(), labels = ['push (แนะนำ)', 'wait'] } = {}) {
  const id = `toolu_press${++presses}`;
  const questions = [{ question, header: 'Approve', multiSelect: false, options: labels.map((label) => ({ label, description: label })) }];
  return [
    { type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id, name: tool, input: input ?? { questions } }] } },
    { type: 'user', timestamp, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: `User has answered your questions: "${question}"="${answer}".` }] }, ...(decision ? { permissionDecision: decision } : {}), toolUseResult: { questions, answers: { [question]: answer }, annotations: {} } },
  ];
}
export const peerReady = () => ({ type: 'user', isMeta: true, origin: { kind: 'peer', from: 'uds:/tmp/cc-socks/1.sock' }, promptSource: 'system', message: { role: 'user', content: 'refund: ready, waits for [อนุมัติ] push. อนุมัติ' }, timestamp: new Date().toISOString() });

// #371: the issue's repro. The master labels the option in its own words ("Yes, run it" for the choice "run it"); a
// peer's message lands after the press. A label that holds the choice and only yes words beside it is that choice.
export const RUN_Q = '[อนุมัติ] run the migration on the test database? [run it | skip]';

// #371, second case: the worker reworded its question (a new id) while the owner pressed the old one. The press carries
// to the new id only when the master's own --pending run before it showed the old id as this worker's question (its
// text hashes to the id) with the same choice words, the old id waits no more, and the press is newer than every
// decision recorded for the worker; the new text, choices and what follows them included, differs only in spacing
// outside code spans, the last --pending run before the press (the command alone, as the skill writes it) listed the old
// id for this worker alone and had not shown the new id, and no worker asked anything between that run and the press;
// worker.mjs passes `reworded` (lib/approve.mjs pressedProof). The --pending result as a real master transcript has it
// (2026-11-19): the Bash tool_use, then toolUseResult.stdout and string content.
export const PENDING_W = '~/.claude/onscope/bin/worker.mjs';
export function pendingRows(stdout, command = `node ${PENDING_W} --pending`, timestamp = new Date().toISOString()) {
  const id = `toolu_pending${++presses}`;
  return [
    { type: 'assistant', timestamp, message: { role: 'assistant', content: [{ type: 'tool_use', id, name: 'Bash', input: { command } }] } },
    { type: 'user', timestamp: new Date().toISOString(), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: stdout }] }, toolUseResult: { stdout, stderr: '', interrupted: false, isImage: false, noOutputExpected: false } },
  ];
}

// #356: the owner's press in the master pane reaches the worker as a prompt in its own session (stop-then-wake: origin
// human, typed; or a running one's handover: an onscope plugin prompt with the pane's delivery record). --approved
// records it in approvals.jsonl, so the record agrees with what the owner did and the worker acts on a record only.
export function pressed(s, { question = PUSH_Q, askedAgo = 60_000, other = 'which region? [eu | us]' } = {}) {
  const a = approvals(s, { question });
  const asked = new Date(Date.now() - askedAgo).toISOString();
  // As map.mjs writes it: one stamp per question, in its order.
  const open = other === null ? [question] : [other, question];
  writeFileSync(threadFile(s, 'refund'), `---\nid: thread:refund\ndomain: shop-demo\nstatus: waiting\nowner: ${a.w.session}\nwaiting_on_owner: ${open.join(' ;; ')}\nwaiting_at: ${asked}\nwaiting_stamps: ${open.map(() => asked).join(' ;; ')}\nwaiting_stamps_at: ${asked}\n---\n# refund\n`);
  const dir = join(s.cfg, 'projects', '-w-demo-api--claude-worktrees-refund');
  mkdirSync(dir, { recursive: true });
  const own = (rows) => writeFileSync(join(dir, `${a.w.session}.jsonl`), rows.map((r) => JSON.stringify(r)).join('\n') + '\n');
  const id = a.qid.exec(run(s, ['--pending']).stdout)[1];
  return { ...a, own, id, asked };
}

// #295: the owner's merge order typed in the master chat before the worker asks is its yes, checked against the master's
// transcript; a later peer message does not hide it, and a peer's or Claude's text never is one.
export const MERGE_Q = '[อนุมัติ] squash-merge PR #3 into main? [merge เลย (แนะนำ) | not now]';
export const peerSays = (text) => ({ type: 'user', isMeta: true, origin: { kind: 'peer', from: 'uds:/tmp/cc-socks/1.sock' }, promptSource: 'system', message: { role: 'user', content: text }, timestamp: new Date().toISOString() });

// --role (0.4.0): a role plugin's connection points, read from its onscope-role.json (docs/formats.md, Role file).
export const QA_WEB = join(ROOT, 'plugins', 'qa');
export const rolePlugins = (s, record, settings) => {
  mkdirSync(join(s.cfg, 'plugins'), { recursive: true });
  writeFileSync(join(s.cfg, 'plugins', 'installed_plugins.json'), JSON.stringify({ version: 2, plugins: record }));
  if (settings) writeFileSync(join(s.cfg, 'settings.json'), JSON.stringify(settings));
};
export const qaWeb = (s, settings) => rolePlugins(s, { 'qa@onscope': [{ scope: 'user', installPath: QA_WEB, version: '0.1.0' }] }, settings);
// A role plugin of the test's own, with the given role file.
export const fakeRole = (s, id, file) => {
  const dir = join(s.home, 'plugin-cache', id);
  mkdirSync(join(dir, 'skills', 'probe'), { recursive: true });
  writeFileSync(join(dir, 'skills', 'probe', 'SKILL.md'), '---\nname: probe\n---\n');
  writeFileSync(join(dir, 'rules.md'), 'Probe rule: say PROBE-RULE.\n');
  writeFileSync(join(dir, 'onscope-role.json'), JSON.stringify(file));
  return { [id]: [{ scope: 'user', installPath: dir, version: '9.9.9' }] };
};
export const roleStart = (s, name, role, extra = []) => {
  const res = start(s, name, ['--role', role, '--dry-run', ...extra]);
  return { ...res, out: res.code === 0 ? JSON.parse(res.stdout) : null };
};
export const reEscape = (t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// #444: the master opened in cmux's local-tmux, where restart.mjs --self can respawn it.
export const tmuxEntry = (s, e) => writeFileSync(join(s.bin, 'tmux.json'), JSON.stringify({ count: 1, sessions: [{ session_name: 'onscope-master', ...e }], socket_path: '/nowhere/server.sock' }));
export const openMaster = (s, extra = [], env = {}) => run(s, ['--master-settings', '--open', ...extra], { ONSCOPE_MASTER: '', ...env });
// A fake tmux whose `list-panes` prints `panes` (the pane processes' pids, one a line), or exits 1 when it is null.
export const tmuxPanes = (s, panes) => {
  writeFileSync(join(s.bin, 'tmux'), `#!/bin/sh\ncase " $* " in *" list-panes "*) ${panes === null ? 'exit 1' : `printf '%s\\n' ${panes.join(' ')}`};; esac\nexit 0\n`);
  chmodSync(join(s.bin, 'tmux'), 0o755);
};

// #591: in a Claude Code desktop session the master is this session, recorded, and only in bypass permissions mode.
export const DESK_SID = '7a1b2c3d-0000-4000-8000-00000000d351';
export const deskEnv = (sid = DESK_SID) => ({ ONSCOPE_MASTER: '', ONSCOPE_CWD: '', CLAUDE_CODE_ENTRYPOINT: 'claude-desktop', CLAUDE_CODE_SESSION_ID: sid });
export const deskTranscript = (s, modes) => {
  mkdirSync(join(s.cfg, 'projects', 'desk'), { recursive: true });
  writeFileSync(join(s.cfg, 'projects', 'desk', `${DESK_SID}.jsonl`), modes.map((m) => JSON.stringify({ type: 'permission-mode', permissionMode: m, sessionId: DESK_SID })).join('\n') + '\n');
};

// #572: the master's words wait in the worker's inbox; what wakes the worker is only a nudge to read it.
export const inboxRows = (s, name) => {
  const f = join(s.data, 'inbox', `${name}.jsonl`);
  return existsSync(f) ? readFileSync(f, 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : [];
};
export const AS_WORKER = { ONSCOPE_MASTER: '' };
