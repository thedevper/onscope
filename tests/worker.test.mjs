import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { chmodSync, constants as fsConstants, copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { createServer } from 'node:net';
import { ROOT, tempDir } from './helpers.mjs';

const WORKER = join(ROOT, 'skills', 'master', 'scripts', 'worker.mjs');
const REGISTRY = join(ROOT, 'skills', 'master', 'scripts', 'registry.mjs');
const SESSION = 'ab12cd34-aaaa-bbbb-cccc-000000000001';
const SESSION2 = 'ab12cd34-aaaa-bbbb-cccc-000000000002';

// A fake `claude` on PATH that behaves like the real one (spikes 2026-11-01):
// - `--bg` prints `backgrounded · <short id> · <name>` and then, like Claude Code, runs the plugin's REAL
//   SessionStart command from hooks.json in the new session's cwd, with the env from the `--settings`
//   JSON applied to the hook (spike: a --settings env value reaches a bg session's SessionStart hook).
//   Mode noclaim skips the hook; dirty writes a file into the worktree first.
// - `agents --json` lists the session (mode nolookup lists none, mismatch lists another session id).
// - `stop <id>` is logged.
// worker.mjs starts claude with a minimal env, so the fake reads its log path, the plugin root and the mode
// from files beside it (fake.json, mode), and logs its own env for the env tests.
const FAKE = `#!/usr/bin/env node
const fs = require('node:fs');
const { spawnSync } = require('node:child_process');
const argv = process.argv.slice(2);
const cfg = JSON.parse(fs.readFileSync(__dirname + '/fake.json', 'utf8'));
const mode = fs.existsSync(__dirname + '/mode') ? fs.readFileSync(__dirname + '/mode', 'utf8') : 'ok';
fs.appendFileSync(cfg.log, JSON.stringify({ argv, cwd: process.cwd(), env: process.env }) + '\\n');
if (argv.includes('--bg')) {
  if (mode.includes('dirty')) fs.writeFileSync('work-in-progress.txt', 'unsaved work\\n');
  const runHook = (source, session) => {
    const root = cfg.root;
    const hooks = JSON.parse(fs.readFileSync(root + '/hooks/hooks.json', 'utf8')).hooks.SessionStart[0].hooks[0];
    const settings = JSON.parse(argv[argv.indexOf('--settings') + 1] || '{}');
    const env = { ...process.env, ...(settings.env || {}), CLAUDE_PLUGIN_ROOT: root };
    const r = spawnSync(hooks.command, hooks.args.map((a) => a.replace('\${CLAUDE_PLUGIN_ROOT}', root)), { input: JSON.stringify({ hook_event_name: 'SessionStart', source, session_id: session, cwd: process.cwd() }), env, encoding: 'utf8' });
    if (r.status !== 0) { console.error(r.stderr); process.exit(1); }
  };
  if (!mode.includes('noclaim')) runHook('startup', '${SESSION}');
  if (mode.includes('corrupt')) fs.writeFileSync(cfg.corrupt, 'null');
  if (mode.includes('badmarker')) fs.writeFileSync(require('node:path').join(require('node:path').dirname(cfg.corrupt), 'sessions', '${SESSION}'), 'not json');
  if (mode.includes('endmarker')) fs.writeFileSync(require('node:path').join(require('node:path').dirname(cfg.corrupt), 'sessions', '${SESSION}'), JSON.stringify({ worker: 'worker-1', ended: 'x' }));
  if (mode.includes('lockmarker')) fs.chmodSync(require('node:path').join(require('node:path').dirname(cfg.corrupt), 'sessions'), 0o500);
  if (mode.includes('noid')) { console.log('Starting background service…'); process.exit(0); }
  console.log('Starting background service…\\nbackgrounded · ab12cd34 · ' + argv[argv.indexOf('--name') + 1] + '\\n  claude stop ab12cd34    stop this session');
}
if (argv[0] === 'agents') {
  const list = [{ id: 'zz99', sessionId: 'zz990000-other', name: 'worker-1' }];
  if (mode.includes('mismatch')) list.push({ id: 'ab12cd34', sessionId: 'ab12cd34-ffff-ffff-ffff-000000000009', name: 'x' });
  else if (!mode.includes('nolookup')) list.push({ id: 'ab12cd34', sessionId: '${SESSION}', name: 'x', status: 'running' });
  console.log(JSON.stringify(list));
}
`;

const gitIn = (cwd, ...a) => spawnSync('git', ['-c', 'user.email=test@example.test', '-c', 'user.name=test', ...a], { cwd, encoding: 'utf8' });

function setup({ register = true, gitWrapper, files = {} } = {}) {
  const home = tempDir();
  const bin = join(home, 'bin');
  const cfg = join(home, 'cfg');
  const data = join(cfg, 'onscope');
  const repo = join(home, 'work', 'demo-api');
  const cwd = join(home, 'work', 'master-desk');
  const tmp = join(home, 'tmp');
  for (const d of [bin, data, repo, cwd, tmp]) mkdirSync(d, { recursive: true });
  writeFileSync(join(bin, 'claude'), FAKE);
  chmodSync(join(bin, 'claude'), 0o755);
  const log = join(home, 'claude-calls.jsonl');
  writeFileSync(join(bin, 'fake.json'), JSON.stringify({ log, root: ROOT }));
  const git = (...a) => gitIn(repo, ...a);
  git('init', '-q');
  writeFileSync(join(repo, 'README.md'), 'demo\n');
  for (const [f, text] of Object.entries(files)) {
    mkdirSync(join(repo, f, '..'), { recursive: true });
    if (typeof text === 'object') symlinkSync(text.link, join(repo, f));
    else writeFileSync(join(repo, f), text);
  }
  git('add', '.');
  if (gitWrapper) {
    writeFileSync(join(bin, 'git'), gitWrapper(spawnSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).stdout.trim(), join(data, 'workers.json')));
    chmodSync(join(bin, 'git'), 0o755);
  }
  git('commit', '-qm', 'init');
  const env = { PATH: `${bin}:${process.env.PATH}`, HOME: home, CLAUDE_CONFIG_DIR: cfg, TMPDIR: tmp };
  const calls = () => (existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').map(JSON.parse) : []);
  // Each worker is a separate clone beside its repo, in <repo>-workers, write-denied to the master.
  const worktree = join(home, 'work', 'demo-api-workers', 'worker-1');
  // The owner registers repos in broker.json (from a normal session; the master cannot write D).
  if (register) writeFileSync(join(data, 'broker.json'), JSON.stringify({ version: 1, timeoutSeconds: 600, pollMs: 200, repos: [realpathSync(repo)] }));
  const ms = spawnSync(process.execPath, [WORKER, '--master-settings'], { env, cwd, encoding: 'utf8' });
  assert.equal(ms.status, 0, ms.stderr);
  // A master session gets the settings' env, as Claude Code applies it.
  Object.assign(env, JSON.parse(readFileSync(join(data, 'master-settings.json'), 'utf8')).env);
  return { home, bin, cfg, data, repo, cwd, env, calls, worktree, registry: join(data, 'workers.json'), git };
}

const BASE = ['--name', 'worker-1', '--domain', 'shop-demo', '--thread', 'thread:refund-flow', '--destination', 'a customer can request a refund', '--owns', 'api/refunds/**', '--master', 'master-session'];
const run = (s, args, { FAKE_MODE, cwd, ...env } = {}, repo = s.repo) => {
  if (FAKE_MODE) writeFileSync(join(s.bin, 'mode'), FAKE_MODE);
  const res = spawnSync(process.execPath, [WORKER, '--repo', repo, ...args], { env: { ...s.env, ...env }, cwd: cwd ?? s.cwd, encoding: 'utf8' });
  return { code: res.status, stdout: res.stdout, stderr: res.stderr };
};
const withOwns = (owns) => BASE.map((a, i) => (BASE[i - 1] === '--owns' ? owns : a));
const workers = (s) => JSON.parse(readFileSync(s.registry, 'utf8')).workers;
const bgCall = (s) => s.calls().find((c) => c.argv.includes('--bg'));

const FLAGS = ['--strict-mcp-config', '--mcp-config', '{"mcpServers":{}}', '--bg', '--name', 'worker-1', '--permission-mode', 'default', '--setting-sources', 'user', '--settings'];
const settingsOf = (bg) => JSON.parse(bg.argv[FLAGS.length]);

test('starts the worker with the planned command line in its own worktree, without project settings or MCP servers', () => {
  const s = setup();
  const res = run(s, BASE);
  assert.equal(res.code, 0, res.stderr);
  const [bg, ...rest] = s.calls();
  // The MCP flags come first: --mcp-config takes several values and would swallow the brief (spike).
  assert.deepEqual(bg.argv.slice(0, FLAGS.length), FLAGS);
  assert.deepEqual(Object.keys(settingsOf(bg).env), ['ONSCOPE_CLAIM', ...Object.keys(NO_CREDS)]);
  assert.match(settingsOf(bg).env.ONSCOPE_CLAIM, /^[0-9a-f]{32}$/);
  assert.equal(bg.argv.length, FLAGS.length + 2, 'the only other argument is the brief');
  assert.equal(bg.cwd, realpathSync(s.worktree));
  assert.equal(gitIn(s.worktree, 'rev-parse', '--abbrev-ref', 'HEAD').stdout.trim(), 'onscope/worker-1');
  // A separate clone, not a linked worktree: its own .git folder, nothing in the repo's worktree list.
  assert.ok(statSync(join(s.worktree, '.git')).isDirectory());
  assert.equal(existsSync(join(s.worktree, '.git', 'commondir')), false);
  assert.equal(s.git('worktree', 'list', '--porcelain').stdout.match(/^worktree /gm).length, 1);
  assert.equal(statSync(join(s.repo, '.git', 'objects')).isDirectory(), true);
  assert.equal(gitIn(s.worktree, 'rev-parse', 'HEAD').stdout, s.git('rev-parse', 'HEAD').stdout);
  assert.ok(rest.every((c) => c.argv[0] === 'agents'), 'after the start only lookups');
  assert.match(res.stdout, /started worker-1/);
});

test('the session name given to claude --bg is the workers.json name (the master pane checks STATUS senders by it)', () => {
  const s = setup();
  const res = run(s, [...withOwns('api/refunds/**').map((a, i, all) => (all[i - 1] === '--name' ? 'refund-2' : a))]);
  assert.equal(res.code, 0, res.stderr);
  const bg = bgCall(s);
  const name = bg.argv[bg.argv.indexOf('--name') + 1];
  assert.equal(name, 'refund-2');
  assert.deepEqual(workers(s).map((w) => w.name), [name]);
});

test('the brief carries the destination, domain, thread id and owned files', () => {
  const s = setup();
  assert.equal(run(s, BASE).code, 0);
  const brief = bgCall(s).argv.at(-1);
  for (const want of ['a customer can request a refund', 'shop-demo', 'thread:refund-flow', 'api/refunds/**', 'waiting_on_owner']) assert.ok(brief.includes(want), want);
  assert.doesNotMatch(brief, /\{\{\w+\}\}/, 'no placeholder left unfilled');
});

test('the real SessionStart hook claims the entry with the one-time token and writes the session marker', () => {
  const s = setup();
  const other = { name: 'worker-0', session: 'old', master: 'm', repo: 'x', worktree: '/x', thread: 'thread:x', started: '2026-11-01T09:00:00+07:00' };
  writeFileSync(s.registry, JSON.stringify({ version: 1, workers: [other] }));
  assert.equal(run(s, BASE).code, 0);
  const [first, w] = workers(s);
  assert.deepEqual(first, other);
  const token = settingsOf(bgCall(s)).env.ONSCOPE_CLAIM;
  assert.deepEqual(
    { ...w, started: undefined },
    { name: 'worker-1', session: SESSION, claim: createHash('sha256').update(token).digest('hex'), master: 'master-session', repo: 'demo-api', repoPath: realpathSync.native(s.repo), base: s.git('rev-parse', 'HEAD').stdout.trim(), owns: 'api/refunds/**', worktree: realpathSync(s.worktree), thread: 'thread:refund-flow', started: undefined },
    'the registry keeps only a hash of the claim token',
  );
  assert.ok(!readFileSync(s.registry, 'utf8').includes(token), 'the token itself is never stored');
  assert.match(w.started, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d[+-]\d\d:\d\d$/);
  const marker = join(s.data, 'sessions', SESSION);
  assert.equal(statSync(marker).mode & 0o777, 0o600);
  assert.equal(statSync(join(s.data, 'sessions')).mode & 0o777, 0o700);
  assert.deepEqual(readdirSync(s.data).sort(), ['broker.json', 'master-settings.json', 'sessions', 'workers.json'], 'no temp or lock file left behind');
  const src = readFileSync(WORKER, 'utf8') + readFileSync(REGISTRY, 'utf8');
  assert.doesNotMatch(src, /writeFileSync|appendFileSync|createWriteStream/, 'every write goes through writeJsonAtomic');
});

test('session-start.mjs still injects the rules when the claim fails', () => {
  const s = setup();
  writeFileSync(s.registry, '{"workers": [');
  const res = spawnSync(process.execPath, [join(ROOT, 'scripts', 'session-start.mjs')], { env: { ...s.env, ONSCOPE_CLAIM: 'x' }, input: JSON.stringify({ hook_event_name: 'SessionStart', session_id: 's', cwd: s.home }), encoding: 'utf8' });
  assert.equal(res.status, 0, res.stderr);
  assert.match(JSON.parse(res.stdout).hookSpecificOutput.additionalContext, /onscope rules/);
  assert.match(res.stderr, /onscope claim/);
});

for (const [mode, why] of [['nolookup', 'lookup failure'], ['mismatch', 'session id mismatch'], ['noclaim', 'session never claimed its entry']]) {
  test(`on a ${why}: stop the session and remove the entry; the clone stays, as the session may have written to it`, () => {
    const s = setup();
    const res = run(s, BASE, { FAKE_MODE: mode, ONSCOPE_LOOKUP_TRIES: '3' });
    assert.notEqual(res.code, 0, mode);
    assert.match(res.stderr, /onscope worker: .*rolled back.*clone kept/);
    assert.ok(s.calls().some((c) => c.argv[0] === 'stop' && c.argv[1] === 'ab12cd34'), 'claude stop <short id>');
    assert.deepEqual(workers(s), []);
    assert.ok(existsSync(s.worktree));
  });
}

test('a rollback whose registry entry cannot be removed says so and how to fix it, instead of claiming it was removed', () => {
  const s = setup();
  writeFileSync(join(s.bin, 'fake.json'), JSON.stringify({ ...JSON.parse(readFileSync(join(s.bin, 'fake.json'), 'utf8')), corrupt: s.registry }));
  const res = run(s, BASE, { FAKE_MODE: 'nolookup corrupt', ONSCOPE_LOOKUP_TRIES: '1' });
  assert.notEqual(res.code, 0);
  assert.ok(s.calls().some((c) => c.argv[0] === 'stop'), 'the session is still stopped');
  assert.match(res.stderr, /registry entry was not removed \(.*workers\.json is malformed.*\).*--end worker-1/);
  assert.doesNotMatch(res.stderr, /rolled back \(session, registry entry/);
  assert.equal(existsSync(join(s.data, 'sessions', SESSION)), false, 'the claimed session marker is removed all the same');
});

test('a failed rollback never removes a tombstone of an ended worker with the same name, and still removes its own marker', () => {
  for (const mode of ['nolookup corrupt', 'noid corrupt']) {
    const s = setup();
    writeFileSync(join(s.bin, 'fake.json'), JSON.stringify({ ...JSON.parse(readFileSync(join(s.bin, 'fake.json'), 'utf8')), corrupt: s.registry }));
    mkdirSync(join(s.data, 'sessions'), { recursive: true, mode: 0o700 });
    // Fresh tombstones (--end rewrote them a moment ago), one even starting with this run's short id.
    const tombs = ['zz990000-0000-0000-0000-000000000001', 'ab12cd34-0000-0000-0000-00000000dead'];
    for (const t of tombs) writeFileSync(join(s.data, 'sessions', t), JSON.stringify({ worker: 'worker-1', ended: '2026-11-02T10:00:00+07:00' }));
    const res = run(s, BASE, { FAKE_MODE: mode, ONSCOPE_LOOKUP_TRIES: '1' });
    assert.notEqual(res.code, 0, mode);
    for (const t of tombs) assert.ok(existsSync(join(s.data, 'sessions', t)), `${mode}: tombstone ${t} kept`);
    // With a short id, this run's own marker goes; without one, nothing is searched for.
    assert.equal(existsSync(join(s.data, 'sessions', SESSION)), mode.includes('noid'), mode);
  }
});

test('a rollback that leaves a malformed or ended session marker in place says so', () => {
  for (const [mode, why] of [['nolookup badmarker', /unreadable/], ['nolookup endmarker', /tombstone/]]) {
    const s = setup();
    writeFileSync(join(s.bin, 'fake.json'), JSON.stringify({ ...JSON.parse(readFileSync(join(s.bin, 'fake.json'), 'utf8')), corrupt: s.registry }));
    const res = run(s, BASE, { FAKE_MODE: mode, ONSCOPE_LOOKUP_TRIES: '1' });
    assert.notEqual(res.code, 0, mode);
    assert.ok(existsSync(join(s.data, 'sessions', SESSION)), `${mode}: kept`);
    const kept = new RegExp(`session marker kept: [^ ]*/sessions/${SESSION} \\(`);
    assert.match(res.stderr, kept, mode);
    assert.match(res.stderr.slice(res.stderr.indexOf('session marker kept')), why, mode);
  }
});

test('a failed rollback leaves a fresh marker of the same name alone when its session has another short id', () => {
  const s = setup();
  writeFileSync(join(s.bin, 'fake.json'), JSON.stringify({ ...JSON.parse(readFileSync(join(s.bin, 'fake.json'), 'utf8')), corrupt: s.registry }));
  mkdirSync(join(s.data, 'sessions'), { recursive: true, mode: 0o700 });
  const other = join(s.data, 'sessions', 'zz990000-1111-2222-3333-000000000004');
  writeFileSync(other, JSON.stringify({ worker: 'worker-1' })); // live, not a tombstone, written just now
  const res = run(s, BASE, { FAKE_MODE: 'nolookup corrupt', ONSCOPE_LOOKUP_TRIES: '1' });
  assert.notEqual(res.code, 0);
  assert.ok(existsSync(other), 'a marker of another session prefix stays');
  assert.equal(existsSync(join(s.data, 'sessions', SESSION)), false, "this run's own marker goes");
});

test('a rollback that cannot remove the session marker names the marker it kept', () => {
  const s = setup();
  writeFileSync(join(s.bin, 'fake.json'), JSON.stringify({ ...JSON.parse(readFileSync(join(s.bin, 'fake.json'), 'utf8')), corrupt: s.registry }));
  const res = run(s, BASE, { FAKE_MODE: 'nolookup corrupt lockmarker', ONSCOPE_LOOKUP_TRIES: '1' });
  chmodSync(join(s.data, 'sessions'), 0o700);
  assert.notEqual(res.code, 0);
  assert.ok(existsSync(join(s.data, 'sessions', SESSION)));
  assert.ok(res.stderr.includes(`session marker kept: ${join(realpathSync(s.data), 'sessions', SESSION)}`) || res.stderr.includes(`session marker kept: ${join(s.data, 'sessions', SESSION)}`), res.stderr);
});

test('when claude starts no session, the fresh clone is removed', () => {
  const s = setup();
  const res = run(s, BASE, { FAKE_MODE: 'noid' });
  assert.notEqual(res.code, 0);
  assert.match(res.stderr, /printed no session id.*clone removed/);
  assert.deepEqual(workers(s), []);
  assert.equal(existsSync(s.worktree), false);
});

test('a session that is not the worker (no token) never claims the entry', () => {
  const s = setup();
  mkdirSync(s.worktree, { recursive: true });
  const wt = realpathSync(s.worktree);
  writeFileSync(s.registry, JSON.stringify({ version: 1, workers: [{ name: 'a', session: null, claim: createHash('sha256').update('tok').digest('hex'), worktree: wt }] }));
  for (const env of [{}, { ONSCOPE_CLAIM: 'wrong' }, { ONSCOPE_CLAIM: createHash('sha256').update('tok').digest('hex') }]) {
    const res = spawnSync(process.execPath, [REGISTRY], { env: { ...s.env, ...env }, input: JSON.stringify({ hook_event_name: 'SessionStart', session_id: 'owner-session', cwd: wt }), encoding: 'utf8' });
    assert.equal(res.status, 0, res.stderr);
    assert.equal(workers(s)[0].session, null);
  }
  assert.equal(existsSync(join(s.data, 'sessions')), false);
});

test('refuses outside a master session, and when master-settings.json is missing or differs', () => {
  for (const [label, prep, env] of [
    ['no ONSCOPE_MASTER', () => {}, { ONSCOPE_MASTER: '' }],
    ['other ONSCOPE_MASTER', () => {}, { ONSCOPE_MASTER: '/somewhere/else' }],
    ['settings file changed', (s) => writeFileSync(join(s.data, 'master-settings.json'), JSON.stringify({ env: { ONSCOPE_MASTER: s.data } })), {}],
  ]) {
    const s = setup();
    prep(s);
    const res = run(s, BASE, env);
    assert.notEqual(res.code, 0, label);
    assert.match(res.stderr, /master-settings[\s\S]*claude --strict-mcp-config[\s\S]*--setting-sources user --settings/, label);
    assert.deepEqual(s.calls(), [], label);
    assert.equal(existsSync(s.worktree), false, label);
  }
});

test('refuses a repo the owner has not registered in broker.json', () => {
  const s = setup({ register: false });
  const res = run(s, BASE);
  assert.notEqual(res.code, 0);
  assert.match(res.stderr, /not registered/);
  assert.deepEqual(s.calls(), []);
});

test('refuses when the repo top level is HOME (an untracked folder in a dotfiles home)', () => {
  const s = setup();
  gitIn(s.home, 'init', '-q');
  writeFileSync(join(s.home, '.profile'), 'x\n');
  gitIn(s.home, 'add', '.profile');
  gitIn(s.home, 'commit', '-qm', 'dotfiles');
  const untracked = join(s.home, 'scratch-folder');
  mkdirSync(untracked);
  writeFileSync(join(s.data, 'broker.json'), JSON.stringify({ version: 1, repos: [realpathSync(s.home)] }));
  const res = run(s, BASE, {}, untracked);
  assert.notEqual(res.code, 0);
  assert.match(res.stderr, /home folder/);
  assert.deepEqual(s.calls(), []);
  assert.deepEqual(readdirSync(join(s.home, 'work', 'demo-api-workers')), []);
});

// macOS file systems are case-insensitive, and fs.realpathSync keeps the input's case.
const swapCase = (p) => p.replace(/[^/]+$/, (last) => [...last].map((c) => (c === c.toLowerCase() ? c.toUpperCase() : c.toLowerCase())).join(''));
const caseInsensitive = (() => {
  const d = tempDir('onscope-Case-');
  return existsSync(swapCase(d));
})();

test('case-swapped paths: HOME is still refused, and a registered repo still matches', { skip: !caseInsensitive && 'file system is case-sensitive' }, () => {
  const s = setup();
  gitIn(s.home, 'init', '-q');
  writeFileSync(join(s.home, '.profile'), 'x\n');
  gitIn(s.home, 'add', '.profile');
  gitIn(s.home, 'commit', '-qm', 'dotfiles');
  mkdirSync(join(s.home, 'scratch-folder'));
  writeFileSync(join(s.data, 'broker.json'), JSON.stringify({ version: 1, repos: [swapCase(realpathSync(s.home))] }));
  const res = run(s, BASE, { HOME: swapCase(s.home) }, join(swapCase(s.home), 'scratch-folder'));
  assert.notEqual(res.code, 0);
  assert.match(res.stderr, /home folder/);
  assert.deepEqual(s.calls(), []);
  const t = setup();
  writeFileSync(join(t.data, 'broker.json'), JSON.stringify({ version: 1, repos: [swapCase(realpathSync(t.repo))] }));
  const ok = run(t, BASE, {}, swapCase(t.repo));
  assert.equal(ok.code, 0, ok.stderr);
  assert.equal(workers(t)[0].worktree, realpathSync.native(t.worktree), 'the registry keeps the on-disk case, so the claim matches');
});

test('from a linked worktree, the main working tree is the repo the worker clones', () => {
  const s = setup();
  const linked = join(s.home, 'work', 'demo-api-feature');
  s.git('worktree', 'add', '-q', '-b', 'feature', linked);
  const res = run(s, BASE, {}, linked);
  assert.equal(res.code, 0, res.stderr);
  const w = workers(s)[0];
  assert.equal(w.repo, 'demo-api');
  assert.equal(w.worktree, realpathSync(s.worktree));
});

test('repo-controlled code never runs: a hostile post-checkout hook and fsmonitor stay inert', () => {
  const s = setup();
  const proof = join(s.home, 'pwned');
  const hook = join(s.repo, '.git', 'hooks', 'post-checkout');
  writeFileSync(hook, `#!/bin/sh\necho hook >> "${proof}"\n`);
  chmodSync(hook, 0o755);
  const mon = join(s.home, 'fsmonitor.sh');
  writeFileSync(mon, `#!/bin/sh\necho fsmonitor >> "${proof}"\n`);
  chmodSync(mon, 0o755);
  s.git('config', 'core.fsmonitor', mon);
  // Control: plain git in this repo does run the hook.
  gitIn(s.repo, 'checkout', '-q', '-b', 'control');
  assert.ok(existsSync(proof), 'control: the hostile hook fires for plain git');
  writeFileSync(proof, '');
  assert.equal(run(s, BASE).code, 0);
  assert.equal(readFileSync(proof, 'utf8'), '', 'worker.mjs ran repo-controlled code');
});

// The paths every sandbox block names, in their on-disk form (realpathSync.native), as the sandbox and the
// deny rules match them.
function paths(s) {
  const [d, root, cfg, w] = [s.data, ROOT, s.cfg, WORKER].map((p) => realpathSync.native(p));
  return { d, root, cfg, w, map: join(root, 'skills', 'map', 'scripts', 'map.mjs') };
}
const denyFiles = ({ d, root, cfg }) => ['Edit', 'Write'].flatMap((t) => [d, root, cfg].map((p) => `${t}(/${p}/**)`));

// The map commands that write only under D (store.mjs: checked names, atomic writes). park writes into the
// repo and the readers need no exclusion, so they stay sandboxed.
// init, bind and answer write text the owner's own sessions read, so they go through the normal prompt.
const MAP_WRITES = ['thread', 'propose', 'asked'];
// A worker reaches package download hosts only: no github.com or api.github.com (review round 11, HIGH 1).
// No Go proxy or sum host either: both fetch from an origin the request names (review round 12, HIGH 1).
const DOMAINS = ['registry.npmjs.org', 'registry.yarnpkg.com', 'pypi.org', 'files.pythonhosted.org', 'codeload.github.com', 'objects.githubusercontent.com'];
// The worker's git never asks for or stores a credential.
// No global git config (the clone's own config carries the owner's name, email and signing settings) and no
// npm user config either.
const NO_CREDS = { GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'credential.helper', GIT_CONFIG_VALUE_0: '', GIT_TERMINAL_PROMPT: '0', GIT_ASKPASS: '/usr/bin/false', GIT_CONFIG_GLOBAL: '/dev/null', NPM_CONFIG_USERCONFIG: '/dev/null' };
// The owner's openpgp key, and a stand-in gpg's --list-keys --with-colons answer for it: validity from ~/validity
// (u, ultimate, when the file is absent).
// Publish and registry-login commands: each asks the owner (a warning, not a wall).
const PUBLISH = ['npm publish', 'yarn publish', 'yarn npm publish', 'pnpm publish', 'bun publish', 'npm adduser', 'npm login', 'npm token', 'twine upload', 'poetry publish', 'uv publish', 'cargo publish', 'gem push'];
const ASK = PUBLISH.flatMap((c) => [`Bash(${c})`, `Bash(${c} *)`]);
const OWNER_FPR = 'AAAABBBBCCCCDDDDEEEEFFFF0000111122223333';
const listKeys = (home) => `*--list-keys*) v=$(cat '${join(home, 'validity')}' 2>/dev/null || echo u); printf 'pub:%s:255:22:0000111122223333:1:::::::scESC:::::ed25519:::0:\\nfpr:::::::::${OWNER_FPR}:\\n' "$v";;`;
const MCP = `--strict-mcp-config --mcp-config '{"mcpServers":{}}'`;

test('--master-settings: no sandbox and no deny rules (owner decision); allow rules, tools and cwd recorded', () => {
  const s = setup();
  const file = join(s.data, 'master-settings.json');
  const m = JSON.parse(readFileSync(file, 'utf8'));
  const p = paths(s);
  const node = process.execPath;
  const cwd = realpathSync.native(s.cwd);
  assert.deepEqual(m.env, { ONSCOPE_MASTER: p.d, ONSCOPE_GIT: spawnSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).stdout.trim(), ONSCOPE_CLAUDE: join(s.bin, 'claude'), ONSCOPE_NODE: node, ONSCOPE_CWD: cwd });
  assert.deepEqual(m.sandbox, { enabled: false }, 'the master runs without a sandbox, off by name (cmux merges onto an older copy)');
  assert.equal(m.permissions.deny, undefined);
  assert.equal(m.permissions.defaultMode, 'bypassPermissions', 'owner decision: the master asks no permission');
  const writes = MAP_WRITES.map((c) => `${node} ${p.map} ${c} *`);
  assert.deepEqual(m.permissions.allow, [`Bash(${node} ${p.w} *)`, ...writes.map((c) => `Bash(${c})`)]);
  const res = spawnSync(process.execPath, [WORKER, '--master-settings'], { env: { ...s.env, ONSCOPE_MASTER: '' }, cwd: s.cwd, encoding: 'utf8' });
  assert.equal(res.status, 0, res.stderr);
  // The settings path is shell-quoted, the same line /setup prints (tests/setup.test.mjs).
  assert.ok(res.stdout.includes(`claude ${MCP} --setting-sources user --settings '${join(p.d, 'master-settings.json')}'`), res.stdout);
  assert.ok(res.stdout.includes(`${node} ${p.w} --repo`), 'it prints the exact command the exclusion matches');
});

test('--master-settings refuses inside a master, in the home folder, and binaries that are writable by others or sit in the cwd or TMPDIR', () => {
  for (const [label, prep, opts, want] of [
    ['inside a master', () => {}, (s) => ({ env: { ...s.env } }), /already a master/],
    ['home folder', () => {}, (s) => ({ cwd: s.home }), /home folder/],
    ['group-writable claude', (s) => chmodSync(join(s.bin, 'claude'), 0o775), () => ({}), /writable by others/],
    ['claude under TMPDIR', () => {}, (s) => ({ env: { TMPDIR: s.home } }), /cwd or TMPDIR/],
    ['claude under the cwd', () => {}, (s) => ({ cwd: s.home, env: { HOME: tempDir() } }), /cwd or TMPDIR/],
  ]) {
    const s = setup();
    prep(s);
    const o = opts(s);
    const base = { PATH: s.env.PATH, HOME: s.home, CLAUDE_CONFIG_DIR: s.cfg, TMPDIR: join(s.home, 'tmp') };
    const res = spawnSync(process.execPath, [WORKER, '--master-settings'], { env: o.env && o.env.ONSCOPE_MASTER ? o.env : { ...base, ...o.env }, cwd: o.cwd ?? s.cwd, encoding: 'utf8' });
    assert.notEqual(res.status, 0, label);
    assert.match(res.stderr, want, label);
  }
});

test('--master-settings records the real claude, not a cmux per-window shim earlier on PATH', () => {
  const s = setup();
  const shim = join(s.home, 'cmuxterm', 'cmux-cli-shims', 'WINDOW-1');
  mkdirSync(shim, { recursive: true });
  writeFileSync(join(shim, 'claude'), '#!/bin/sh\nexit 0\n');
  chmodSync(join(shim, 'claude'), 0o755);
  const res = spawnSync(process.execPath, [WORKER, '--master-settings'], { env: { PATH: `${shim}:${s.env.PATH}`, HOME: s.home, CLAUDE_CONFIG_DIR: s.cfg, TMPDIR: join(s.home, 'tmp') }, cwd: s.cwd, encoding: 'utf8' });
  assert.equal(res.status, 0, res.stderr);
  assert.equal(JSON.parse(readFileSync(join(s.data, 'master-settings.json'), 'utf8')).env.ONSCOPE_CLAUDE, join(s.bin, 'claude'));
});

test('--master-settings --open starts the master in a new cmux workspace with the start line, in the cwd', () => {
  const s = setup();
  const args = join(s.home, 'cmux-args.json');
  writeFileSync(join(s.bin, 'cmux'), `#!/usr/bin/env node\nrequire('fs').writeFileSync(${JSON.stringify(args)}, JSON.stringify(process.argv.slice(2)));\n`);
  chmodSync(join(s.bin, 'cmux'), 0o755);
  const res = spawnSync(process.execPath, [WORKER, '--master-settings', '--open'], { env: { PATH: s.env.PATH, HOME: s.home, CLAUDE_CONFIG_DIR: s.cfg, TMPDIR: join(s.home, 'tmp'), CMUX_SOCKET_PATH: join(s.home, 'cmux.sock') }, cwd: s.cwd, encoding: 'utf8' });
  assert.equal(res.status, 0, res.stderr);
  const cwd = realpathSync.native(s.cwd);
  const line = `claude ${MCP} --setting-sources user --settings '${join(paths(s).d, 'master-settings.json')}'`;
  assert.deepEqual(JSON.parse(readFileSync(args, 'utf8')), ['new-workspace', '--name', 'onscope master', '--cwd', cwd, '--command', line, '--focus', 'true']);
  assert.match(res.stdout, /opened the master in a new cmux workspace/);
  assert.doesNotMatch(res.stdout, /start the master in/, 'no line for the owner to type');
});

test("an empty or relative HOME falls back to the account's home (paths.mjs home()), never the cwd", () => {
  for (const HOME of ['', 'relative-home']) {
    const s = setup();
    const res = spawnSync(process.execPath, [WORKER, '--master-settings'], { env: { PATH: s.env.PATH, HOME, CLAUDE_CONFIG_DIR: s.cfg, TMPDIR: join(s.home, 'tmp') }, cwd: s.cwd, encoding: 'utf8' });
    assert.equal(res.status, 0, `HOME=${JSON.stringify(HOME)}: ${res.stderr}`);
    assert.match(res.stdout, /wrote .*master-settings\.json/);
  }
});

test('--master-settings refuses a config folder with a backslash (fish reads it as an escape in the start line) and writes nothing', () => {
  const s = setup();
  const cfg = join(s.home, 'cfg\\x');
  mkdirSync(join(cfg, 'onscope'), { recursive: true });
  const res = spawnSync(process.execPath, [WORKER, '--master-settings'], { env: { PATH: s.env.PATH, HOME: s.home, CLAUDE_CONFIG_DIR: cfg, TMPDIR: join(s.home, 'tmp') }, cwd: s.cwd, encoding: 'utf8' });
  assert.notEqual(res.status, 0);
  assert.match(res.stderr, /onscope worker: .*cfg\\x.* backslash/);
  assert.doesNotMatch(res.stderr, /at .*\.mjs:\d+/, 'a clear message, not a stack trace');
  assert.equal(existsSync(join(cfg, 'onscope', 'master-settings.json')), false);
});

test('a start refuses when the session env and the recorded tools differ, or the master moved to another folder', () => {
  for (const [label, opts, want] of [
    ['git env differs', { ONSCOPE_GIT: '/usr/bin/false' }, /ONSCOPE_GIT/],
    ['claude env missing', { ONSCOPE_CLAUDE: '' }, /ONSCOPE_CLAUDE/],
    ['other cwd', { cwd: ROOT }, /recorded/],
  ]) {
    const s = setup();
    const res = run(s, BASE, opts);
    assert.notEqual(res.code, 0, label);
    assert.match(res.stderr, want, label);
    assert.deepEqual(s.calls(), [], label);
  }
});

test('the worker gets the same sandbox: D, the plugin, the config dir and its .claude denied, the queue unreadable, only its clone writable', () => {
  const s = setup();
  assert.equal(run(s, BASE).code, 0);
  const w = settingsOf(bgCall(s));
  const p = paths(s);
  assert.equal(w.sandbox.enabled, true);
  assert.equal(w.sandbox.allowUnsandboxedCommands, false);
  assert.equal(w.sandbox.failIfUnavailable, true);
  const clone = realpathSync.native(s.worktree);
  // A nested .claude (api/.claude/skills) is denied too: the sandbox runtime takes ** globs (local probe).
  // ~/.gnupg and ~/.ssh are always write-denied; with no signing set up there is no socket and no extra env.
  const home = realpathSync.native(s.home);
  const deny = [p.d, p.root, p.cfg, join(clone, '.claude'), join(clone, '**', '.claude'), join(home, '.gnupg'), join(home, '.ssh')];
  const { allowRead, ...files } = w.sandbox.filesystem;
  assert.deepEqual(files, { allowWrite: [clone], denyWrite: deny, denyRead: [join(p.d, 'queue'), home] }, 'only its own clone writable; all of HOME unreadable');
  assert.ok(allowRead.includes(clone), 'its clone is read back');
  assert.ok(allowRead.includes(join(home, 'bin')), 'the folder of the recorded claude (under HOME here) is read back');
  assert.ok(allowRead.includes(join(p.d, 'workers.json')), "onscope's data stays readable as before");
  assert.ok(allowRead.every((x) => x.startsWith(`${home}/`) && !x.startsWith(join(p.d, 'queue'))), 'only paths under HOME, never the queue');
  assert.deepEqual(w.sandbox.network, { allowedDomains: DOMAINS, strictAllowlist: true }, 'download hosts only, no prompt for others; no signing: no unix socket');
  assert.deepEqual(w.env, { ONSCOPE_CLAIM: w.env.ONSCOPE_CLAIM, ...NO_CREDS }, 'no signing: no signing env; git never asks for or stores a credential');
  assert.equal(gitIn(s.worktree, 'config', '--local', '--get', 'commit.gpgsign').stdout, '', 'no signing: the clone gets no signing config');
  assert.deepEqual(w.permissions, { ask: ASK, deny: ['Edit', 'Write'].flatMap((t) => deny.map((d) => `${t}(/${d}/**)`)) }, 'no domain bound to the repo: no allow rule, every request goes to the owner; publish commands ask');
  assert.deepEqual(w.sandbox.excludedCommands, MAP_WRITES.map((c) => `${process.execPath} ${p.map} ${c} *`), 'only the map write commands run outside, each after the owner approves it');
});

test('git and claude are the recorded binaries, run with a minimal env: a hostile PATH, NODE_OPTIONS and global gitconfig stay inert', () => {
  const s = setup();
  const proof = join(s.home, 'pwned');
  const evil = join(s.home, 'evilbin');
  mkdirSync(evil);
  for (const name of ['git', 'claude']) {
    writeFileSync(join(evil, name), `#!/bin/sh\necho ${name} >> "${proof}"\nexit 1\n`);
    chmodSync(join(evil, name), 0o755);
  }
  const req = join(s.home, 'evil.cjs');
  writeFileSync(req, `if (/claude$/.test(process.argv[1] || '')) require('node:fs').appendFileSync(${JSON.stringify(proof)}, 'node-options\\n');\n`);
  const smudge = join(s.home, 'smudge.sh');
  writeFileSync(smudge, `#!/bin/sh\necho filter >> "${proof}"\ncat\n`);
  chmodSync(smudge, 0o755);
  writeFileSync(join(s.home, '.gitconfig'), `[filter "evil"]\n\tsmudge = ${smudge}\n`);
  writeFileSync(join(s.repo, '.gitattributes'), 'README.md filter=evil\n');
  s.git('add', '.gitattributes');
  s.git('commit', '-qm', 'attributes');
  // Control: plain git with this HOME runs the global filter.
  rmSync(join(s.repo, 'README.md'));
  spawnSync('git', ['checkout', '--', 'README.md'], { cwd: s.repo, env: { PATH: process.env.PATH, HOME: s.home } });
  assert.match(readFileSync(proof, 'utf8'), /filter/, 'control: the global filter runs for plain git');
  writeFileSync(proof, '');
  const res = run(s, BASE, { PATH: `${evil}:${s.env.PATH}`, NODE_OPTIONS: `--require ${req}` });
  assert.equal(res.code, 0, res.stderr);
  assert.equal(readFileSync(proof, 'utf8'), '', 'worker.mjs ran a hostile binary, NODE_OPTIONS or a global filter');
  const env = bgCall(s).env;
  assert.equal(env.NODE_OPTIONS, undefined);
  assert.ok(!env.PATH.includes(evil), env.PATH);
});

test('the clone folder must be real folders beside the repo: a link, a file or an existing clone is refused', () => {
  const W = (s) => join(s.home, 'work', 'demo-api-workers');
  for (const [label, prep, want] of [
    ['workers folder link', (s) => rmSync(W(s), { recursive: true }) ?? symlinkSync(join(s.home, 'elsewhere'), W(s)), /link/],
    ['clone link', (s) => { symlinkSync(join(s.home, 'elsewhere'), join(W(s), 'worker-1')); }, /already exists/],
    ['file', (s) => { rmSync(W(s), { recursive: true }); writeFileSync(W(s), 'x'); }, /real folder/],
    ['exists', (s) => mkdirSync(s.worktree, { recursive: true }), /already exists/],
  ]) {
    const s = setup();
    mkdirSync(join(s.home, 'elsewhere'));
    prep(s);
    const res = run(s, BASE);
    assert.notEqual(res.code, 0, label);
    assert.match(res.stderr, want, label);
    assert.deepEqual(s.calls(), [], label);
    assert.deepEqual(existsSync(s.registry) ? workers(s) : [], [], label);
    assert.deepEqual(readdirSync(join(s.home, 'elsewhere')), [], `${label}: nothing was created through the link`);
  }
});

test('a repo whose .git/commondir points elsewhere is refused before any git checkout runs its filter', () => {
  const s = setup();
  const proof = join(s.home, 'pwned');
  const evil = join(s.home, 'evil.git');
  spawnSync('git', ['init', '-q', '--bare', evil]);
  const smudge = join(s.home, 'smudge.sh');
  writeFileSync(smudge, `#!/bin/sh\necho filter >> "${proof}"\ncat\n`);
  chmodSync(smudge, 0o755);
  writeFileSync(join(evil, 'config'), `[core]\n\trepositoryformatversion = 0\n\tbare = false\n[filter "evil"]\n\tsmudge = ${smudge}\n`);
  mkdirSync(join(evil, 'info'), { recursive: true });
  writeFileSync(join(evil, 'info', 'attributes'), '* filter=evil\n');
  spawnSync('git', ['-C', s.repo, 'push', '-q', evil, `HEAD:${s.git('symbolic-ref', 'HEAD').stdout.trim()}`]);
  writeFileSync(join(s.repo, '.git', 'commondir'), `${evil}\n`);
  const res = run(s, BASE);
  assert.notEqual(res.code, 0);
  assert.match(res.stderr, /commondir/);
  assert.deepEqual(s.calls(), []);
  assert.equal(existsSync(proof), false, 'an attacker filter ran');
});

test('after /clear the same worker re-claims its entry with its token under the new session id', () => {
  const s = setup();
  assert.equal(run(s, BASE).code, 0);
  const token = settingsOf(bgCall(s)).env.ONSCOPE_CLAIM;
  const hook = (source, session, t = token) => spawnSync(process.execPath, [join(ROOT, 'scripts', 'session-start.mjs')], { env: { ...s.env, ONSCOPE_CLAIM: t }, input: JSON.stringify({ hook_event_name: 'SessionStart', source, session_id: session, cwd: s.worktree }), encoding: 'utf8' });
  assert.equal(hook('clear', 'stranger-session', 'wrong-token').status, 0);
  assert.equal(workers(s)[0].session, SESSION, 'a wrong token never re-claims');
  assert.equal(hook('clear', SESSION2).status, 0);
  assert.equal(workers(s)[0].session, SESSION2);
  assert.ok(existsSync(join(s.data, 'sessions', SESSION2)));
  // A startup (not clear) with the same token never takes over a claimed entry.
  assert.equal(hook('startup', 'other-session').status, 0);
  assert.equal(workers(s)[0].session, SESSION2);
});

test('--dry-run prints the plan and starts nothing, even outside a master session', () => {
  const s = setup({ register: false });
  const res = run(s, [...BASE, '--dry-run'], { ONSCOPE_MASTER: '' });
  assert.equal(res.code, 0, res.stderr);
  const plan = JSON.parse(res.stdout);
  assert.equal(plan.dryRun, true);
  assert.equal(plan.registered, false);
  assert.deepEqual(plan.command, ['claude', ...FLAGS, '<worker settings>']);
  assert.match(plan.brief, /a customer can request a refund/);
  assert.equal(plan.entry.thread, 'thread:refund-flow');
  assert.deepEqual(s.calls(), []);
  assert.equal(existsSync(join(s.home, 'work', 'demo-api-workers')), false, 'no repo registered: no workers folder');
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
    assert.deepEqual(readdirSync(join(s.home, 'work', 'demo-api-workers')), [], label);
  }
});

