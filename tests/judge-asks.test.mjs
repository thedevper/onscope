// The calls a judge-mode worker's brief names (skills/master/scripts/lib/judge-asks.mjs), against what decides them: the
// judge config's own check, the gate that shows the judge a call, and the broker's real hook.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { gateOf, judgeGate } from '../scripts/gate.mjs';
import { configOf } from '../scripts/judge.mjs';
import { judgeForms } from '../skills/master/scripts/lib/judge-asks.mjs';
import { ROOT, tempDir } from './helpers.mjs';

const deploy = (repo, command, files = []) => ({ repo, command, rollback: 'bash scripts/back.sh', health: 'https://app.example.com/healthz', files, sha256: 'a'.repeat(64) });
const spend = (repo, command, files = []) => ({ repo, command, maxUsd: 1, files, sha256: 'b'.repeat(64) });

test('each command configOf takes, one with a comma too, is its own ask rule; one that is not plain words stops the list', () => {
  const repo = '/w/shop';
  const plain = ['kubectl apply -f a.yaml,b.yaml', 'npm run deploy', './scripts/ship.sh --env=live'];
  const config = configOf({ judge: { deploys: [...plain.map((c) => deploy(repo, c)), deploy('/w/other', 'npm run ship')], spends: [spend(repo, 'npm run film')] } });
  assert.deepEqual(judgeForms(config, repo, { money: 500 }).slice(0, -1), [...plain, 'npm run film'].map((c) => ({ form: c, rules: [`Bash(${c})`] })));
  assert.ok(!judgeForms(config, repo).some((f) => f.form === 'npm run film'), 'no monthly line: every spend waits in the pane');
  for (const odd of ['npm run render *', 'npm run (render)', 'npm run render; ls', 'npm  run render', 'npm run render\nls', '', 7]) {
    assert.throws(() => configOf({ judge: { deploys: [deploy(repo, odd)] } }), /plain words/, JSON.stringify(odd));
    assert.throws(() => configOf({ judge: { spends: [spend(repo, odd)] } }), /plain words/, JSON.stringify(odd));
  }
});

// A form the gate stops only waits in the pane, so the brief would send the worker to the owner after all.
test('the clean, curl and wget forms are calls the gate shows the judge', () => {
  const root = realpathSync(tempDir());
  assert.equal(spawnSync('git', ['-C', root, 'init', '-q']).status, 0);
  mkdirSync(join(root, 'build'));
  const hosts = ['hooks.example.com'];
  const forms = judgeForms(configOf({ judge: { hosts } }), root, { send: ['a test result'] });
  const calls = forms.map((f) => f.form.replace('<path>', 'build').replace(' … hooks.example.com…', ' https://hooks.example.com/x'));
  assert.deepEqual(calls, ['curl https://hooks.example.com/x', 'wget --max-redirect=0 https://hooks.example.com/x', 'git clean -f -d build']);
  const rows = (command) => judgeGate({ tool_name: 'Bash', tool_input: { command }, cwd: root, root, hosts });
  assert.deepEqual(calls.map((c) => rows(c).rows), [['send'], ['send'], ['delete']]);
  assert.ok(rows('git clean -f -d').stop, 'the whole worktree');
});

// A worker (session s1) under a confirmed judge switch. No claude is on its PATH, so the judge can allow nothing: an
// allow from the hook is the switch's own.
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
  test(`no call the judge line names from ${list} is allowed by the switch, alone or before a pipe`, async () => {
    const s = worker((wt) => ({ hosts: ['hooks.example.com'], [list]: DECLARED.map((c) => entry(wt, c, FILES)) }));
    const forms = judgeForms(configOf(JSON.parse(readFileSync(join(s.data, 'broker.json'), 'utf8'))), s.wt, { money: 1200, send: ['a test result'] }).map((f) => f.form);
    assert.deepEqual(forms.slice(0, DECLARED.length), DECLARED);
    const calls = forms.map((f) => f.replace('<path>', 'k8s').replace(' … hooks.example.com…', ' https://hooks.example.com/x')).flatMap((c) => [c, `${c} | tail -5`]);
    // What the switch would run by the gate alone: the declared forms this test is about.
    for (const c of ['npm run lint', 'node scripts/ship.mjs']) assert.ok(!gateOf({ tool_name: 'Bash', tool_input: { command: c }, cwd: s.wt, root: s.wt }), `${c} reads as routine`);
    const got = {};
    for (let i = 0; i < calls.length; i += 4) await Promise.all(calls.slice(i, i + 4).map(async (c) => { got[c] = await hook(s, c); }));
    assert.deepEqual(got, Object.fromEntries(calls.map((c) => [c, 'waits'])));
    assert.equal(await hook(s, 'node scripts/other.mjs'), 'allow', 'the switch is on: a routine call no one declared runs');
  });
}
