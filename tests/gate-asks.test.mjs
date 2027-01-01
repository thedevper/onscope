// The call a worker raises by an ask rule while approvals is judge, which its brief names (skills/master/scripts/lib/
// gate-asks.mjs), and the broker's real hook, which holds it and every declared command.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { gateOf } from '../scripts/gate.mjs';
import { askFormsFor, askLine, askRules, formsOf } from '../skills/master/scripts/lib/gate-asks.mjs';
import { ROOT, tempDir } from './helpers.mjs';

const deploy = (repo, command, files = []) => ({ repo, command, rollback: 'bash scripts/back.sh', health: 'https://app.example.com/healthz', files, sha256: 'a'.repeat(64) });
const spend = (repo, command, files = []) => ({ repo, command, maxUsd: 1, files, sha256: 'b'.repeat(64) });

// The switch is read from the data folder: none stored is the default, judge.
function at(approvals, fn) {
  const home = realpathSync(tempDir());
  const was = process.env.CLAUDE_CONFIG_DIR;
  process.env.CLAUDE_CONFIG_DIR = home;
  mkdirSync(join(home, 'onscope'));
  if (approvals) writeFileSync(join(home, 'onscope', 'safety.json'), JSON.stringify({ version: 1, switches: { global: { approvals } }, log: [] }));
  try {
    return fn();
  } finally {
    if (was === undefined) delete process.env.CLAUDE_CONFIG_DIR;
    else process.env.CLAUDE_CONFIG_DIR = was;
  }
}
const CLEAN = { form: 'git clean -f -d <path>', rules: ['Bash(git clean *)', 'Bash(git -C * clean *)'] };

test('git clean alone is listed, under judge only, whatever broker.json declares: a declared call stays an [อนุมัติ]', () => {
  const judge = { deploys: [deploy('/w/shop', 'npm run deploy')], spends: [spend('/w/shop', 'npm run film')], hosts: ['hooks.example.com'] };
  const withConfig = (approvals) => at(approvals, () => {
    writeFileSync(join(process.env.CLAUDE_CONFIG_DIR, 'onscope', 'broker.json'), JSON.stringify({ judge }));
    return askFormsFor('/w/shop');
  });
  assert.deepEqual(withConfig(undefined), [CLEAN]);
  assert.deepEqual(withConfig('ask'), []);
  assert.ok(askLine([CLEAN]).includes('`git clean -f -d <path>`'));
  assert.equal(askLine([]), '');
});

test('a list recorded by an older start is read still: its rules stay, its merge line goes, a malformed one is none', () => {
  const old = [{ form: 'a merge that deploys', rules: [] }, { form: 'npm run ship', rules: ['Bash(npm run ship)'] }, CLEAN];
  assert.deepEqual(formsOf({ name: 'w', judgeForms: old }), old.slice(1));
  assert.deepEqual(askRules(formsOf({ name: 'w', judgeForms: old })), ['Bash(npm run ship)', ...CLEAN.rules]);
  assert.deepEqual(formsOf({ name: 'w' }), []);
  for (const judgeForms of [[{ form: 'npm run x', rules: [] }], 'x', [{ form: '', rules: ['a'] }], [null]]) assert.deepEqual(formsOf({ name: 'w', judgeForms }), []);
});