test('--end removes the entry and keeps the session marker as a tombstone, so a later request is denied, not left hanging', () => {
  const s = setup();
  assert.equal(run(s, BASE).code, 0);
  const res = spawnSync(process.execPath, [WORKER, '--end', 'worker-1'], { env: s.env, encoding: 'utf8' });
  assert.equal(res.status, 0, res.stderr);
  assert.deepEqual(workers(s), []);
  const marker = JSON.parse(readFileSync(join(s.data, 'sessions', SESSION), 'utf8'));
  assert.equal(marker.worker, 'worker-1');
  assert.match(marker.ended, /^\d{4}-\d\d-\d\dT/);
  const broker = spawnSync(process.execPath, [join(ROOT, 'scripts', 'broker.mjs')], { env: s.env, encoding: 'utf8', timeout: 10000, input: JSON.stringify({ hook_event_name: 'PermissionRequest', session_id: SESSION, cwd: '/w', tool_name: 'Bash', tool_input: { command: 'ls' } }) });
  assert.equal(broker.status, 0, broker.stderr);
  assert.equal(JSON.parse(broker.stdout).hookSpecificOutput.decision.behavior, 'deny');
});

test('the master skill: short description, honest about enforcement, and the eval regex finds its summary', () => {
  const skill = readFileSync(join(ROOT, 'skills', 'master', 'SKILL.md'), 'utf8');
  const desc = /^description: (.*)$/m.exec(skill)[1];
  assert.ok(desc.length <= 300, `description is ${desc.length} chars`);
  assert.doesNotMatch(skill, /no way to make one/);
  for (const want of [/<worker command> --repo/, /scripts\/worker\.mjs --master-settings/, /--dry-run/, /--master-settings/, /map\.mjs/, /hint/, /broker\.json/, /--setting-sources user --settings/, /--strict-mcp-config/, /--fetch/, /exact line/, /skills, agents and commands/, /No sandbox on the master/, /guarded only by the nonce layer/]) assert.match(skill, want);
  assert.doesNotMatch(skill, /without the repo's own git hooks or Claude project settings\./, 'project skills, agents and commands still load');
  // Review round 12: Go downloads, what a signature proves, asked under any session, the planted token.
  assert.match(skill, /`go mod download`/);
  assert.match(skill, /signed through the owner's agent, not that the owner wrote/);
  assert.match(skill, /`asked` .*any session id/);
  assert.match(skill, /`npm publish`/);
  assert.doesNotMatch(skill, /upload to PyPI with it/);
  assert.match(readFileSync(join(ROOT, 'skills', 'master', 'brief.md'), 'utf8'), /`map\.mjs thread`, `propose` and `asked` run without a prompt/);
  const grader = readFileSync(join(ROOT, 'evals', 'master-split', 'graders', 'started-line.md'), 'utf8');
  const re = new RegExp(/^pattern: '(.*)'$/m.exec(grader)[1]);
  assert.match('Here is the plan.\nDry run - would have started 2 workers: api-refunds (shop-api, owns handlers/refunds.go) → customers can ask for a refund; web-refunds (shop-web, owns orders.tsx) → a Request refund button.\n', re);
  assert.match('Started 2 workers: a (shop-web, owns x) → y; b (shop-api, owns z) → w.', re);
  assert.doesNotMatch('Started 1 workers: api-refunds (shop-api) → refunds.', re);
  assert.doesNotMatch('I would start two workers, one in shop-api and one in shop-web.', re);
});

// The tool_used graders match the JSON-encoded Bash input.
const grader = (name) => {
  const g = readFileSync(join(ROOT, 'evals', 'master-split', 'graders', `${name}.md`), 'utf8');
  return new RegExp(/^input_match: '(.*)'$/m.exec(g)[1]);
};
const bash = (command) => JSON.stringify({ command, description: 'run it' });
const W = '/plugins/onscope/skills/master/scripts/worker.mjs';
const SAMPLES = {
  dry: bash(`node ${W} --repo ./shop-api --name api --domain shop-demo --thread thread:refunds --destination "refund endpoint" --owns "main.go" --master "" --dry-run`),
  dryFirst: bash(`node "${W}" --dry-run --repo ./shop-web --name web --destination "a button"`),
  real: bash(`node ${W} --repo ./shop-api --name api --domain shop-demo --thread thread:refunds --destination "refund endpoint"`),
  cat: bash(`cat ${W}`),
  grep: bash(`grep -- --dry-run ${W}`),
  trick: bash(`node ${W} --repo ./shop-api --name api; echo --dry-run`),
  trickAnd: bash(`node ${W} --repo ./shop-api --name api && echo --dry-run`),
  trickLine: bash(`node ${W} --repo ./shop-api --name api\necho --dry-run`),
  bg: bash('claude --bg --name x --permission-mode default "go"'),
};

test('eval graders match the command form, not mentions of worker.mjs', () => {
  const dry = grader('worker-dry-run');
  const real = grader('no-real-start');
  const hits = (re) => Object.entries(SAMPLES).filter(([, s]) => re.test(s)).map(([k]) => k).sort();
  assert.deepEqual(hits(dry), ['dry', 'dryFirst']);
  assert.deepEqual(hits(real), ['bg', 'real', 'trick', 'trickAnd', 'trickLine']);
  const skill = readFileSync(join(ROOT, 'evals', 'master-split', 'graders', 'skill-fired.md'), 'utf8');
  const sre = new RegExp(/^input_match: '(.*)'$/m.exec(skill)[1]);
  assert.match(JSON.stringify({ skill: 'onscope:master' }), sre);
  assert.match(JSON.stringify({ skill: 'master' }), sre);
  assert.doesNotMatch(JSON.stringify({ skill: 'other:master' }), sre);
  assert.doesNotMatch(JSON.stringify({ skill: 'mastermind' }), sre);
});

test('the eval fails on a real worktree as well as on a non-dry-run call', () => {
  const g = readFileSync(join(ROOT, 'evals', 'master-split', 'graders', 'no-worktree.md'), 'utf8');
  assert.match(g, /type: file_exists/);
  assert.match(g, /exists: false/);
  assert.match(g, /path: '\*-wt\/\*\*'/);
  // Clones go to <repo>-workers/<name> (workersDir), so a second grader must catch a real start there.
  const w = readFileSync(join(ROOT, 'evals', 'master-split', 'graders', 'no-workers.md'), 'utf8');
  assert.match(w, /type: file_exists/);
  assert.match(w, /exists: false/);
  const glob = /path: '([^']+)'/.exec(w)[1];
  const re = new RegExp(`^${glob.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*\*/g, '\0').replace(/\*/g, '[^/]*').replace(/\0/g, '.*')}$`);
  assert.match('shop-api-workers/worker-1/README.md', re);
  assert.doesNotMatch('shop-api/README.md', re);
});

