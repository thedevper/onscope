import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { ROOT, tempDir } from './helpers.mjs';

const WORKER = join(ROOT, 'skills', 'master', 'scripts', 'worker.mjs');
const SESSION = '0f1e2d3c-aaaa-bbbb-cccc-000000000001';

// A fake `claude` on PATH: logs each call, prints a short id for --bg, lists the session for agents --json.
const FAKE = `#!/usr/bin/env node
const fs = require('node:fs');
const log = process.env.FAKE_CLAUDE_LOG;
const argv = process.argv.slice(2);
fs.appendFileSync(log, JSON.stringify({ argv, cwd: process.cwd() }) + '\\n');
if (argv[0] === '--bg') console.log('Started in the background: ab12cd34');
if (argv[0] === 'agents') {
  const bg = fs.readFileSync(log, 'utf8').trim().split('\\n').map(JSON.parse).find((c) => c.argv[0] === '--bg');
  console.log(JSON.stringify([{ id: 'zz99', sessionId: 'other', name: 'someone-else' }, { id: 'ab12cd34', sessionId: '${SESSION}', name: bg.argv[2], status: 'running' }]));
}
`;

function setup() {
  const home = tempDir();
  const bin = join(home, 'bin');
  const data = join(home, 'data');
  const repo = join(home, 'work', 'demo-api');
  mkdirSync(bin, { recursive: true });
  mkdirSync(data, { recursive: true });
  mkdirSync(repo, { recursive: true });
  writeFileSync(join(bin, 'claude'), FAKE);
  chmodSync(join(bin, 'claude'), 0o755);
  const git = (...a) => spawnSync('git', ['-c', 'user.email=test@example.test', '-c', 'user.name=test', ...a], { cwd: repo, encoding: 'utf8' });
  git('init', '-q');
  writeFileSync(join(repo, 'README.md'), 'demo\n');
  git('add', '.');
  git('commit', '-qm', 'init');
  const log = join(home, 'claude-calls.jsonl');
  const env = { PATH: `${bin}:${process.env.PATH}`, HOME: home, CLAUDE_CONFIG_DIR: join(home, 'cfg'), CLAUDE_PLUGIN_DATA: data, FAKE_CLAUDE_LOG: log };
  const calls = () => (existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').map(JSON.parse) : []);
  return { home, data, repo, env, calls, registry: join(data, 'workers.json') };
}

const BASE = ['--name', 'worker-1', '--domain', 'shop-demo', '--thread', 'thread:refund-flow', '--destination', 'a customer can request a refund', '--owns', 'api/refunds/**', '--master', 'master-session'];
const run = (s, args) => {
  const res = spawnSync(process.execPath, [WORKER, '--repo', s.repo, ...args], { env: s.env, encoding: 'utf8' });
  return { code: res.status, stdout: res.stdout, stderr: res.stderr };
};

test('starts the worker with exactly `claude --bg --name <n> --permission-mode default` in its own worktree', () => {
  const s = setup();
  const res = run(s, BASE);
  assert.equal(res.code, 0, res.stderr);
  const [bg, ...rest] = s.calls();
  assert.deepEqual(bg.argv.slice(0, 5), ['--bg', '--name', 'worker-1', '--permission-mode', 'default']);
  assert.equal(bg.argv.length, 6, 'the only other argument is the brief');
  const worktree = join(s.home, 'work', 'demo-api-wt', 'worker-1');
  assert.equal(bg.cwd, realpathSync(worktree));
  const branch = spawnSync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: worktree, encoding: 'utf8' }).stdout.trim();
  assert.equal(branch, 'onscope/worker-1');
  assert.ok(rest.every((c) => c.argv[0] === 'agents'), 'after the start only lookups');
  assert.match(res.stdout, /worker-1/);
});

test('the brief carries the destination, domain, thread id and owned files', () => {
  const s = setup();
  assert.equal(run(s, BASE).code, 0);
  const brief = s.calls()[0].argv[5];
  for (const want of ['a customer can request a refund', 'shop-demo', 'thread:refund-flow', 'api/refunds/**', 'waiting_on_owner']) assert.ok(brief.includes(want), want);
  assert.doesNotMatch(brief, /\{\{\w+\}\}/, 'no placeholder left unfilled');
});

test('the registry entry is written atomically with the real session id, keeping other entries', () => {
  const s = setup();
  const other = { name: 'worker-0', session: 'old', master: 'm', repo: 'x', worktree: '/x', thread: 'thread:x', started: '2026-11-01T09:00:00+07:00' };
  writeFileSync(s.registry, JSON.stringify({ version: 1, workers: [other] }));
  assert.equal(run(s, BASE).code, 0);
  const reg = JSON.parse(readFileSync(s.registry, 'utf8'));
  assert.equal(reg.version, 1);
  assert.deepEqual(reg.workers[0], other);
  const w = reg.workers[1];
  assert.deepEqual(
    { ...w, started: undefined },
    { name: 'worker-1', session: SESSION, master: 'master-session', repo: 'demo-api', worktree: realpathSync(join(s.home, 'work', 'demo-api-wt', 'worker-1')), thread: 'thread:refund-flow', started: undefined },
  );
  assert.match(w.started, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d[+-]\d\d:\d\d$/);
  assert.deepEqual(readdirSync(s.data), ['workers.json'], 'no temp file left behind');
  const src = readFileSync(WORKER, 'utf8');
  assert.match(src, /import \{[^}]*writeJsonAtomic[^}]*\} from '..\/..\/..\/scripts\/lib\/io\.mjs'/);
  assert.doesNotMatch(src, /writeFileSync|appendFileSync|createWriteStream/, 'every write goes through writeJsonAtomic');
});

test('--dry-run prints the plan and starts nothing, creates no worktree and writes no registry', () => {
  const s = setup();
  const res = run(s, [...BASE, '--dry-run']);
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
  assert.deepEqual(JSON.parse(readFileSync(s.registry, 'utf8')).workers, []);
});

test('the master skill: short description, and the eval regex finds its one-line summary', () => {
  const skill = readFileSync(join(ROOT, 'skills', 'master', 'SKILL.md'), 'utf8');
  const desc = /^description: (.*)$/m.exec(skill)[1];
  assert.ok(desc.length <= 300, `description is ${desc.length} chars`);
  assert.match(skill, /scripts\/worker\.mjs" --repo/);
  assert.match(skill, /--dry-run/);
  const grader = readFileSync(join(ROOT, 'evals', 'master-split', 'graders', 'started-line.md'), 'utf8');
  const re = new RegExp(/^pattern: '(.*)'$/m.exec(grader)[1]);
  const fixture = 'Here is the plan.\nDry run - Started 2 workers: api-refunds (shop-api, owns handlers/refunds.go) → customers can ask for a refund; web-refunds (shop-web, owns orders.tsx) → a Request refund button on the orders page.\n';
  assert.match(fixture, re);
  assert.doesNotMatch('Started 1 workers: api-refunds (shop-api) → refunds.', re);
  assert.doesNotMatch('I would start two workers, one in shop-api and one in shop-web.', re);
});