// A worker (session s1) under a judge switch confirmed before the judge was taken out.
function worker(judge) {
  const home = realpathSync(tempDir());
  const wt = realpathSync(tempDir());
  const data = join(home, 'cfg', 'onscope');
  for (const d of [data, join(home, 'bin'), join(wt, 'scripts'), join(wt, 'k8s')]) mkdirSync(d, { recursive: true });
  symlinkSync(process.execPath, join(home, 'bin', 'node'));
  const git = (...args) => assert.equal(spawnSync('git', ['-C', wt, '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args]).status, 0, args.join(' '));
  for (const f of ['scripts/ship.sh', 'scripts/ship.mjs', 'scripts/other.mjs', 'scripts/back.sh', 'k8s/app.yaml']) writeFileSync(join(wt, f), '');
  writeFileSync(join(wt, 'package.json'), JSON.stringify({ scripts: { lint: 'echo ok' } }));
  git('init', '-q', '-b', 'main');
  git('add', '.');
  git('commit', '-q', '-m', 'init');
  git('switch', '-q', '-c', 'fix/demo');
  const at = '2026-11-01T10:00:00+07:00';
  const to = 'judge; money: 12; send: a test result';
  const put = (f, v) => writeFileSync(join(data, f), JSON.stringify(v));
  put('workers.json', { version: 1, workers: [{ name: 'worker-1', session: 's1', master: 'm', repo: 'demo', worktree: wt, branch: 'fix/demo', owns: 'src/**', thread: 'thread:demo', started: at }] });
  put('broker.json', { version: 1, timeoutSeconds: 60, pollMs: 50, judge: judge(wt) });
  put('safety.json', { version: 1, switches: { global: { approvals: 'judge' } }, log: [{ at, scope: 'global', line: 'approvals', from: 'ask', to, by: 'owner yes', request: 'r1' }] });
  put('safety.confirmed.json', { marks: [{ at, scope: 'global', line: 'approvals', to, request: 'r1', used: true, usedAt: at }] });
  return { wt, data, env: { PATH: `${join(home, 'bin')}:/usr/bin:/bin`, HOME: home, CLAUDE_CONFIG_DIR: join(home, 'cfg') } };
}
// 'waits' once the real hook queued the call for the pane, else the hook's own decision.
async function hook(s, command) {
  const child = spawn(process.execPath, [join(ROOT, 'scripts', 'broker.mjs')], { env: s.env });
  let out = '';
  child.stdout.on('data', (d) => { out += d; });
  const ended = new Promise((r) => child.on('close', r));
  child.stdin.end(JSON.stringify({ hook_event_name: 'PermissionRequest', session_id: 's1', cwd: s.wt, permission_mode: 'bypassPermissions', tool_name: 'Bash', tool_input: { command } }));
  const queue = join(s.data, 'queue');
  const queued = () => existsSync(queue) && readdirSync(queue).some((f) => f.endsWith(`-${child.pid}.json`));
  while (child.exitCode === null && !queued()) await new Promise((r) => setTimeout(r, 25));
  const waits = child.exitCode === null;
  if (waits) child.kill('SIGTERM');
  await ended;
  return waits ? 'waits' : JSON.parse(out).hookSpecificOutput.decision.behavior;
}

const DECLARED = ['npm run lint', './scripts/ship.sh', 'bash scripts/ship.sh', 'node scripts/ship.mjs', 'kubectl apply -f k8s/app.yaml'];
const FILES = ['scripts/ship.sh', 'scripts/ship.mjs'];
for (const [list, entry] of [['deploys', deploy], ['spends', spend]]) {
  test(`neither git clean nor a call declared in ${list} is allowed by the switch, alone or before a pipe`, async () => {
    const s = worker((wt) => ({ hosts: ['hooks.example.com'], [list]: DECLARED.map((c) => entry(wt, c, FILES)) }));
    const calls = [...DECLARED, 'curl https://hooks.example.com/x', CLEAN.form.replace('<path>', 'k8s')].flatMap((c) => [c, `${c} | tail -5`]);
    // What the switch would run by the gate alone: the declared forms this test is about.
    for (const c of ['npm run lint', 'node scripts/ship.mjs']) assert.ok(!gateOf({ tool_name: 'Bash', tool_input: { command: c }, cwd: s.wt, root: s.wt }), `${c} reads as routine`);
    const got = {};
    for (let i = 0; i < calls.length; i += 4) await Promise.all(calls.slice(i, i + 4).map(async (c) => { got[c] = await hook(s, c); }));
    assert.deepEqual(got, Object.fromEntries(calls.map((c) => [c, 'waits'])));
    assert.equal(await hook(s, 'node scripts/other.mjs'), 'allow', 'the switch is on: a routine call no one declared runs');
  });
}