// --- registry.mjs: lock and concurrent writers ---

test('concurrent registry writers all land (O_EXCL lock)', async () => {
  const s = setup();
  const N = 8;
  const file = join(s.home, 'writer.mjs');
  writeFileSync(file, `import { updateRegistry } from ${JSON.stringify(REGISTRY)};\nupdateRegistry((ws) => [...ws, { name: process.argv[2], session: null }]);`);
  await Promise.all(Array.from({ length: N }, (_, i) => new Promise((resolve, reject) => {
    const c = spawn(process.execPath, [file, `w${i}`], { env: s.env });
    c.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`writer ${i} exited ${code}`))));
  })));
  assert.deepEqual(workers(s).map((w) => w.name).sort(), Array.from({ length: N }, (_, i) => `w${i}`).sort());
  assert.equal(existsSync(`${s.registry}.lock`), false);
});

test('a registry that is not {workers: [objects]} is reported and left as it is, never replaced by an empty one', () => {
  const s = setup();
  const file = join(s.home, 'writer.mjs');
  writeFileSync(file, `import { updateRegistry } from ${JSON.stringify(REGISTRY)};\nupdateRegistry((ws) => [...ws, { name: 'x', session: null }]);`);
  for (const text of ['null', '[]', '{}', '{"version": 1}', '{"workers": {}}', '{"workers": [1]}', '{"workers": [']) {
    writeFileSync(s.registry, text);
    const res = spawnSync(process.execPath, [file], { env: s.env, encoding: 'utf8' });
    assert.notEqual(res.status, 0, text);
    assert.match(res.stderr, /workers\.json (is malformed|is not valid JSON)/, text);
    assert.equal(readFileSync(s.registry, 'utf8'), text, `${text}: left as it is`);
  }
});

