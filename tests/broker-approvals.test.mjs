// The approvals switch through the real hook, now that the approvals judge is taken out: judge (the default, or stored from
// before) runs a routine request at once as auto does, holds what broker.json declares, and everything else waits in the
// pane. A fake `claude` first on PATH fails the test when it is called: no model is asked.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const BROKER = fileURLToPath(new URL('../scripts/broker.mjs', import.meta.url));
const SESSION = 'approvals-session-1';
const PATTERN = 'a post of test results to the team hook at hooks.example.com';
const dirs = [];
after(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));
const tempDir = () => (dirs.push(realpathSync(mkdtempSync(join(tmpdir(), 'onscope-approvals-test-')))), dirs.at(-1));

// The fake claude: it logs that it was called, and answers nothing.
const FAKE = '#!/bin/sh\necho 1 >> "$(dirname "$0")/calls.jsonl"\nexit 3\n';

const git = (dir, ...args) => assert.equal(spawnSync('git', ['-C', dir, ...args], { encoding: 'utf8' }).status, 0, args.join(' '));
// to: the confirmed approvals log entry's text ('judge', 'judge; send: …', 'auto'), or undefined for no switch.
function setup(to) {
  const home = tempDir();
  const data = join(home, 'cfg', 'onscope');
  const bin = join(home, 'bin');
  const wt = tempDir();
  for (const d of [data, bin]) mkdirSync(d, { recursive: true });
  symlinkSync(process.execPath, join(bin, 'node'));
  writeFileSync(join(bin, 'claude'), FAKE);
  chmodSync(join(bin, 'claude'), 0o755);
  git(wt, 'init', '-q', '-b', 'main');
  git(wt, '-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-q', '--allow-empty', '-m', 'init');
  git(wt, 'switch', '-q', '-c', 'fix/demo');
  git(wt, 'update-ref', 'refs/remotes/origin/main', 'main');
  git(wt, 'symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/main');
  writeFileSync(join(wt, 'package.json'), JSON.stringify({ scripts: { test: 'node --test' } }));
  const brief = join(home, 'brief.md');
  writeFileSync(brief, 'You are a worker.\n\n**Destination (the owner\'s words):** ship the demo fix\n**Domain:** demo\n');
  writeFileSync(join(data, 'workers.json'), JSON.stringify({ version: 1, workers: [{ name: 'worker-1', session: SESSION, master: 'm', repo: 'demo-api', worktree: wt, branch: 'fix/demo', owns: 'src/**', brief, thread: 'thread:demo', started: '2026-11-01T10:00:00+07:00' }] }));
  writeFileSync(join(data, 'broker.json'), JSON.stringify({ version: 1, timeoutSeconds: 30, pollMs: 50 }));
  if (to) {
    const at = '2026-11-01T10:00:00+07:00';
    const log = [{ at, scope: 'global', line: 'approvals', from: 'ask', to, by: 'owner yes', request: '0123456789abcdef' }];
    writeFileSync(join(data, 'safety.json'), JSON.stringify({ version: 1, switches: { global: { approvals: to.split(/[ ;]/)[0] } }, log }));
    writeFileSync(join(data, 'safety.confirmed.json'), JSON.stringify({ marks: [{ at, scope: 'global', line: 'approvals', to, request: log[0].request, used: true, usedAt: at }] }));
  }
  const env = { PATH: `${bin}:/usr/bin:/bin`, HOME: home, CLAUDE_CONFIG_DIR: join(home, 'cfg') };
  const lines = (f) => (existsSync(f) ? readFileSync(f, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);
  return { home, data, wt, env, queue: join(data, 'queue'), calls: () => lines(join(bin, 'calls.jsonl')), records: () => lines(join(data, 'approvals.jsonl')) };
}

// What the hook comes to for one Bash line: 'allow', 'deny', or the queued request (it waits in the pane).
async function outcome(s, command, tool = { tool_name: 'Bash', tool_input: { command } }) {
  const child = spawn(process.execPath, [BROKER], { env: s.env });
  let stdout = '';
  child.stdout.on('data', (d) => (stdout += d));
  let ended = false;
  const done = new Promise((resolve) => child.on('close', () => ((ended = true), resolve())));
  child.stdin.end(JSON.stringify({ hook_event_name: 'PermissionRequest', session_id: SESSION, cwd: s.wt, permission_mode: 'bypassPermissions', ...tool }));
  const mine = () => existsSync(s.queue) && readdirSync(s.queue).find((f) => f.endsWith(`-${child.pid}.json`));
  for (const until = Date.now() + 120_000; !ended && !mine() && Date.now() < until; ) await new Promise((r) => setTimeout(r, 25));
  const file = mine();
  const request = file && JSON.parse(readFileSync(join(s.queue, file), 'utf8'));
  if (request) {
    child.kill('SIGTERM');
    await done;
    return { queued: request };
  }
  await done;
  return JSON.parse(stdout).hookSpecificOutput.decision.behavior;
}
// The plain push of the worker's own branch, from a session whose permission mode left it waiting.
const PUSH = ['git push origin fix/demo', { tool_name: 'Bash', tool_input: { command: 'git push origin fix/demo' }, permission_mode: 'default' }];
const SHA = 'a'.repeat(64);
const declare = (s, judge) => writeFileSync(join(s.data, 'broker.json'), JSON.stringify({ version: 1, timeoutSeconds: 30, pollMs: 50, judge }));

test('judge, by default or stored: a routine request runs by the switch, and a gate waits with no model asked', async () => {
  for (const s of [setup(), setup('judge'), setup(`judge; money: 20; send: ${PATTERN}`)]) {
    declare(s, { hosts: ['hooks.example.com'] });
    writeFileSync(join(s.wt, 'old.txt'), 'x');
    assert.equal(await outcome(s, 'npm test 2>&1 | tail -5'), 'allow');
    assert.deepEqual(s.records().map((r) => [r.by, r.proof]), [['switch', 'approvals-auto']]);
    for (const c of ['npm publish', "curl -d 'tests passed' https://hooks.example.com/x", 'git clean -f -d old.txt', 'rm old.txt']) assert.ok((await outcome(s, c)).queued, c);
    assert.ok((await outcome(s, ...PUSH)).queued);
    assert.deepEqual([s.calls(), s.records().length, existsSync(join(s.data, 'backups'))], [[], 1, false]);
  }
});

test('judge: a call that names a declared deploy or spend waits, however it is run; under auto it runs as before', async () => {
  const s = setup();
  for (const dir of ['scripts', 'ship']) mkdirSync(join(s.wt, dir));
  const deploys = ['node scripts/release.mjs', 'node ship/run.mjs'].map((command) => ({ repo: s.wt, command, rollback: 'bash scripts/back.sh', health: 'https://app.example.com/healthz', files: ['scripts/release.mjs', 'scripts/back.sh', 'ship'], sha256: SHA }));
  const judge = { deploys, spends: [{ repo: s.wt, command: 'npm run film', maxUsd: 5, files: ['scripts/buy.mjs'], sha256: SHA }] };
  declare(s, judge);
  for (const c of ['node scripts/release.mjs', 'node scripts/release.mjs | tail -5', 'node ship/run.mjs', 'cd ship && node run.mjs', 'node ship/other.mjs', 'npm run film', 'node SCRIPTS/BUY.mjs', 'node scripts/buy', "node scripts/b''uy.mjs", 'node --test scripts/buy.mjs']) assert.ok((await outcome(s, c)).queued, c);
  assert.ok((await outcome(s, '', { tool_name: 'Bash', tool_input: { command: 'node run.mjs' }, cwd: join(s.wt, 'ship') })).queued, 'from inside a listed folder');
  assert.ok((await outcome(s, '', { tool_name: 'Monitor', tool_input: { command: 'node scripts/release.mjs', description: 'x' } })).queued);
  assert.deepEqual([s.calls(), s.records()], [[], []]);
  for (const c of ['node scripts/other.mjs', 'ls ship', 'git commit -m "say what a buy costs"', 'node scripts/buyer.mjs']) assert.equal(await outcome(s, c), 'allow', c);
  const auto = setup('auto');
  declare(auto, judge);
  assert.equal(await outcome(auto, 'node scripts/release.mjs'), 'allow');
});

test('judge: a part with merges alone changes nothing of a routine request', async () => {
  const s = setup('judge');
  declare(s, { merges: [{ repo: s.wt, deploys: 'push to main', rollback: 'revert', health: 'https://a.example.com/', sha256: SHA }] });
  assert.equal(await outcome(s, 'npm test'), 'allow');
  assert.ok((await outcome(s, 'gh pr merge 7 --squash')).queued);
});

test('judge: a broker.json or a list in it that cannot be read stops the switch\'s own allow', async () => {
  const s = setup('judge');
  const write = (judge) => declare(s, judge);
  write({});
  assert.equal(await outcome(s, 'node scripts/x.mjs'), 'allow', 'the look-alike');
  const n = s.records().length;
  for (const judge of [{ spends: {} }, { spends: 'x' }, { deploys: {} }, { spends: [{ command: 'node scripts/x.mjs' }] }, { deploys: null }, { model: 7 }, { merges: [{}] }, { ghWrapper: 'x' }, []]) {
    write(judge);
    assert.ok((await outcome(s, 'node scripts/x.mjs')).queued, JSON.stringify(judge));
  }
  writeFileSync(join(s.data, 'broker.json'), '{"judge": ');
  assert.equal(await outcome(s, 'node scripts/x.mjs'), 'deny', 'torn');
  // A file that parses to no object says nothing about what is declared; a missing one and a null judge declare nothing.
  for (const text of ['[]', '"x"', '5', 'null']) {
    writeFileSync(join(s.data, 'broker.json'), text);
    for (const c of ['node scripts/x.mjs', 'npm publish']) assert.ok((await outcome(s, c)).queued, `${text}: ${c}`);
  }
  assert.equal(s.calls().length, 0, 'and no model was asked');
  assert.equal(s.records().length, n);
  write(null);
  assert.equal(await outcome(s, 'node scripts/x.mjs'), 'allow', 'judge: null');
  rmSync(join(s.data, 'broker.json'));
  assert.equal(await outcome(s, 'node scripts/x.mjs'), 'allow', 'no file');
  // The switch on auto reads none of this, as before.
  const auto = setup('auto');
  declare(auto, { spends: {} });
  assert.equal(await outcome(auto, 'node scripts/x.mjs'), 'allow');
});
test('judge by default: a stored switch that does not count, or a safety.json that cannot be read, is ask', async () => {
  const file = (text) => {
    const s = setup();
    writeFileSync(join(s.data, 'safety.json'), text);
    return s;
  };
  const cases = {
    ask: setup('ask'),
    unconfirmed: file(JSON.stringify({ version: 1, switches: { global: { approvals: 'judge' } }, log: [] })),
    ended: setup('auto until 2020-01-01T00:00'),
    'not a value': file(JSON.stringify({ version: 1, switches: { global: { approvals: null } }, log: [] })),
    'a malformed repo entry': file(JSON.stringify({ version: 1, switches: { 'repo:/gone/.git': 'ask' }, log: [] })),
    'a domain with an empty folder list': file(JSON.stringify({ version: 1, switches: { 'domain:demo': { approvals: 'ask' } }, domains: { demo: [] }, log: [] })),
    'a domain with no folder list': file(JSON.stringify({ version: 1, switches: { 'domain:demo': { approvals: 'ask' } }, log: [] })),
    'a link to a file that is gone': (() => {
      const s = setup();
      symlinkSync(join(s.home, 'gone.json'), join(s.data, 'safety.json'));
      return s;
    })(),
    'cut short': file('{"version":1,"switches":{"global":{"approvals":"as'),
    'wrong shape': file('{"switches":[]}'),
  };
  const locked = file('{}');
  chmodSync(join(locked.data, 'safety.json'), 0o000);
  if (process.getuid() !== 0) cases['no permission'] = locked;
  for (const [why, s] of Object.entries(cases)) {
    assert.ok((await outcome(s, 'npm test')).queued, why);
    assert.ok((await outcome(s, ...PUSH)).queued, why);
    assert.deepEqual([s.calls(), s.records()], [[], []], why);
  }
});

test('judge by default: a worktree moved out of its project, or without its .git, does not lose a stored ask', async () => {
  const s = setup();
  const put = (switches, domains) => writeFileSync(join(s.data, 'safety.json'), JSON.stringify({ version: 1, switches, domains, log: [] }));
  const waits = async (why, cwd = s.wt) => {
    assert.ok((await outcome(s, '', { tool_name: 'Bash', tool_input: { command: 'npm test' }, cwd })).queued, why);
    assert.deepEqual([s.calls(), s.records()], [[], []], why);
  };
  // The worktree is a link to a folder outside the project the owner's ask covers.
  const project = tempDir();
  const out = join(tempDir(), 'moved');
  cpSync(s.wt, out, { recursive: true });
  symlinkSync(out, join(project, 'w'));
  const reg = JSON.parse(readFileSync(join(s.data, 'workers.json'), 'utf8'));
  reg.workers[0].worktree = join(project, 'w');
  writeFileSync(join(s.data, 'workers.json'), JSON.stringify(reg));
  put({ 'domain:demo': { approvals: 'ask' } }, { demo: [project] });
  await waits('moved out of the project', join(project, 'w'));
  reg.workers[0].worktree = s.wt;
  writeFileSync(join(s.data, 'workers.json'), JSON.stringify(reg));
  put({ [`repo:${s.wt}/.git`]: { approvals: 'ask' } });
  renameSync(join(s.wt, '.git'), join(s.wt, 'git-off'));
  await waits('no .git');
  git(s.wt, 'init', '-q', '-b', 'main');
  put({ [`repo:${s.wt}/git-off`]: { approvals: 'ask' } });
  await waits('another .git');
});