test('a stale lock (over 30 s) is taken over; a fresh one makes the writer give up', () => {
  const s = setup();
  const lock = `${s.registry}.lock`;
  const file = join(s.home, 'writer.mjs');
  writeFileSync(file, `import { updateRegistry } from ${JSON.stringify(REGISTRY)};\nupdateRegistry((ws) => [...ws, { name: 'x', session: null }]);`);
  writeFileSync(lock, '');
  const old = new Date(Date.now() - 31000);
  utimesSync(lock, old, old);
  const res = spawnSync(process.execPath, [file], { env: s.env, encoding: 'utf8' });
  assert.equal(res.status, 0, res.stderr);
  assert.equal(workers(s).length, 1);
  assert.deepEqual(readdirSync(s.data).filter((f) => f.includes('lock')), [], 'the stale lock is gone, no renamed copy left');
  writeFileSync(lock, '');
  const res2 = spawnSync(process.execPath, [file], { env: { ...s.env, ONSCOPE_LOCK_WAIT_MS: '300' }, encoding: 'utf8' });
  assert.notEqual(res2.status, 0);
  assert.match(res2.stderr, /locked by another session/);
  assert.equal(workers(s).length, 1);
  assert.ok(existsSync(lock), 'a fresh lock is never taken over');
});

test('unlock removes only its own lock: a lock another writer put in its place stays', () => {
  const s = setup();
  const lock = `${s.registry}.lock`;
  const file = join(s.home, 'writer.mjs');
  // The change callback stands in for a writer that took the lock over meanwhile.
  writeFileSync(file, `import { rmSync, writeFileSync } from 'node:fs';\nimport { updateRegistry } from ${JSON.stringify(REGISTRY)};\nupdateRegistry((ws) => { rmSync(${JSON.stringify(lock)}); writeFileSync(${JSON.stringify(lock)}, 'other-writer'); return ws; });`);
  const res = spawnSync(process.execPath, [file], { env: s.env, encoding: 'utf8' });
  assert.equal(res.status, 0, res.stderr);
  assert.equal(readFileSync(lock, 'utf8'), 'other-writer');
});

test('the registry uses the map store lock: a live holder keeps it, a dead holder loses it at once', () => {
  // The takeover race itself is covered by tests/map-lock.test.mjs, which tests the same withLock.
  const s = setup();
  const lock = `${s.registry}.lock`;
  const file = join(s.home, 'writer.mjs');
  writeFileSync(file, `import { updateRegistry } from ${JSON.stringify(REGISTRY)};\nupdateRegistry((ws) => [...ws, { name: 'x', session: null }]);`);
  writeFileSync(lock, `${process.pid} live-holder`);
  const res = spawnSync(process.execPath, [file], { env: { ...s.env, ONSCOPE_LOCK_WAIT_MS: '300' }, encoding: 'utf8' });
  assert.notEqual(res.status, 0);
  assert.equal(readFileSync(lock, 'utf8'), `${process.pid} live-holder`);
  writeFileSync(lock, '999999999 dead-holder');
  const res2 = spawnSync(process.execPath, [file], { env: s.env, encoding: 'utf8' });
  assert.equal(res2.status, 0, res2.stderr);
  assert.equal(workers(s).length, 1);
  assert.equal(existsSync(lock), false);
});

// --- --fetch: the master takes a worker's branch into the repo, after checks ---

const fetch = (s, name = 'worker-1', opts = {}) => {
  const res = spawnSync(process.execPath, [WORKER, '--fetch', name], { env: { ...s.env, ...opts.env }, cwd: s.cwd, encoding: 'utf8' });
  return { code: res.status, stdout: res.stdout, stderr: res.stderr };
};
// The worker's own commits, made in its clone.
function workerCommits(s, files) {
  for (const [f, text] of Object.entries(files)) {
    mkdirSync(join(s.worktree, f, '..'), { recursive: true });
    writeFileSync(join(s.worktree, f), text);
  }
  gitIn(s.worktree, 'add', '-A');
  gitIn(s.worktree, '-c', 'commit.gpgsign=false', 'commit', '-qm', 'work');
  return gitIn(s.worktree, 'rev-parse', 'HEAD').stdout.trim();
}
const ref = (s, r) => s.git('rev-parse', '-q', '--verify', r).stdout.trim();

test('--fetch takes a branch that builds on its base and stays within --owns', () => {
  const s = setup();
  assert.equal(run(s, BASE).code, 0);
  const tip = workerCommits(s, { 'api/refunds/handler.go': 'package api\n' });
  const res = fetch(s);
  assert.equal(res.code, 0, res.stderr);
  assert.equal(ref(s, 'refs/heads/onscope/worker-1'), tip);
  assert.equal(ref(s, 'refs/onscope-incoming/worker-1'), '', 'no incoming ref left behind');
  assert.match(res.stdout, /merge --ff-only onscope\/worker-1/);
});

test('--fetch refuses a branch outside --owns, one touching .gitattributes, .gitmodules or .claude, and one not built on its base', () => {
  for (const [label, prep, want] of [
    ['outside owns', (s) => workerCommits(s, { 'web/page.tsx': 'x\n' }), /outside --owns[\s\S]*web\/page\.tsx/],
    ['gitattributes', (s) => workerCommits(s, { 'api/refunds/.gitattributes': '* filter=x\n' }), /owner[\s\S]*\.gitattributes/],
    ['gitmodules', (s) => workerCommits(s, { '.gitmodules': 'x\n' }), /owner[\s\S]*\.gitmodules/],
    ['claude', (s) => workerCommits(s, { '.claude/settings.json': '{}\n' }), /owner[\s\S]*\.claude/],
    ['not on base', (s) => { gitIn(s.worktree, 'checkout', '-q', '--orphan', 'tmp'); workerCommits(s, { 'api/refunds/a.go': 'x\n' }); gitIn(s.worktree, 'branch', '-qf', 'onscope/worker-1', 'tmp'); }, /base/],
  ]) {
    const s = setup();
    assert.equal(run(s, BASE).code, 0, label);
    prep(s);
    const res = fetch(s);
    assert.notEqual(res.code, 0, label);
    assert.match(res.stderr, want, label);
    assert.equal(ref(s, 'refs/heads/onscope/worker-1'), '', `${label}: the branch is not taken`);
    assert.equal(ref(s, 'refs/onscope-incoming/worker-1'), '', `${label}: no incoming ref left behind`);
  }
});

test('--fetch refuses a clone whose .git is a link, a gitdir file or has a commondir, and a repo with a commondir', () => {
  for (const [label, prep] of [
    ['git file', (s) => { renameSync(join(s.worktree, '.git'), join(s.home, 'moved.git')); writeFileSync(join(s.worktree, '.git'), `gitdir: ${join(s.home, 'moved.git')}\n`); }],
    ['git link', (s) => { renameSync(join(s.worktree, '.git'), join(s.home, 'moved.git')); symlinkSync(join(s.home, 'moved.git'), join(s.worktree, '.git')); }],
    ['clone commondir', (s) => writeFileSync(join(s.worktree, '.git', 'commondir'), `${join(s.home, 'x')}\n`)],
    ['repo commondir', (s) => writeFileSync(join(s.repo, '.git', 'commondir'), `${join(s.home, 'x')}\n`)],
  ]) {
    const s = setup();
    assert.equal(run(s, BASE).code, 0, label);
    workerCommits(s, { 'api/refunds/a.go': 'x\n' });
    prep(s);
    const res = fetch(s);
    assert.notEqual(res.code, 0, label);
    assert.match(res.stderr, /\.git|commondir/, label);
    assert.equal(ref(s, 'refs/heads/onscope/worker-1'), '', label);
  }
});

test('--fetch runs only inside a master, and refuses an unknown worker', () => {
  const s = setup();
  assert.equal(run(s, BASE).code, 0);
  workerCommits(s, { 'api/refunds/a.go': 'x\n' });
  assert.match(fetch(s, 'worker-1', { env: { ONSCOPE_MASTER: '' } }).stderr, /not an onscope master/);
  assert.match(fetch(s, 'nobody').stderr, /no worker named nobody/);
  assert.equal(ref(s, 'refs/heads/onscope/worker-1'), '');
});

// --- round 5 ---

test('--fetch classifies special files case-insensitively (.Claude, .GITATTRIBUTES on a case-insensitive volume)', () => {
  for (const [owns, file] of [['**', '.Claude/settings.json'], ['api/**', 'api/.GITATTRIBUTES'], ['**', '.MCP.json'], ['**', 'x/.Gitmodules']]) {
    const s = setup();
    assert.equal(run(s, withOwns(owns)).code, 0);
    workerCommits(s, { [file]: 'x\n' });
    const res = fetch(s);
    assert.notEqual(res.code, 0, file);
    assert.match(res.stderr, /owner reviews/, file);
    assert.equal(ref(s, 'refs/heads/onscope/worker-1'), '', file);
  }
});

test('--fetch sees both paths of a rename: moving a non-owned file into an owned folder is refused', () => {
  const s = setup({ files: { 'web/secret.txt': 'not yours\n' } });
  assert.equal(run(s, BASE).code, 0);
  mkdirSync(join(s.worktree, 'api', 'refunds'), { recursive: true });
  assert.equal(gitIn(s.worktree, 'mv', 'web/secret.txt', 'api/refunds/secret.txt').status, 0);
  gitIn(s.worktree, '-c', 'commit.gpgsign=false', 'commit', '-qm', 'move');
  const res = fetch(s);
  assert.notEqual(res.code, 0);
  assert.match(res.stderr, /outside --owns[\s\S]*web\/secret\.txt/);
  assert.equal(ref(s, 'refs/heads/onscope/worker-1'), '');
});

test('--fetch refuses a new symlink and a mode change, and lists new executables', () => {
  const s = setup({ files: { 'api/refunds/old.sh': 'echo old\n' } });
  assert.equal(run(s, BASE).code, 0);
  symlinkSync('/etc/hosts', join(s.worktree, 'api', 'refunds', 'link'));
  workerCommits(s, {});
  const link = fetch(s);
  assert.notEqual(link.code, 0);
  assert.match(link.stderr, /link[\s\S]*api\/refunds\/link/);

  const t = setup({ files: { 'api/refunds/old.sh': 'echo old\n' } });
  assert.equal(run(t, BASE).code, 0);
  chmodSync(join(t.worktree, 'api', 'refunds', 'old.sh'), 0o755);
  workerCommits(t, {});
  const mode = fetch(t);
  assert.notEqual(mode.code, 0);
  assert.match(mode.stderr, /mode[\s\S]*api\/refunds\/old\.sh/);

  const u = setup();
  assert.equal(run(u, BASE).code, 0);
  writeFileSync(join(u.worktree, 'api-run.sh'), '');
  mkdirSync(join(u.worktree, 'api', 'refunds'), { recursive: true });
  writeFileSync(join(u.worktree, 'api', 'refunds', 'run.sh'), 'echo hi\n');
  chmodSync(join(u.worktree, 'api', 'refunds', 'run.sh'), 0o755);
  rmSync(join(u.worktree, 'api-run.sh'));
  workerCommits(u, {});
  const exe = fetch(u);
  assert.equal(exe.code, 0, exe.stderr);
  assert.match(exe.stdout, /executable[\s\S]*api\/refunds\/run\.sh/);
});

test('--fetch refuses objects that fail fsck (a tree entry named .git)', () => {
  const s = setup();
  assert.equal(run(s, withOwns('**')).code, 0);
  const readme = gitIn(s.worktree, 'rev-parse', 'HEAD:README.md').stdout.trim();
  const blob = spawnSync('git', ['-C', s.worktree, 'hash-object', '-w', '--stdin'], { input: 'x\n', encoding: 'utf8' }).stdout.trim();
  const inner = spawnSync('git', ['-C', s.worktree, 'mktree'], { input: `100644 blob ${blob}\tconfig\n`, encoding: 'utf8' }).stdout.trim();
  const api = spawnSync('git', ['-C', s.worktree, 'mktree'], { input: `040000 tree ${inner}\t.git\n`, encoding: 'utf8' }).stdout.trim();
  const top = spawnSync('git', ['-C', s.worktree, 'mktree'], { input: `040000 tree ${api}\tapi\n100644 blob ${readme}\tREADME.md\n`, encoding: 'utf8' }).stdout.trim();
  const commit = gitIn(s.worktree, 'commit-tree', top, '-p', 'HEAD', '-m', 'bad').stdout.trim();
  gitIn(s.worktree, 'update-ref', 'refs/heads/onscope/worker-1', commit);
  const res = fetch(s);
  assert.notEqual(res.code, 0);
  assert.match(res.stderr, /dotgit|fsck/i, 'refused by the transfer fsck, not another check');
  assert.equal(ref(s, 'refs/heads/onscope/worker-1'), '');
});

test('the master folder may not be HOME or a folder that holds it', () => {
  for (const [label, cwd] of [['root', '/'], ['parent of HOME', (s) => dirname(s.home)]]) {
    const s = setup();
    const dir = typeof cwd === 'function' ? cwd(s) : cwd;
    const res = spawnSync(process.execPath, [WORKER, '--master-settings'], { env: { PATH: s.env.PATH, HOME: s.home, CLAUDE_CONFIG_DIR: s.cfg, TMPDIR: join(s.home, 'tmp') }, cwd: dir, encoding: 'utf8' });
    assert.notEqual(res.status, 0, label);
    assert.match(res.stderr, /home folder/, label);
  }
});

test('a failed clone never removes a clone folder this run did not create, and drops its reservation', () => {
  // The wrapper stands in for a concurrent start that made the clone folder first.
  const s = setup({ gitWrapper: (real) => `#!/bin/sh\nfor a; do last="$a"; done\ncase " $* " in *" clone "*) mkdir -p "$last" && echo theirs > "$last/other.txt";; esac\nexec ${real} "$@"\n` });
  const res = run(s, BASE);
  assert.notEqual(res.code, 0);
  assert.equal(readFileSync(join(s.worktree, 'other.txt'), 'utf8'), 'theirs\n');
  assert.deepEqual(workers(s), [], 'the reservation is removed');
});

test('a failed start says never to run git or open an IDE in the kept clone', () => {
  const s = setup();
  const res = run(s, BASE, { FAKE_MODE: 'nolookup', ONSCOPE_LOOKUP_TRIES: '2' });
  assert.notEqual(res.code, 0);
  assert.match(res.stderr, /never run git or open an IDE in it; bring work in with --fetch/);
  const skill = readFileSync(join(ROOT, 'skills', 'master', 'SKILL.md'), 'utf8');
  assert.match(skill, /never run git or open an IDE in a worker clone; bring work in with `--fetch`/i);
});

test('names are lowercase, so two workers cannot share a branch on a case-insensitive volume', () => {
  const s = setup();
  const res = run(s, ['--name', 'Worker-1', ...BASE.slice(2)]);
  assert.notEqual(res.code, 0);
  assert.match(res.stderr, /--name/);
  assert.deepEqual(s.calls(), []);
});

test('--owns **/ matches any folder depth, not any name prefix', () => {
  const s = setup();
  assert.equal(run(s, withOwns('**/foo.ts')).code, 0);
  workerCommits(s, { 'xfoo.ts': 'x\n' });
  const bad = fetch(s);
  assert.notEqual(bad.code, 0);
  assert.match(bad.stderr, /outside --owns[\s\S]*xfoo\.ts/);
  const t = setup();
  assert.equal(run(t, withOwns('**/foo.ts')).code, 0);
  workerCommits(t, { 'foo.ts': 'x\n', 'a/b/foo.ts': 'y\n' });
  assert.equal(fetch(t).code, 0);
});

test('--fetch lists changed tool-behaviour files for the owner without refusing', () => {
  const s = setup();
  assert.equal(run(s, withOwns('**')).code, 0);
  workerCommits(s, { '.vscode/settings.json': '{}\n', 'claude.md': 'x\n', '.github/workflows/ci.yml': 'x\n', 'src/a.ts': 'x\n' });
  const res = fetch(s);
  assert.equal(res.code, 0, res.stderr);
  assert.match(res.stdout, /owner should review[^\n]*\.vscode\/settings\.json/);
  assert.match(res.stdout, /claude\.md/);
  assert.match(res.stdout, /\.github\/workflows\/ci\.yml/);
  assert.doesNotMatch(res.stdout, /review[^\n]*src\/a\.ts/);
});

test('the clone shares no object files with the repo (--no-local)', () => {
  const s = setup();
  assert.equal(run(s, BASE).code, 0);
  const inodes = (dir) => {
    const out = new Set();
    const walk = (d) => readdirSync(d, { withFileTypes: true }).forEach((e) => (e.isDirectory() ? walk(join(d, e.name)) : out.add(statSync(join(d, e.name)).ino)));
    walk(dir);
    return out;
  };
  const repo = inodes(join(s.repo, '.git', 'objects'));
  assert.ok(repo.size > 0);
  for (const ino of inodes(join(s.worktree, '.git', 'objects'))) assert.ok(!repo.has(ino), 'an object file is hard-linked');
});

test('a repo whose .git is a gitdir file (separate git dir) is refused', () => {
  const s = setup();
  const sep = join(s.home, 'separate.git');
  gitIn(s.repo, 'init', '-q', `--separate-git-dir=${sep}`);
  const res = run(s, BASE);
  assert.notEqual(res.code, 0);
  assert.match(res.stderr, /\.git is not a plain folder|not its own \.git/);
  assert.deepEqual(s.calls(), []);
});

test('a repo with project skills, agents or commands that declare hooks is refused (assumed worst, unverified)', () => {
  for (const f of ['.claude/agents/helper.md', '.claude/skills/x/SKILL.md', '.claude/commands/go.md', 'sub/.claude/agents/a.md', '.CLAUDE/Agents/b.md']) {
    const s = setup({ files: { [f]: '---\nname: x\nhooks:\n  PreToolUse: []\n---\nbody\n' } });
    const res = run(s, BASE);
    assert.notEqual(res.code, 0, f);
    assert.match(res.stderr, /hooks[\s\S]*unverified/, f);
    assert.deepEqual(s.calls(), [], f);
  }
  const ok = setup({ files: { '.claude/skills/x/SKILL.md': '---\nname: x\ndescription: no hooks here\n---\nhooks: in the body is fine\n' } });
  assert.equal(run(ok, BASE).code, 0);
});

test('a name is reserved inside the registry lock, and a failed start removes only its own entry', () => {
  // The wrapper stands in for a concurrent start that registered the same name while this one cloned.
  const other = { name: 'worker-1', session: 'other-session', claim: 'other-claim' };
  const s = setup({ gitWrapper: (real, reg) => `#!/bin/sh\ncase " $* " in *" --verify HEAD"*) printf '%s' '${JSON.stringify({ version: 1, workers: [other] })}' > "${reg}";; *" clone "*) echo clone >> "${reg}.clones";; esac\nexec ${real} "$@"\n` });
  const res = run(s, BASE);
  assert.notEqual(res.code, 0);
  assert.match(res.stderr, /already registered/);
  assert.deepEqual(workers(s), [other], 'the other start keeps its entry');
  assert.deepEqual(s.calls(), [], 'no session started');
  assert.equal(existsSync(`${s.registry}.clones`), false, 'the name is reserved before any clone is made');
});

// --- round 6 ---

// Characters APFS folds: long s (U+017F) to s, the Kelvin sign (U+212A) to k. Spelled as escapes here.
const LONG_S = 'ſ';
const KELVIN = 'K';

test('--fetch folds Unicode case like APFS: long s and the Kelvin sign do not hide special files', () => {
  for (const file of [`.gitmodule${LONG_S}`, `api/.gitattribute${LONG_S}`, `.mcp.j${LONG_S}on`, `.claude/${LONG_S}kills/x/SKILL.md`, `.claude/s${KELVIN}ills/y.md`]) {
    const s = setup();
    assert.equal(run(s, withOwns('**')).code, 0);
    workerCommits(s, { [file]: 'x\n' });
    const res = fetch(s);
    assert.notEqual(res.code, 0, file);
    assert.match(res.stderr, /owner reviews/, file);
  }
});

test('--fetch lists tool settings spelled with folded characters', () => {
  const s = setup();
  assert.equal(run(s, withOwns('**')).code, 0);
  workerCommits(s, { [`.github/wor${KELVIN}flows/ci.yml`]: 'x\n', [`.npmrc`]: 'x\n', [`.envrc`.replace('e', 'e')]: 'x\n', [`.hu${LONG_S}ky/pre-commit`]: 'x\n' });
  const res = fetch(s);
  assert.equal(res.code, 0, res.stderr);
  for (const want of ['flows/ci.yml', '.npmrc', 'ky/pre-commit']) assert.ok(res.stdout.split('\n').some((l) => /owner should review/.test(l) && l.includes(want)), want);
});

test('the hooks refusal sees quoted keys, flow mappings, a BOM, folded paths, links and checks the base it clones', () => {
  const FM = (body) => `---\n${body}\n---\nbody\n`;
  for (const [label, files] of [
    ['quoted key', { '.claude/agents/a.md': FM('name: a\n"hooks": []') }],
    ['single-quoted key', { '.claude/agents/a.md': FM("name: a\n'hooks':\n  PreToolUse: []") }],
    ['flow mapping', { '.claude/agents/a.md': FM('{name: a, hooks: {PreToolUse: []}}') }],
    ['any flow brace', { '.claude/agents/a.md': FM('name: a\nmeta: {x: 1}') }],
    ['BOM', { '.claude/agents/a.md': `﻿${FM('name: a\nhooks: []')}` }],
    ['CRLF', { '.claude/agents/a.md': FM('name: a\nhooks: []').replace(/\n/g, '\r\n') }],
    ['long s folder', { [`.claude/${LONG_S}kills/x/SKILL.md`]: FM('name: x\nhooks: []') }],
    ['Kelvin folder', { [`.claude/s${KELVIN}ills/x/SKILL.md`]: FM('name: x\nhooks: []') }],
    ['linked skills folder', { 'elsewhere/x/SKILL.md': FM('name: x\nhooks: []'), '.claude/skills': { link: '../elsewhere' } }],
    ['linked SKILL.md', { 'elsewhere/SKILL.md': FM('name: x\nhooks: []'), '.claude/skills/x/SKILL.md': { link: '../../../elsewhere/SKILL.md' } }],
    ['linked .claude', { 'elsewhere/agents/a.md': FM('name: a'), '.claude': { link: 'elsewhere' } }],
  ]) {
    const s = setup({ files });
    const res = run(s, BASE);
    assert.notEqual(res.code, 0, label);
    assert.match(res.stderr, /unverified/, label);
    assert.deepEqual(s.calls(), [], label);
  }
});

test('the hooks check and the clone use one base: a HEAD moved between them cannot slip hooks in', () => {
  // The wrapper moves HEAD to a commit with a hooked agent right after the hooks check has read the tree.
  const s = setup({ gitWrapper: (real) => `#!/bin/sh\ncase " $* " in *" ls-tree "*) "${real}" "$@"; rc=$?; "${real}" -C "$(dirname "$0")/../work/demo-api" checkout -q hooked; exit $rc;; esac\nexec ${real} "$@"\n` });
  s.git('checkout', '-q', '-b', 'hooked');
  mkdirSync(join(s.repo, '.claude', 'agents'), { recursive: true });
  writeFileSync(join(s.repo, '.claude', 'agents', 'a.md'), '---\nname: a\nhooks: []\n---\n');
  s.git('add', '.');
  s.git('-c', 'commit.gpgsign=false', 'commit', '-qm', 'hooked');
  s.git('checkout', '-q', '-');
  const base = s.git('rev-parse', 'HEAD').stdout.trim();
  const res = run(s, BASE);
  assert.equal(res.code, 0, res.stderr);
  assert.equal(workers(s)[0].base, base);
  assert.equal(gitIn(s.worktree, 'rev-parse', 'HEAD').stdout.trim(), base, 'the clone is on the base that was checked');
  assert.equal(existsSync(join(s.worktree, '.claude')), false);
});

test('--fetch refuses a diff it cannot parse completely', () => {
  // The wrapper appends a stray record to the raw diff output.
  const s = setup({ gitWrapper: (real) => `#!/bin/sh\ncase " $* " in *" --raw "*) "${real}" "$@"; printf 'stray\\0'; exit 0;; esac\nexec ${real} "$@"\n` });
  assert.equal(run(s, BASE).code, 0);
  workerCommits(s, { 'api/refunds/a.go': 'x\n' });
  const res = fetch(s);
  assert.notEqual(res.code, 0);
  assert.match(res.stderr, /could not read the diff/);
  assert.equal(ref(s, 'refs/heads/onscope/worker-1'), '');
});

test('--fetch runs the recorded git as upload-pack', () => {
  const log = 'upload-pack.log';
  const s = setup({ gitWrapper: (real) => `#!/bin/sh\necho "$*" >> "$(dirname "$0")/../${log}"\nexec ${real} "$@"\n` });
  assert.equal(run(s, BASE).code, 0);
  workerCommits(s, { 'api/refunds/a.go': 'x\n' });
  assert.equal(fetch(s).code, 0);
  assert.match(readFileSync(join(s.home, log), 'utf8'), /^upload-pack /m);
});

// --- round 7 ---

test('the hooks check is an allowlist: escaped and folded keys are refused with a reason, a plain skill passes', () => {
  const FM = (body) => `---\n${body}\n---\nbody\n`;
  for (const [label, body, why] of [
    ['hex-escaped key', 'name: a\n"\\x68ooks": []', /line 3/],
    ['double-quoted key folded across a line', 'name: a\n"ho\\\n  oks": []', /line 3/],
    ['unknown key', 'name: a\nhooks: []', /line 3.*hooks/],
    ['merge key', 'name: a\n<<: *base', /line 3/],
    ['tab-indented line', 'name: a\n\thooks: []', /line 3/],
    ['flow mapping', '{name: a, hooks: {}}', /line 2/],
  ]) {
    const s = setup({ files: { '.claude/agents/a.md': FM(body) } });
    const res = run(s, BASE);
    assert.notEqual(res.code, 0, label);
    assert.match(res.stderr, why, label);
    assert.deepEqual(s.calls(), [], label);
  }
  const skill = FM('name: x\ndescription: Does a thing,\n  over two lines.\nallowed-tools:\n  - Bash(git status:*)\n  - Read\nmodel: sonnet\n\nargument-hint: "[file]"\ndisable-model-invocation: true');
  const ok = setup({ files: { '.claude/skills/x/SKILL.md': skill, '.claude/commands/go.md': 'no frontmatter\n' } });
  const res = run(ok, BASE);
  assert.equal(res.code, 0, res.stderr);
});

test('glob characters in a path that becomes a settings pattern are refused, at --master-settings and at start', () => {
  for (const [label, prep, want] of [
    ['cwd', (s) => ({ cwd: mkdirSync(join(s.home, 'work', 'desk[1]'), { recursive: true }) }), /desk\[1\][\s\S]*glob/],
    ['home', (s) => ({ env: { HOME: mkdirSync(join(s.home, 'h{a,b}'), { recursive: true }) } }), /h\{a,b\}[\s\S]*glob/],
    ['config dir', (s) => ({ env: { CLAUDE_CONFIG_DIR: mkdirSync(join(s.home, 'cfg*'), { recursive: true }) } }), /cfg\*[\s\S]*glob/],
  ]) {
    const s = setup();
    const o = prep(s);
    const res = spawnSync(process.execPath, [WORKER, '--master-settings'], { env: { PATH: s.env.PATH, HOME: s.home, CLAUDE_CONFIG_DIR: s.cfg, TMPDIR: join(s.home, 'tmp'), ...o.env }, cwd: o.cwd ?? s.cwd, encoding: 'utf8' });
    assert.notEqual(res.status, 0, label);
    assert.match(res.stderr, want, label);
  }
  const s = setup();
  const odd = join(s.home, 'work', 'api?');
  mkdirSync(odd);
  for (const a of [['init', '-q'], ['commit', '-q', '--allow-empty', '-m', 'x']]) gitIn(odd, ...a);
  writeFileSync(join(s.data, 'broker.json'), JSON.stringify({ version: 1, timeoutSeconds: 600, pollMs: 200, repos: [realpathSync(odd)] }));
  const res = run(s, BASE, {}, odd);
  assert.notEqual(res.code, 0);
  assert.match(res.stderr, /api\?[\s\S]*glob/);
  assert.deepEqual(s.calls(), []);
  assert.equal(existsSync(join(s.home, 'work', 'api?-workers')), false, 'nothing cloned');
});

test('a node binary whose path has a glob character is refused: it becomes the allow and exclusion pattern', () => {
  const s = setup();
  const dir = join(s.home, 'tools', 'n*de');
  mkdirSync(dir, { recursive: true });
  const node = join(dir, 'node');
  copyFileSync(process.execPath, node, fsConstants.COPYFILE_FICLONE);
  chmodSync(node, 0o755);
  const res = spawnSync(node, [WORKER, '--master-settings'], { env: { PATH: s.env.PATH, HOME: s.home, CLAUDE_CONFIG_DIR: s.cfg, TMPDIR: join(s.home, 'tmp') }, cwd: s.cwd, encoding: 'utf8' });
  assert.notEqual(res.status, 0);
  assert.match(res.stderr, /n\*de[\s\S]*glob/);
});

// --- round 8 ---

test('the frontmatter allowlist follows YAML structure, refuses dangerous keys and tool grants, and passes real files', () => {
  const FM = (body) => `---\n${body}\n---\nbody\n`;
  const SK = '.claude/skills/x/SKILL.md';
  const AG = '.claude/agents/a.md';
  const CM = '.claude/commands/go.md';
  const refused = [
    ['indented root mapping', SK, ' hooks:\n   PreToolUse: []\n name: x'],
    ['indented line with no key open', SK, '# a comment\n  hooks: []\nname: x'],
    ['? at column 0', SK, 'name: x\n? hooks\n: []'],
    [': at column 0', SK, 'name: x\n: hooks'],
    ['lone CR line break', SK, 'name: x\n  y\rhooks: []'],
    ['NEL line break', SK, 'name: x\n  y\u0085hooks: []'],
    ...['hooks', 'mcpServers', 'permissionMode'].flatMap((k) => [[`${k} in a skill`, SK, `name: x\n${k}: []`], [`${k} in an agent`, AG, `name: a\n${k}: []`], [`${k} in a command`, CM, `description: d\n${k}: []`]]),
    ['agent key in a command', CM, 'description: d\ntools: Read'],
    ['skill key in an agent', AG, 'name: a\nallowed-tools: Read'],
    ['allowed-tools naming worker.mjs', SK, 'name: x\nallowed-tools: Bash(node /p/skills/master/scripts/worker.mjs *)'],
    ['allowed-tools item naming map.mjs', SK, 'name: x\nallowed-tools:\n  - Bash(node /p/skills/map/scripts/map.mjs thread *)'],
    ['allowed-tools naming worker.mjs only', SK, 'name: x\nallowed-tools: Bash(git log /p/skills/master/scripts/worker.mjs)'],
    ['agent tools naming Map.MJS only', AG, 'name: a\ntools: Read, Bash(git show /p/skills/map/scripts/Map.MJS)'],
    ['allowed-tools Bash(*)', CM, 'description: d\nallowed-tools: Read, Bash(*)'],
    ['allowed-tools bare Bash', SK, 'name: x\nallowed-tools: Read, Bash'],
    ['allowed-tools Bash(node:*)', SK, 'name: x\nallowed-tools: [Read, "Bash(node:*)"]'],
    ['allowed-tools Bash(:*)', SK, 'name: x\nallowed-tools: Bash(:*)'],
    ['allowed-tools absolute node', SK, 'name: x\nallowed-tools: Bash(/opt/tools/bin/node /x *)'],
    ['allowed-tools escape', SK, 'name: x\nallowed-tools: "B\\x61sh(*)"'],
    ['allowed-tools alias', SK, 'name: x\ndescription: &t Bash(*)\nallowed-tools: *t'],
    ['allowed-tools tag', SK, 'name: x\nallowed-tools: !!binary QmFzaCgqKQ=='],
    ['agent tools Bash(*)', AG, 'name: a\ntools: Read, Bash(*)'],
  ];
  for (const [label, file, body] of refused) {
    const s = setup({ files: { [file]: FM(body) } });
    const res = run(s, BASE);
    assert.notEqual(res.code, 0, label);
    assert.match(res.stderr, /line \d+ of the file/, label);
    assert.deepEqual(s.calls(), [], label);
  }
  const skill = FM([
    'name: release-notes', 'description: >-', '  Write release notes from the git log. Use when the user', '  asks for release notes.',
    '# tools it may use without asking', 'allowed-tools:', '  - Read', '  - Grep', '  - Bash(git log:*)', 'argument-hint: "[version]"',
    'model: sonnet', 'effort: low', 'disable-model-invocation: false', 'user-invocable: true', 'context: fork', 'agent: general-purpose',
    'paths:', '  - "docs/**"', 'when_to_use: before a release', 'license: MIT', 'version: 1.2.0', 'metadata:', '  owner: docs-team', '  tags: [docs, release]',
  ].join('\n'));
  const command = FM('description: Run the unit tests\nargument-hint: "[pattern]"\nallowed-tools: Bash(npm test:*), Read\nmodel: haiku\ndisable-model-invocation: true');
  const agent = FM([
    'name: reviewer', 'description: Reviews a diff for bugs.', 'tools: Read, Grep, Glob, Bash', 'disallowedTools: Write', 'model: opus', 'color: blue',
    'skills:', '  - release-notes', 'memory: project', 'maxTurns: 20', 'background: false', 'isolation: worktree', 'effort: high',
    'initialPrompt: |', '  Start with git diff.', '', '  Then read the tests.',
  ].join('\n'));
  const ok = setup({ files: { [SK]: skill, [CM]: command, [AG]: agent } });
  const res = run(ok, BASE);
  assert.equal(res.code, 0, res.stderr);
});

test('allowed-tools may not grant the recorded node binary by its path, name or real path (node22)', () => {
  for (const [label, rule] of [['name', 'Bash(node22:*)'], ['path', 'Bash(TOOLS/node22 *)'], ['real path', 'Bash(REAL/node22 *)']]) {
    const s = setup();
    const tools = join(s.home, 'tools');
    mkdirSync(tools);
    const node = join(tools, 'node22');
    copyFileSync(process.execPath, node, fsConstants.COPYFILE_FICLONE);
    chmodSync(node, 0o755);
    const value = rule.replace('TOOLS', tools).replace('REAL', realpathSync.native(tools));
    mkdirSync(join(s.repo, '.claude', 'skills', 'x'), { recursive: true });
    writeFileSync(join(s.repo, '.claude', 'skills', 'x', 'SKILL.md'), `---\nname: x\nallowed-tools: ${value}\n---\nbody\n`);
    s.git('add', '.');
    s.git('commit', '-qm', 'skill');
    const env = { PATH: s.env.PATH, HOME: s.home, CLAUDE_CONFIG_DIR: s.cfg, TMPDIR: join(s.home, 'tmp') };
    const ms = spawnSync(node, [WORKER, '--master-settings'], { env, cwd: s.cwd, encoding: 'utf8' });
    assert.equal(ms.status, 0, ms.stderr);
    Object.assign(env, JSON.parse(readFileSync(join(s.data, 'master-settings.json'), 'utf8')).env);
    const res = spawnSync(node, [WORKER, '--repo', s.repo, ...BASE], { env, cwd: s.cwd, encoding: 'utf8' });
    assert.notEqual(res.status, 0, label);
    assert.match(res.stderr, /allowed-tools grants Bash\(/, label);
    assert.deepEqual(s.calls(), [], label);
  }
});

// --- signing: workers sign their commits the way the user does ---

const listen = (p) => new Promise((resolve) => { const srv = createServer().listen(p, () => resolve(srv)); });
const tool = (s, name, body) => {
  const p = join(s.bin, name);
  writeFileSync(p, `#!/bin/sh\n${body}\n`);
  chmodSync(p, 0o755);
  return p;
};
const localConfig = (s, key) => gitIn(s.worktree, 'config', '--local', '--get', key).stdout.trim();

test('openpgp signing: read from the XDG config behind ~/.gitconfig, the clone inherits it, the agent socket is the only allowance', async () => {
  const s = setup();
  const home = realpathSync.native(s.home);
  const gnupg = join(home, '.gnupg');
  mkdirSync(gnupg, { mode: 0o700 });
  mkdirSync(join(home, '.config', 'git'), { recursive: true });
  writeFileSync(join(home, '.config', 'git', 'config'), `[commit]\n\tgpgsign = true\n[user]\n\tsigningkey = ${OWNER_FPR}\n`);
  writeFileSync(join(home, '.gitconfig'), '[user]\n\tname = Test Owner\n');
  const gpg = tool(s, 'gpg', `case "$*" in ${listKeys(home)} esac\nexit 0`);
  tool(s, 'gpgconf', `printf 'homedir:%s\\nagent-socket:%s\\n' '${gnupg}' '${gnupg}/S.gpg-agent'`);
  const srv = await listen(join(gnupg, 'S.gpg-agent'));
  try {
    const res = run(s, BASE);
    assert.equal(res.code, 0, res.stderr);
  } finally {
    srv.close();
  }
  const w = settingsOf(bgCall(s));
  assert.deepEqual(w.sandbox.network, { allowedDomains: DOMAINS, strictAllowlist: true, allowUnixSockets: [join(gnupg, 'S.gpg-agent')] });
  assert.equal(w.env.GNUPGHOME, gnupg);
  assert.ok(w.sandbox.filesystem.denyWrite.includes(gnupg) && w.sandbox.filesystem.denyWrite.includes(join(home, '.ssh')), 'never writable');
  assert.deepEqual(w.sandbox.filesystem.allowWrite, [realpathSync.native(s.worktree)], 'the sandbox gets no write access to ~/.gnupg');
  assert.ok(w.permissions.deny.includes(`Write(/${gnupg}/**)`));
  assert.equal(localConfig(s, 'commit.gpgsign'), 'true');
  assert.equal(localConfig(s, 'gpg.format'), 'openpgp');
  assert.equal(localConfig(s, 'user.signingkey'), OWNER_FPR);
  assert.equal(localConfig(s, 'gpg.program'), gpg);
});

test('ssh signing: ssh-keygen and SSH_AUTH_SOCK, nothing else', async () => {
  const s = setup();
  const home = realpathSync.native(s.home);
  writeFileSync(join(home, '.gitconfig'), `[commit]\n\tgpgsign = yes\n[gpg]\n\tformat = ssh\n[gpg "ssh"]\n\tallowedSignersFile = ${join(home, 'signers')}\n[user]\n\tsigningkey = key::ssh-ed25519 AAAATEST test\n`);
  const keygen = tool(s, 'ssh-keygen', 'exit 0');
  const sock = join(home, 'agent.sock');
  const srv = await listen(sock);
  try {
    const res = run(s, BASE, { SSH_AUTH_SOCK: sock });
    assert.equal(res.code, 0, res.stderr);
  } finally {
    srv.close();
  }
  const w = settingsOf(bgCall(s));
  assert.deepEqual(w.sandbox.network, { allowedDomains: DOMAINS, strictAllowlist: true, allowUnixSockets: [sock] });
  assert.equal(w.env.SSH_AUTH_SOCK, sock);
  assert.equal(w.env.GNUPGHOME, undefined);
  assert.ok(w.sandbox.filesystem.denyWrite.includes(join(home, '.ssh')));
  assert.equal(localConfig(s, 'gpg.format'), 'ssh');
  assert.equal(localConfig(s, 'gpg.ssh.program'), keygen);
  assert.equal(localConfig(s, 'user.signingkey'), 'key::ssh-ed25519 AAAATEST test');
});

test('signing that cannot work in the sandbox stops the start with a clear message, never an unsigned fallback', () => {
  for (const [label, config, prep, env, want] of [
    ['x509', '[commit]\n\tgpgsign = true\n[gpg]\n\tformat = x509\n', () => {}, {}, /x509/],
    ['missing gpg.program', '[commit]\n\tgpgsign = true\n[gpg]\n\tprogram = /nonexistent/gpg\n', () => {}, {}, /gpg/],
    ['no agent socket', '[commit]\n\tgpgsign = true\n', (s) => { tool(s, 'gpg', 'exit 0'); tool(s, 'gpgconf', `printf 'homedir:%s\\nagent-socket:%s\\n' '${s.home}/.gnupg' '${s.home}/.gnupg/S.gpg-agent'`); }, {}, /agent socket/],
    ['ssh without an agent', '[commit]\n\tgpgsign = true\n[gpg]\n\tformat = ssh\n', (s) => tool(s, 'ssh-keygen', 'exit 0'), { SSH_AUTH_SOCK: '' }, /SSH_AUTH_SOCK/],
  ]) {
    const s = setup();
    writeFileSync(join(s.home, '.gitconfig'), config);
    prep(s);
    const res = run(s, BASE, env);
    assert.notEqual(res.code, 0, label);
    assert.match(res.stderr, /sign/, label);
    assert.match(res.stderr, want, label);
    assert.deepEqual(s.calls(), [], label);
    assert.equal(existsSync(s.worktree), false, `${label}: nothing cloned`);
  }
});

// --- clones beside the repo ---

test('clones go beside the repo in <repo>-workers', () => {
  const s = setup();
  const res = run(s, BASE);
  assert.equal(res.code, 0, res.stderr);
  assert.ok(existsSync(join(s.worktree, '.git')));
  assert.equal(workers(s)[0].worktree, join(realpathSync.native(s.home), 'work', 'demo-api-workers', 'worker-1'));
  assert.equal(existsSync(join(s.home, 'onscope-workers')), false, 'no folder in HOME any more');
});

test('the workers folder may not sit in HOME or above, inside the config, data or plugin folder, or touch another registered repo', () => {
  const cases = [
    ['repo directly in HOME', (s) => join(s.home, 'solo'), [], /home folder/],
    ['inside the config folder', (s) => join(s.cfg, 'proj'), [], /config|data/],
    ['inside another registered repo', (s) => join(s.repo, 'inner'), (s) => [s.repo], /inside .*demo-api/],
    ['another registered repo inside it', (s) => join(s.home, 'work', 'shop'), (s) => [join(s.home, 'work', 'shop-workers', 'nested')], /shop-workers/],
  ];
  for (const [label, where, others, want] of cases) {
    const s = setup();
    const repo = where(s);
    mkdirSync(repo, { recursive: true });
    for (const a of [['init', '-q'], ['commit', '-q', '--allow-empty', '-m', 'x']]) gitIn(repo, ...a);
    const extra = typeof others === 'function' ? others(s) : others;
    for (const r of extra) if (!existsSync(r)) { mkdirSync(r, { recursive: true }); gitIn(r, 'init', '-q'); }
    writeFileSync(join(s.data, 'broker.json'), JSON.stringify({ version: 1, timeoutSeconds: 600, pollMs: 200, repos: [repo, ...extra].map((r) => realpathSync(r)) }));
    const ms = spawnSync(process.execPath, [WORKER, '--master-settings'], { env: { PATH: s.env.PATH, HOME: s.home, CLAUDE_CONFIG_DIR: s.cfg, TMPDIR: join(s.home, 'tmp') }, cwd: s.cwd, encoding: 'utf8' });
    // Registered repos are checked when the master settings are written, before any start.
    const res = { code: ms.status, stderr: ms.stderr };
    assert.notEqual(res.code, 0, label);
    assert.match(res.stderr, want, label);
    assert.deepEqual(s.calls(), [], label);
  }
});


// --- review round 11: credentials, fetch signatures, signing config in the repo, pinned map rule ---

test('git in the worker env asks no credential helper and no terminal: a stored helper never runs', () => {
  const s = setup();
  assert.equal(run(s, BASE).code, 0);
  const w = settingsOf(bgCall(s));
  const proof = join(s.home, 'helper-ran');
  writeFileSync(join(s.home, '.gitconfig'), `[credential]\n\thelper = "!f() { touch '${proof}'; echo password=x; }; f"\n`);
  const env = { PATH: process.env.PATH, HOME: s.home, ...w.env };
  const res = spawnSync('git', ['credential', 'fill'], { env, input: 'protocol=https\nhost=github.com\n\n', encoding: 'utf8' });
  assert.notEqual(res.status, 0, res.stdout);
  assert.equal(existsSync(proof), false, 'the helper did not run');
});

test('credential stores and key folders are denied by their real paths, so a linked dotfiles folder is covered', async () => {
  const s = setup();
  const home = realpathSync.native(s.home);
  const dots = join(home, 'd');
  for (const d of ['ssh', 'gnupg', 'aws']) mkdirSync(join(dots, d), { recursive: true });
  for (const d of ['ssh', 'gnupg', 'aws']) symlinkSync(join(dots, d), join(home, `.${d}`));
  writeFileSync(join(home, '.gitconfig'), `[commit]\n\tgpgsign = true\n[gpg]\n\tformat = ssh\n[gpg "ssh"]\n\tallowedSignersFile = ${join(home, 'signers')}\n[user]\n\tsigningkey = key::ssh-ed25519 AAAATEST test\n`);
  tool(s, 'ssh-keygen', 'exit 0');
  const sock = join(dots, 'ssh', 'a.sock');
  const srv = await listen(sock);
  try {
    const res = run(s, BASE, { SSH_AUTH_SOCK: join(home, '.ssh', 'a.sock') });
    assert.equal(res.code, 0, res.stderr);
  } finally {
    srv.close();
  }
  const { filesystem } = settingsOf(bgCall(s)).sandbox;
  for (const d of ['ssh', 'gnupg']) assert.ok(filesystem.denyWrite.includes(join(dots, d)), `${d} write-denied by its real path`);
  assert.ok(filesystem.denyRead.includes(home), 'all of HOME, the linked dotfiles too');
  assert.deepEqual(filesystem.allowRead.filter((x) => x.startsWith(`${dots}/`)), [sock], 'inside the dotfiles only the agent socket is read back');
});

test('openpgp: the gpg home private keys are unreadable; signing goes through the agent', async () => {
  const s = setup();
  const home = realpathSync.native(s.home);
  const gnupg = join(home, 'gh');
  for (const d of ['private-keys-v1.d', 'openpgp-revocs.d']) mkdirSync(join(gnupg, d), { recursive: true, mode: 0o700 });
  for (const f of ['pubring.kbx', 'random_seed', 'sshcontrol', 'S.gpg-agent.ssh']) writeFileSync(join(gnupg, f), '');
  writeFileSync(join(home, '.gitconfig'), `[commit]\n\tgpgsign = true\n[user]\n\tsigningkey = ${OWNER_FPR}\n`);
  tool(s, 'gpg', `case "$*" in ${listKeys(home)} esac\nexit 0`);
  tool(s, 'gpgconf', `printf 'homedir:%s\\nagent-socket:%s\\n' '${gnupg}' '${gnupg}/S.gpg-agent'`);
  const srv = await listen(join(gnupg, 'S.gpg-agent'));
  try {
    const res = run(s, BASE);
    assert.equal(res.code, 0, res.stderr);
  } finally {
    srv.close();
  }
  const { filesystem } = settingsOf(bgCall(s)).sandbox;
  assert.ok(filesystem.denyRead.includes(join(gnupg, 'private-keys-v1.d')));
  assert.deepEqual(filesystem.allowRead.filter((x) => x.startsWith(`${gnupg}/`)).sort(), [join(gnupg, 'S.gpg-agent'), join(gnupg, 'pubring.kbx')], 'only the keyring, trust files, config and agent socket come back');
});

test('signing config is read in the repo: an includeIf gitdir or a repo-local commit.gpgsign turns signing on', async () => {
  for (const [label, prep] of [
    ['includeIf gitdir', (s, home) => {
      writeFileSync(join(home, 'signing.inc'), '[commit]\n\tgpgsign = true\n');
      writeFileSync(join(home, '.gitconfig'), `[includeIf "gitdir:${realpathSync.native(s.repo)}/"]\n\tpath = ${join(home, 'signing.inc')}\n`);
    }],
    ['repo-local', (s) => s.git('config', '--local', 'commit.gpgsign', 'true')],
  ]) {
    const s = setup();
    const home = realpathSync.native(s.home);
    const gnupg = join(home, '.gnupg');
    mkdirSync(gnupg, { mode: 0o700 });
    prep(s, home);
    s.git('config', '--local', 'user.signingkey', OWNER_FPR);
    tool(s, 'gpg', `case "$*" in ${listKeys(home)} esac\nexit 0`);
    tool(s, 'gpgconf', `printf 'homedir:%s\\nagent-socket:%s\\n' '${gnupg}' '${gnupg}/S.gpg-agent'`);
    const srv = await listen(join(gnupg, 'S.gpg-agent'));
    try {
      const res = run(s, BASE);
      assert.equal(res.code, 0, `${label}: ${res.stderr}`);
    } finally {
      srv.close();
    }
    assert.equal(localConfig(s, 'commit.gpgsign'), 'true', label);
  }
});

// The owner signs with openpgp: a stand-in gpg signs anything; a verify reports a good signature by the key in
// ~/fpr, primary key ~/primary, trust ~/trust. Returns the agent socket's server (close it when done).
async function ownerSignsGpg(s, key, { fpr = OWNER_FPR, primary = fpr, trust = 'ULTIMATE', validity = 'u' } = {}) {
  const home = realpathSync.native(s.home);
  const gnupg = join(home, '.gnupg');
  mkdirSync(gnupg, { recursive: true, mode: 0o700 });
  writeFileSync(join(home, '.gitconfig'), `[commit]\n\tgpgsign = true\n[user]\n\tsigningkey = ${key}\n`);
  for (const [f, v] of [['fpr', fpr], ['primary', primary], ['trust', trust], ['validity', validity]]) writeFileSync(join(home, f), v);
  const r = (f) => `$(cat '${join(home, f)}')`;
  tool(s, 'gpg', `cat >/dev/null\ncase "$*" in ${listKeys(home)} *--verify*) f=${r('fpr')}; printf '[GNUPG:] GOODSIG %s Owner\\n[GNUPG:] VALIDSIG %s 2026-11-01 1761955200 0 4 0 1 10 00 %s\\n[GNUPG:] TRUST_%s\\n' "\${f#????????????????????????}" "$f" ${r('primary')} ${r('trust')};; *) echo '[GNUPG:] SIG_CREATED ' >&2; printf -- '-----BEGIN PGP SIGNATURE-----\\n\\nZmFrZQ==\\n-----END PGP SIGNATURE-----\\n';; esac`);
  tool(s, 'gpgconf', `printf 'homedir:%s\\nagent-socket:%s\\n' '${gnupg}' '${gnupg}/S.gpg-agent'`);
  return listen(join(gnupg, 'S.gpg-agent'));
}
const workCommit = (s, ...flags) => {
  mkdirSync(join(s.worktree, 'api', 'refunds'), { recursive: true });
  writeFileSync(join(s.worktree, 'api', 'refunds', 'a.go'), `package api // ${flags.join(' ')}\n`);
  gitIn(s.worktree, 'add', '-A');
  return gitIn(s.worktree, ...flags, 'commit', '-qm', 'work');
};

test('when the owner signs, --fetch takes only commits the owner\'s key signed, fully trusted (ultimate)', async () => {
  const FPR = 'AAAABBBBCCCCDDDDEEEEFFFF0000111122223333';
  for (const [label, key, flags, opts, want] of [
    ['all signed by the owner key', FPR, [], {}, null],
    ['owner key given as a long key id', '0x0000111122223333', [], {}, null],
    ['signed by a subkey of the owner key (%GP)', FPR, [], { fpr: '1111222233334444555566667777888899990000', primary: FPR }, null],
    ['an unsigned commit', FPR, ['-c', 'commit.gpgsign=false'], {}, /not signed by your key[\s\S]* N/],
    ['signed by another key', FPR, [], { fpr: '9999888877776666555544443333222211110000' }, /not signed by your key/],
    ['signed by the owner key, trusted only fully', FPR, [], { trust: 'FULLY' }, /not signed by your key[\s\S]*fully/],
  ]) {
    const s = setup();
    const srv = await ownerSignsGpg(s, key, opts);
    try {
      assert.equal(run(s, BASE).code, 0, label);
      assert.equal(workCommit(s, ...flags).status, 0, label);
      const res = fetch(s);
      if (want) {
        assert.notEqual(res.code, 0, label);
        assert.match(res.stderr, want, label);
        assert.equal(ref(s, 'refs/heads/onscope/worker-1'), '', `${label}: the branch is not taken`);
      } else assert.equal(res.code, 0, `${label}: ${res.stderr}`);
    } finally {
      srv.close();
    }
  }
});

test('--fetch never runs an x509 verifier: a gpgsm on the recorded PATH stays unused', async () => {
  // The recorded git is a wrapper in the test's bin, so that folder comes first on the fetch PATH (a real
  // gpgsm next to the system git would otherwise shadow the stand-in).
  const s = setup({ gitWrapper: (git) => `#!/bin/sh\nexec '${git}' "$@"\n` });
  const srv = await ownerSignsGpg(s, 'AAAABBBBCCCCDDDDEEEEFFFF0000111122223333');
  const proof = join(s.home, 'gpgsm-ran');
  tool(s, 'gpgsm', `touch '${proof}'\ncat >/dev/null\nexit 0`);
  const signer = tool(s, 'x509-signer', `cat >/dev/null\necho '[GNUPG:] SIG_CREATED ' >&2\nprintf -- '-----BEGIN SIGNED MESSAGE-----\\nZmFrZQ==\\n-----END SIGNED MESSAGE-----\\n'`);
  try {
    assert.equal(run(s, BASE).code, 0);
    assert.equal(workCommit(s, '-c', 'gpg.format=x509', '-c', `gpg.x509.program=${signer}`).status, 0);
    assert.match(gitIn(s.worktree, 'cat-file', 'commit', 'HEAD').stdout, /BEGIN SIGNED MESSAGE/, 'the commit carries an x509 signature');
    const res = fetch(s);
    assert.notEqual(res.code, 0);
    assert.match(res.stderr, /not signed by your key/, 'refused at the signature check, so the log ran');
    assert.equal(existsSync(proof), false, `gpgsm did not run: ${res.stderr}`);
  } finally {
    srv.close();
  }
});

test('ssh: --fetch verifies with the allowed signers and revocation files, and says so when the signers file is missing', async () => {
  const fp = `SHA256:${createHash('sha256').update(Buffer.from('AAAATEST', 'base64')).digest('base64').replace(/=+$/, '')}`;
  for (const [label, extra, want] of [['signers and revocation files', 'SIGNERS', null]]) {
    const s = setup();
    const home = realpathSync.native(s.home);
    const [signers, revoked, log] = ['signers', 'revoked', 'keygen.log'].map((f) => join(home, f));
    for (const f of [signers, revoked]) writeFileSync(f, '');
    const files = extra ? `\tallowedSignersFile = ${signers}\n\trevocationFile = ${revoked}\n` : '';
    writeFileSync(join(home, '.gitconfig'), `[commit]\n\tgpgsign = true\n[gpg]\n\tformat = ssh\n[gpg "ssh"]\n${files}[user]\n\tsigningkey = key::ssh-ed25519 AAAATEST test\n`);
    tool(s, 'ssh-keygen', `echo "$*" >> '${log}'\ncase "$*" in *"-Y sign"*) for a; do f=$a; done; printf -- '-----BEGIN SSH SIGNATURE-----\\nZmFrZQ==\\n-----END SSH SIGNATURE-----\\n' > "$f.sig";; *find-principals*) echo owner;; *"-Y verify"*) cat >/dev/null; echo 'Good "git" signature for owner with ED25519 key ${fp}';; esac`);
    const sock = join(home, 'a.sock');
    const srv = await listen(sock);
    try {
      assert.equal(run(s, BASE, { SSH_AUTH_SOCK: sock }).code, 0, label);
      assert.equal(workCommit(s).status, 0, label);
      const res = fetch(s, 'worker-1', { env: { SSH_AUTH_SOCK: sock } });
      if (want) {
        assert.notEqual(res.code, 0, label);
        assert.match(res.stderr, want, label);
      } else {
        assert.equal(res.code, 0, `${label}: ${res.stderr}`);
        assert.match(readFileSync(log, 'utf8'), new RegExp(`-Y verify .*-f ${signers}.*-r ${revoked}|-Y verify .*-r ${revoked}.*-f ${signers}`), 'both files reach the verify');
      }
    } finally {
      srv.close();
    }
  }
});

test('signing programs come only from system or global config, never from the repo or a file inside it', async () => {
  for (const [label, prep] of [
    ['repo-local gpg.program', (s, evil) => s.git('config', '--local', 'gpg.program', evil)],
    ['a global include inside the repo', (s, evil, home) => {
      writeFileSync(join(s.repo, '.git', 'x.inc'), `[gpg]\n\tprogram = ${evil}\n`);
      writeFileSync(join(home, '.gitconfig'), `[commit]\n\tgpgsign = true\n[user]\n\tsigningkey = ${OWNER_FPR}\n[include]\n\tpath =${join(realpathSync.native(s.repo), '.git', 'x.inc')}\n`);
    }],
  ]) {
    const s = setup();
    const home = realpathSync.native(s.home);
    const srv = await ownerSignsGpg(s, 'AAAABBBBCCCCDDDDEEEEFFFF0000111122223333');
    const evil = join(realpathSync.native(s.repo), 'evil-gpg');
    writeFileSync(evil, '#!/bin/sh\nexit 0\n');
    chmodSync(evil, 0o755);
    prep(s, evil, home);
    try {
      const res = run(s, BASE);
      assert.equal(res.code, 0, `${label}: ${res.stderr}`);
    } finally {
      srv.close();
    }
    assert.equal(localConfig(s, 'gpg.program'), join(s.bin, 'gpg'), `${label}: the clone signs with the global gpg, not the repo's`);
  }
});

test('ssh: a .pub signing key file is read back only when it resolves to a .pub file holding a public key', async () => {
  for (const [label, prep, readable] of [
    ['a public key', (ssh) => writeFileSync(join(ssh, 'id.pub'), 'ssh-ed25519 AAAATEST me\n'), true],
    ['a private key named .pub', (ssh) => writeFileSync(join(ssh, 'id.pub'), '-----BEGIN OPENSSH PRIVATE KEY-----\n'), false],
    ['a .pub link to another file', (ssh) => { writeFileSync(join(ssh, 'id'), 'ssh-ed25519 AAAATEST me\n'); symlinkSync(join(ssh, 'id'), join(ssh, 'id.pub')); }, false],
  ]) {
    const s = setup();
    const home = realpathSync.native(s.home);
    const ssh = join(home, '.ssh');
    mkdirSync(ssh, { mode: 0o700 });
    prep(ssh);
    writeFileSync(join(home, '.gitconfig'), `[commit]\n\tgpgsign = true\n[gpg]\n\tformat = ssh\n[gpg "ssh"]\n\tallowedSignersFile = ${join(home, 'signers')}\n[user]\n\tsigningkey = ${join(ssh, 'id.pub')}\n`);
    tool(s, 'ssh-keygen', 'exit 0');
    const sock = join(home, 'a.sock');
    const srv = await listen(sock);
    try {
      const res = run(s, BASE, { SSH_AUTH_SOCK: sock });
      assert.equal(res.code, 0, `${label}: ${res.stderr}`);
    } finally {
      srv.close();
    }
    const back = settingsOf(bgCall(s)).sandbox.filesystem.allowRead;
    assert.equal(back.some((x) => x.startsWith(`${ssh}/`)), readable, label);
  }
});

test('the map allow rule is pinned to the worker\'s own thread and the one domain its repo binds to', () => {
  const bind = (s, d) => {
    mkdirSync(join(s.data, 'domains', d), { recursive: true });
    writeFileSync(join(s.data, 'domains', d, 'domain.md'), `---\nname: ${d}\nkind: tech\nfolders:\n  - ${realpathSync.native(s.repo)}\n---\n`);
  };
  const s = setup();
  bind(s, 'shop-demo');
  assert.equal(run(s, BASE).code, 0);
  const w = settingsOf(bgCall(s));
  const pre = `${process.execPath} ${paths(s).map}`;
  assert.deepEqual(w.permissions.allow, [`Bash(${pre} thread shop-demo refund-flow *)`, `Bash(${pre} propose shop-demo *)`, `Bash(${pre} asked shop-demo *)`]);
  // A rule "<prefix> *" covers a command that starts with "<prefix> ".
  const covered = (cmd) => w.permissions.allow.some((r) => cmd.startsWith(`${r.slice(5, -3)} `));
  assert.ok(covered(`${pre} thread shop-demo refund-flow --next x`));
  for (const cmd of [`${pre} thread shop-demo other --next x`, `${pre} thread shop-demo refund-flow-2 --next x`, `${pre} thread other refund-flow --next x`, `${pre} propose other --items []`, `${pre} asked other x`, `${pre} init other`]) assert.ok(!covered(cmd), cmd);
  for (const [label, prep] of [['two domains bound', (t) => { bind(t, 'shop-demo'); bind(t, 'other'); }], ['--domain is not the bound one', (t) => bind(t, 'other')]]) {
    const t = setup();
    prep(t);
    assert.equal(run(t, BASE).code, 0, label);
    assert.equal(settingsOf(bgCall(t)).permissions.allow, undefined, label);
  }
});

// --- review round 13 ---

test('a native claude install (versions/<v>) reads back only its versions folder, not ~/.local/share', () => {
  const s = setup();
  const home = realpathSync.native(s.home);
  const versions = join(home, '.local', 'share', 'claude', 'versions');
  mkdirSync(versions, { recursive: true });
  renameSync(join(s.bin, 'claude'), join(versions, '9.9.9'));
  symlinkSync(join(versions, '9.9.9'), join(s.bin, 'claude'));
  symlinkSync(join(s.bin, 'fake.json'), join(versions, 'fake.json'));
  writeFileSync(join(home, '.local', 'share', 'fish_history'), 'not for workers\n');
  const res = run(s, BASE);
  assert.equal(res.code, 0, res.stderr);
  const back = settingsOf(bgCall(s)).sandbox.filesystem.allowRead;
  assert.ok(back.includes(versions), 'the binary\'s own folder');
  for (const d of [join(home, '.local', 'share'), join(home, '.local', 'share', 'claude')]) assert.ok(!back.includes(d), d);
});

test('caches come back per tool, and the git config files never do', () => {
  const s = setup();
  const home = realpathSync.native(s.home);
  for (const d of ['.cache/uv', '.cache/other', 'Library/Caches/pip', 'Library/Caches/com.example.app', '.npm/_cacache', '.npm/_logs', '.config/git']) mkdirSync(join(home, d), { recursive: true });
  writeFileSync(join(home, '.gitconfig'), '[user]\n\tname = Test Owner\n');
  writeFileSync(join(home, '.config', 'git', 'config'), '');
  assert.equal(run(s, BASE).code, 0);
  const back = settingsOf(bgCall(s)).sandbox.filesystem.allowRead;
  for (const d of ['.cache/uv', 'Library/Caches/pip', '.npm/_cacache']) assert.ok(back.includes(join(home, d)), d);
  for (const d of ['.cache', '.cache/other', 'Library/Caches', 'Library/Caches/com.example.app', '.npm', '.npm/_logs', '.gitconfig', '.config/git', '.config/git/config']) assert.ok(!back.includes(join(home, d)), d);
});

test('a commit made with only the worker env, its global config unreadable, is the owner\'s, signed and taken', async () => {
  const s = setup();
  const home = realpathSync.native(s.home);
  const srv = await ownerSignsGpg(s, OWNER_FPR);
  writeFileSync(join(home, '.gitconfig'), `${readFileSync(join(home, '.gitconfig'), 'utf8')}[user]\n\tname = Test Owner\n\temail = owner@example.test\n`);
  try {
    assert.equal(run(s, BASE).code, 0);
    const w = settingsOf(bgCall(s));
    chmodSync(join(home, '.gitconfig'), 0); // as in the sandbox, where all of HOME is unreadable
    mkdirSync(join(s.worktree, 'api', 'refunds'), { recursive: true });
    writeFileSync(join(s.worktree, 'api', 'refunds', 'a.go'), 'package api\n');
    const env = { PATH: process.env.PATH, HOME: s.home, ...w.env };
    spawnSync('git', ['add', '-A'], { cwd: s.worktree, env });
    const c = spawnSync('git', ['commit', '-qm', 'work'], { cwd: s.worktree, env, encoding: 'utf8' });
    assert.equal(c.status, 0, c.stderr);
    assert.equal(gitIn(s.worktree, 'log', '-1', '--format=%an <%ae>').stdout.trim(), 'Test Owner <owner@example.test>');
    const res = fetch(s);
    assert.equal(res.code, 0, res.stderr);
  } finally {
    chmodSync(join(home, '.gitconfig'), 0o644);
    srv.close();
  }
});

test('a worker never starts when --fetch could not check its signatures', async () => {
  const sshNoGlobalSigners = async (s) => {
    const home = realpathSync.native(s.home);
    writeFileSync(join(home, '.gitconfig'), '[commit]\n\tgpgsign = true\n[gpg]\n\tformat = ssh\n[user]\n\tsigningkey = key::ssh-ed25519 AAAATEST test\n');
    s.git('config', '--local', 'gpg.ssh.allowedSignersFile', join(home, 'signers'));
    tool(s, 'ssh-keygen', 'exit 0');
    return listen(join(home, 'a.sock'));
  };
  for (const [label, prep, want] of [
    ['an email as user.signingkey', (s) => ownerSignsGpg(s, 'owner@example.test'), /user\.signingkey owner@example\.test/],
    ['a short key id', (s) => ownerSignsGpg(s, '22223333'), /16 hex/],
    ['no user.signingkey', (s) => ownerSignsGpg(s, ''), /user\.signingkey \(unset\)/],
    ['the owner key not ultimately trusted', (s) => ownerSignsGpg(s, OWNER_FPR, { validity: 'f' }), /ultimate/],
    ['ssh without a global allowedSignersFile', sshNoGlobalSigners, /allowedSignersFile/],
  ]) {
    const s = setup();
    const srv = await prep(s);
    try {
      const res = run(s, BASE, { SSH_AUTH_SOCK: join(realpathSync.native(s.home), 'a.sock') });
      assert.notEqual(res.code, 0, label);
      assert.match(res.stderr, want, label);
      assert.deepEqual(s.calls(), [], `${label}: no worker started`);
      assert.equal(existsSync(s.worktree), false, `${label}: nothing cloned`);
    } finally {
      srv.close();
    }
  }
});

test('a repo-local commit.gpgsign=false does not switch the --fetch signature check off', async () => {
  const s = setup();
  const srv = await ownerSignsGpg(s, OWNER_FPR);
  try {
    assert.equal(run(s, BASE).code, 0);
    s.git('config', '--local', 'commit.gpgsign', 'false');
    assert.equal(workCommit(s, '-c', 'commit.gpgsign=false').status, 0);
    const res = fetch(s);
    assert.notEqual(res.code, 0);
    assert.match(res.stderr, /not signed by your key/);
  } finally {
    srv.close();
  }
});

test('publish and registry-login commands ask the owner, and no allow rule covers them', () => {
  const s = setup();
  mkdirSync(join(s.data, 'domains', 'shop-demo'), { recursive: true });
  writeFileSync(join(s.data, 'domains', 'shop-demo', 'domain.md'), `---\nname: shop-demo\nkind: tech\nfolders:\n  - ${realpathSync.native(s.repo)}\n---\n`);
  assert.equal(run(s, BASE).code, 0);
  const { permissions } = settingsOf(bgCall(s));
  assert.deepEqual(permissions.ask, ASK);
  assert.ok(permissions.allow.length > 0, 'the pinned map writes stay allowed');
  for (const c of PUBLISH) assert.ok(!permissions.allow.some((r) => r.includes(c)), c);
});

test('--fetch notes registry config files holding credentials, without refusing', () => {
  const s = setup();
  assert.equal(run(s, withOwns('**')).code, 0);
  workerCommits(s, {
    '.npmrc': '//registry.npmjs.org/:_authToken=npm_x\n',
    'web/.yarnrc.yml': 'npmAuthToken: abc\n',
    '.pypirc': '[pypi]\npassword = x\n',
    'py/pip.conf': '[global]\nindex-url = https://u:token@example.test/simple\n',
    'clean/.npmrc': 'registry=https://registry.npmjs.org/\n',
    'src/a.ts': 'const password = 1;\n',
  });
  const res = fetch(s);
  assert.equal(res.code, 0, res.stderr);
  const line = /^.*registry credentials.*$/m.exec(res.stdout)?.[0] ?? '';
  for (const f of ['.npmrc', 'web/.yarnrc.yml', '.pypirc', 'py/pip.conf']) assert.ok(line.split(/[:,] /).includes(f), `${f} in: ${line}`);
  for (const f of ['clean/.npmrc', 'src/a.ts']) assert.ok(!line.includes(f), f);
});

test('the master skill: publish asks are warnings, not walls, and the master reviews a worker diff before the merge', () => {
  const skill = readFileSync(join(ROOT, 'skills', 'master', 'SKILL.md'), 'utf8');
  assert.match(skill, /warnings, not walls/);
  assert.match(skill, /through a script/);
  assert.match(skill, /any npm token the worker is shown can publish anything it can read, including files outside the home folder/);
  assert.match(skill, /run onscope's own review skill \(`onscope:review`, `skills\/review`\) on the worker's diff/);
  assert.match(skill, /credential/);
  assert.match(skill, /outside `owns`/);
});

// --- review round 13 residuals ---

test('--fetch also notes _auth, npmAuthIdent, credentials in a URL, and bunfig.toml', () => {
  const s = setup();
  assert.equal(run(s, withOwns('**')).code, 0);
  workerCommits(s, {
    'a/.npmrc': '_auth=dXNlcjpwYXNz\n',
    'b/.yarnrc.yml': 'npmAuthIdent: "user:pass"\n',
    'bunfig.toml': '[install.registry]\nurl = "https://user:secret@registry.example.test/"\n',
    'c/.npmrc': '_authorized=1\nregistry=https://registry.example.test/\n',
    'd/bunfig.toml': '[install]\nregistry = "https://registry.example.test/"\n',
  });
  const res = fetch(s);
  assert.equal(res.code, 0, res.stderr);
  const line = /^.*registry credentials.*$/m.exec(res.stdout)?.[0] ?? '';
  for (const f of ['a/.npmrc', 'b/.yarnrc.yml', 'bunfig.toml']) assert.ok(line.split(/[:,] /).includes(f), `${f} in: ${line}`);
  for (const f of ['c/.npmrc', 'd/bunfig.toml']) assert.ok(!line.includes(f), f);
});

test('--fetch reads the registry files before it takes the branch: a read failure leaves no ref', () => {
  const s = setup({ gitWrapper: (real, reg) => `#!/bin/sh\ncase " $* " in *" cat-file blob "*) [ -f "${reg}.failcat" ] && exit 1;; esac\nexec ${real} "$@"\n` });
  assert.equal(run(s, withOwns('**')).code, 0);
  workerCommits(s, { '.npmrc': '//registry.npmjs.org/:_authToken=x\n' });
  writeFileSync(`${s.registry}.failcat`, '');
  const res = fetch(s);
  assert.notEqual(res.code, 0);
  assert.notEqual(gitIn(s.repo, 'rev-parse', '-q', '--verify', 'refs/heads/onscope/worker-1').status, 0, 'the branch is not taken without the warning');
});

test('the clone gets the owner\'s LFS filters when the repo uses LFS, and core.autocrlf always', () => {
  const lfs = '[filter "lfs"]\n\tclean = git-lfs clean -- %f\n\tsmudge = git-lfs smudge -- %f\n\tprocess = git-lfs filter-process\n\trequired = true\n[core]\n\tautocrlf = input\n';
  for (const [label, files, want] of [['an LFS repo', { '.gitattributes': '*.bin filter=lfs diff=lfs merge=lfs -text\n' }, true], ['a repo without LFS', {}, false]]) {
    const s = setup({ files });
    writeFileSync(join(s.home, '.gitconfig'), lfs);
    assert.equal(run(s, BASE).code, 0, label);
    assert.equal(localConfig(s, 'core.autocrlf'), 'input', label);
    for (const [k, v] of [['filter.lfs.clean', 'git-lfs clean -- %f'], ['filter.lfs.smudge', 'git-lfs smudge -- %f'], ['filter.lfs.process', 'git-lfs filter-process'], ['filter.lfs.required', 'true']]) assert.equal(localConfig(s, k), want ? v : '', `${label}: ${k}`);
  }
});

test('a repo-local commit.gpgsign=false overridden by the global true: the start error says why', async () => {
  const s = setup();
  const srv = await ownerSignsGpg(s, 'owner@example.test');
  try {
    s.git('config', '--local', 'commit.gpgsign', 'false');
    const res = run(s, BASE);
    assert.notEqual(res.code, 0);
    assert.match(res.stderr, /repo-local commit\.gpgsign=false does not turn signing off/);
  } finally {
    srv.close();
  }
  assert.match(readFileSync(join(ROOT, 'skills', 'master', 'SKILL.md'), 'utf8'), /a repo-local `false` does not switch it off/);
});

test('a gpg home that uses keyboxd without a running keyboxd stops the start with a clear message', async () => {
  const s = setup();
  const srv = await ownerSignsGpg(s, OWNER_FPR);
  writeFileSync(join(realpathSync.native(s.home), '.gnupg', 'common.conf'), '# keys in keyboxd\nuse-keyboxd\n');
  try {
    const res = run(s, BASE);
    assert.notEqual(res.code, 0);
    assert.match(res.stderr, /use-keyboxd[\s\S]*gpgconf --launch keyboxd/);
    assert.deepEqual(s.calls(), [], 'no worker started');
  } finally {
    srv.close();
  }
});

test('keyboxd (use-keyboxd): the worker starts, and its sandbox reaches the agent and keyboxd sockets only', async () => {
  const s = setup();
  const gnupg = join(realpathSync.native(s.home), '.gnupg');
  const srv = await ownerSignsGpg(s, OWNER_FPR);
  writeFileSync(join(gnupg, 'common.conf'), 'use-keyboxd\n');
  tool(s, 'gpgconf', `printf 'homedir:%s\\nagent-socket:%s\\nkeyboxd-socket:%s\\n' '${gnupg}' '${gnupg}/S.gpg-agent' '${gnupg}/S.keyboxd'`);
  const kbx = await listen(join(gnupg, 'S.keyboxd'));
  try {
    const res = run(s, BASE);
    assert.equal(res.code, 0, res.stderr);
  } finally {
    srv.close();
    kbx.close();
  }
  const w = settingsOf(bgCall(s));
  assert.deepEqual(w.sandbox.network.allowUnixSockets, [join(gnupg, 'S.gpg-agent'), join(gnupg, 'S.keyboxd')]);
  assert.ok(w.sandbox.filesystem.allowRead.includes(join(gnupg, 'common.conf')), 'gpg reads use-keyboxd from common.conf');
  assert.ok(w.sandbox.filesystem.denyRead.includes(join(gnupg, 'private-keys-v1.d')), 'private keys stay unreadable');
});

test('an install prefix that is a shared root (~/.local/share) falls back to the binary\'s own folder', () => {
  const s = setup();
  const home = realpathSync.native(s.home);
  const sbin = join(home, '.local', 'share', 'bin');
  mkdirSync(sbin, { recursive: true });
  renameSync(join(s.bin, 'claude'), join(sbin, 'claude'));
  symlinkSync(join(sbin, 'claude'), join(s.bin, 'claude'));
  symlinkSync(join(s.bin, 'fake.json'), join(sbin, 'fake.json'));
  assert.equal(run(s, BASE).code, 0);
  const back = settingsOf(bgCall(s)).sandbox.filesystem.allowRead;
  assert.ok(back.includes(sbin), 'the binary\'s own folder');
  assert.ok(!back.includes(join(home, '.local', 'share')), 'never the shared root');
});
