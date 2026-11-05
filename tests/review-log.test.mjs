import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { spawnSync } from 'node:child_process';
import { ROOT, run, tempDir } from './helpers.mjs';

const LOG = 'skills/review/scripts/log.mjs';
const ISO_ZONE = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?[+-]\d\d:\d\d$/;

function setup() {
  const home = tempDir();
  const cfg = join(home, 'cfg');
  return { env: { HOME: home, CLAUDE_CONFIG_DIR: cfg }, file: join(cfg, 'onscope', 'review-log.jsonl') };
}

const add = (env, args, findings) => run(LOG, { args: ['add', ...args], env, input: JSON.stringify(findings) });
const lines = (file) => readFileSync(file, 'utf8').trim().split('\n').map((l) => JSON.parse(l));

test('add writes one JSONL line per finding with the fixed schema', () => {
  const { env, file } = setup();
  const res = add(env, ['--repo', 'shop-demo-api', '--depth', '1'], [
    { check: 'off-by-one', finding: 'loop runs one past the end', outcome: 'fixed' },
    { check: 'test-hygiene', finding: 'test can never fail', outcome: 'dismissed' },
  ]);
  assert.equal(res.code, 0, res.stderr);
  const rows = lines(file);
  assert.equal(rows.length, 2);
  for (const r of rows) {
    assert.deepEqual(Object.keys(r).sort(), ['check', 'date', 'depth', 'finding', 'outcome', 'repo']);
    assert.match(r.date, ISO_ZONE);
    assert.equal(r.repo, 'shop-demo-api');
    assert.equal(r.depth, 1);
  }
  assert.equal(rows[0].date, rows[1].date, 'one review shares one date');
  assert.deepEqual(rows.map((r) => r.outcome), ['fixed', 'dismissed']);
});

test('an outcome outside the five is refused and nothing is written', () => {
  const { env, file } = setup();
  const res = add(env, ['--repo', 'r', '--depth', '2'], [
    { check: 'a', finding: 'b', outcome: 'fixed' },
    { check: 'a', finding: 'b', outcome: 'ignored' },
  ]);
  assert.notEqual(res.code, 0);
  assert.match(res.stderr, /outcome/);
  assert.equal(existsSync(file), false);
});

test('a depth outside 0-2, a missing check or bad stdin is refused', () => {
  const { env, file } = setup();
  assert.notEqual(add(env, ['--repo', 'r', '--depth', '3'], [{ check: 'a', finding: 'b', outcome: 'fixed' }]).code, 0);
  assert.notEqual(add(env, ['--repo', 'r', '--depth', '1'], [{ finding: 'b', outcome: 'fixed' }]).code, 0);
  assert.notEqual(run(LOG, { args: ['add', '--repo', 'r', '--depth', '1'], env, input: 'not json' }).code, 0);
  assert.equal(existsSync(file), false);
});

test('a finding is kept to one line, and one holding a credential shape is dropped', () => {
  const { env, file } = setup();
  const res = add(env, ['--repo', 'r', '--depth', '0'], [
    { check: 'a', finding: 'first\nsecond', outcome: 'missed' },
    { check: 'b', finding: 'leaked AKIAABCDEFGHIJKLMNOP in config', outcome: 'fixed' },
  ]);
  assert.equal(res.code, 0, res.stderr);
  const rows = lines(file);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].finding, 'first ⏎ second');
  assert.match(res.stderr, /dropped/);
});

test('the log goes to <config dir>/onscope even when CLAUDE_PLUGIN_DATA is set', () => {
  const home = tempDir();
  const cfg = join(home, 'cfg');
  const env = { HOME: home, CLAUDE_CONFIG_DIR: cfg, CLAUDE_PLUGIN_DATA: join(home, 'plugin-data') };
  const res = add(env, ['--repo', 'r', '--depth', '1'], [{ check: 'a', finding: 'b', outcome: 'fixed' }]);
  assert.equal(res.code, 0, res.stderr);
  assert.equal(lines(join(cfg, 'onscope', 'review-log.jsonl')).length, 1);
  assert.equal(existsSync(join(home, 'plugin-data')), false);
});

test('summary counts reviews and outcomes per check, optionally since a date', () => {
  const { env } = setup();
  add(env, ['--repo', 'r', '--depth', '1'], [
    { check: 'naming', finding: 'x', outcome: 'dismissed' },
    { check: 'off-by-one', finding: 'y', outcome: 'fixed' },
  ]);
  add(env, ['--repo', 'r', '--depth', '2'], [{ check: 'naming', finding: 'z', outcome: 'dismissed' }]);
  const res = run(LOG, { args: ['summary'], env });
  assert.equal(res.code, 0, res.stderr);
  const s = JSON.parse(res.stdout);
  assert.equal(s.reviews, 2);
  assert.deepEqual(s.checks.naming, { fixed: 0, reported: 0, carded: 0, dismissed: 2, missed: 0, real: 0 });
  assert.deepEqual(s.checks['off-by-one'], { fixed: 1, reported: 0, carded: 0, dismissed: 0, missed: 0, real: 1 });
  const later = JSON.parse(run(LOG, { args: ['summary', '--since', '2999-01-01'], env }).stdout);
  assert.equal(later.reviews, 0);
});

test('add accepts all five outcomes; summary counts each and real = fixed + reported + carded', () => {
  const { env, file } = setup();
  const outcomes = ['fixed', 'reported', 'carded', 'dismissed', 'missed'];
  const res = add(env, ['--repo', 'r', '--depth', '1'], outcomes.map((outcome) => ({ check: 'bugs', finding: outcome, outcome })));
  assert.equal(res.code, 0, res.stderr);
  assert.deepEqual(lines(file).map((r) => r.outcome), outcomes);
  add(env, ['--repo', 'r', '--depth', '2'], [{ check: 'bugs', finding: 'again', outcome: 'reported' }]);
  const s = JSON.parse(run(LOG, { args: ['summary'], env }).stdout);
  assert.deepEqual(s.checks.bugs, { fixed: 1, reported: 2, carded: 1, dismissed: 1, missed: 1, real: 4 });
});

test('old log lines (fixed / dismissed / missed only) still read, new outcomes at zero', () => {
  const { env, file } = setup();
  mkdirSync(join(file, '..'), { recursive: true });
  const row = (outcome) => JSON.stringify({ date: '2026-11-01T10:00:00.000+07:00', repo: 'r', depth: 1, check: 'old', finding: 'f', outcome });
  writeFileSync(file, ['fixed', 'dismissed', 'missed', 'ignored'].map(row).join('\n') + '\n');
  const s = JSON.parse(run(LOG, { args: ['summary'], env }).stdout);
  assert.equal(s.reviews, 1);
  assert.deepEqual(s.checks.old, { fixed: 1, reported: 0, carded: 0, dismissed: 1, missed: 1, real: 1 });
});

test('a check named like an Object member (constructor, __proto__) is still counted', () => {
  const { env } = setup();
  add(env, ['--repo', 'r', '--depth', '1'], [
    { check: 'constructor', finding: 'a', outcome: 'fixed' },
    { check: '__proto__', finding: 'b', outcome: 'carded' },
  ]);
  const s = JSON.parse(run(LOG, { args: ['summary'], env }).stdout);
  assert.deepEqual(Object.keys(s.checks), ['constructor', '__proto__']);
  assert.equal(s.checks.constructor.fixed, 1);
  assert.equal(Object.getOwnPropertyDescriptor(s.checks, '__proto__').value.real, 1);
});

test('summary with no log yet reports zero', () => {
  const { env } = setup();
  const res = run(LOG, { args: ['summary'], env });
  assert.equal(res.code, 0, res.stderr);
  assert.deepEqual(JSON.parse(res.stdout), { reviews: 0, checks: {} });
});

test('an unwritable data dir gives one plain error line, not a stack trace', () => {
  const home = tempDir();
  const blocker = join(home, 'not-a-dir');
  writeFileSync(blocker, '');
  const res = add({ HOME: home, CLAUDE_CONFIG_DIR: blocker }, ['--repo', 'r', '--depth', '1'], [{ check: 'a', finding: 'b', outcome: 'fixed' }]);
  assert.equal(res.code, 1);
  assert.match(res.stderr, /^review log: could not write /);
  assert.doesNotMatch(res.stderr, /at .*log\.mjs/);
});

test('a credential past the 300-char cut, or in the repo name, still drops the finding', () => {
  const { env, file } = setup();
  const long = `${'x'.repeat(290)} AKIAABCDEFGHIJKLMNOP`;
  const res = add(env, ['--repo', 'r', '--depth', '1'], [{ check: 'a', finding: long, outcome: 'fixed' }]);
  assert.equal(res.code, 0, res.stderr);
  assert.equal(existsSync(file), false, 'a cut-off key prefix is never written');
  add(env, ['--repo', 'token=abcdefgh12345678', '--depth', '1'], [{ check: 'a', finding: 'b', outcome: 'fixed' }]);
  assert.equal(existsSync(file), false);
});

test('an unknown option is one plain error line', () => {
  const { env } = setup();
  const res = add(env, ['--repo', 'r', '--depth', '1', '--bogus'], []);
  assert.equal(res.code, 1);
  assert.match(res.stderr, /^review log: /);
  assert.doesNotMatch(res.stderr, /at .*node:/);
});

test('a date-only --since means local midnight; rows with a bad date or check are skipped', () => {
  const { env, file } = setup();
  mkdirSync(join(file, '..'), { recursive: true });
  const row = (date, check) => JSON.stringify({ date, repo: 'r', depth: 1, check, finding: 'f', outcome: 'fixed' });
  writeFileSync(file, [
    row('2026-10-31T23:00:00.000+07:00', 'before'),
    row('2026-11-01T03:00:00.000+07:00', 'after'),
    row('not a date', 'bad-date'),
    row('2026-11-02T03:00:00.000+07:00', { not: 'a string' }),
  ].join('\n') + '\n');
  const res = run(LOG, { args: ['summary', '--since', '2026-11-01'], env: { ...env, TZ: 'Asia/Bangkok' } });
  assert.equal(res.code, 0, res.stderr);
  const s = JSON.parse(res.stdout);
  assert.deepEqual(Object.keys(s.checks), ['after']);
  assert.equal(s.reviews, 1);
});

test('a key joined back together by removing a <private> span is still dropped', () => {
  const { env, file } = setup();
  const res = add(env, ['--repo', 'r', '--depth', '1'], [{ check: 'a', finding: 'see AKIA<private>x</private>ABCDEFGHIJKLMNOP', outcome: 'fixed' }]);
  assert.equal(res.code, 0, res.stderr);
  assert.equal(existsSync(file), false);
  assert.match(res.stderr, /dropped/);
});

test('a partial --since (YYYY or YYYY-MM) means local time too', () => {
  const { env, file } = setup();
  mkdirSync(join(file, '..'), { recursive: true });
  const row = (date, check) => JSON.stringify({ date, repo: 'r', depth: 1, check, finding: 'f', outcome: 'fixed' });
  writeFileSync(file, [
    row('2025-12-31T23:00:00.000+07:00', 'old-year'),
    row('2026-01-01T03:00:00.000+07:00', 'new-year'),
    row('2026-10-31T23:00:00.000+07:00', 'october'),
    row('2026-11-01T03:00:00.000+07:00', 'november'),
  ].join('\n') + '\n');
  const sum = (since) => JSON.parse(run(LOG, { args: ['summary', '--since', since], env: { ...env, TZ: 'Asia/Bangkok' } }).stdout);
  assert.deepEqual(Object.keys(sum('2026').checks), ['new-year', 'october', 'november']);
  assert.deepEqual(Object.keys(sum('2026-11').checks), ['november']);
});

// A real repo: git init, one commit. Identity comes from -c so the temp HOME needs no config.
function gitRepo(dir, env) {
  const git = (cwd, ...args) => {
    const r = spawnSync('git', ['-c', 'user.email=t@example.test', '-c', 'user.name=t', ...args], { cwd, env: { PATH: process.env.PATH, ...env }, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
  };
  mkdirSync(join(dir, 'src', 'deep'), { recursive: true });
  writeFileSync(join(dir, 'src', 'a.txt'), 'a\n');
  git(dir, 'init', '-q');
  git(dir, 'add', '-A');
  git(dir, 'commit', '-qm', 'one');
  return git;
}

function addFrom(cwd, env, args = []) {
  return spawnSync(process.execPath, [join(ROOT, LOG), 'add', '--depth', '1', ...args], {
    cwd, env: { PATH: process.env.PATH, ...env }, input: JSON.stringify([{ check: 'a', finding: 'b', outcome: 'fixed' }]), encoding: 'utf8',
  });
}

test('without --repo the repo is the repository name, from any subfolder; --repo still wins', () => {
  const { env, file } = setup();
  const repo = join(env.HOME, 'shop-demo-api');
  gitRepo(repo, env);
  assert.equal(addFrom(join(repo, 'src', 'deep'), env).status, 0);
  assert.equal(addFrom(join(repo, 'src', 'deep'), env, ['--repo', 'named']).status, 0);
  assert.deepEqual(lines(file).map((r) => r.repo), ['shop-demo-api', 'named']);
});

test('in a linked worktree the repo is the repository name, not the worktree folder', () => {
  const { env, file } = setup();
  const repo = join(env.HOME, 'shop-demo-api');
  const git = gitRepo(repo, env);
  const wt = join(env.HOME, 'wt-feature');
  git(repo, 'worktree', 'add', '-q', wt);
  const res = addFrom(join(wt, 'src'), env); // src holds a tracked file, so the worktree has it
  assert.equal(res.status, 0, res.stderr);
  assert.deepEqual(lines(file).map((r) => r.repo), ['shop-demo-api']);
});

test('outside any repo the repo is the current folder name', () => {
  const { env, file } = setup();
  const dir = join(env.HOME, 'loose-folder');
  mkdirSync(dir, { recursive: true });
  assert.equal(addFrom(dir, { ...env, GIT_CEILING_DIRECTORIES: env.HOME }).status, 0);
  assert.deepEqual(lines(file).map((r) => r.repo), ['loose-folder']);
});

test('--since with an out-of-range month or day is refused, not rolled over', () => {
  const { env } = setup();
  for (const bad of ['2026-13', '2026-00', '2026-02-31', '2026-11-00', '2026-04-31']) {
    const res = run(LOG, { args: ['summary', '--since', bad], env });
    assert.equal(res.code, 1, `${bad} is refused`);
    assert.match(res.stderr, /^review log: --since/);
  }
  assert.equal(run(LOG, { args: ['summary', '--since', '2028-02-29'], env }).code, 0, 'a real leap day is fine');
});

test('the repo name never comes from a dotfiles repo at HOME: below HOME it is the folder\'s own name (M2 sweep)', () => {
  const { env, file } = setup();
  const home = env.HOME;
  const git = (cwd, ...args) => spawnSync('git', args, { cwd, env: { PATH: process.env.PATH, HOME: home } });
  git(home, 'init', '-q');
  const notes = join(home, 'notes', 'sub');
  mkdirSync(notes, { recursive: true });
  const proj = join(home, 'work', 'shop-demo-api');
  mkdirSync(join(proj, 'src'), { recursive: true });
  git(proj, 'init', '-q');
  const addIn = (cwd) => spawnSync(process.execPath, [join(ROOT, LOG), 'add', '--depth', '0'], { cwd, env: { PATH: process.env.PATH, ...env }, input: JSON.stringify([{ check: 'a', finding: 'b', outcome: 'fixed' }]), encoding: 'utf8' });
  for (const cwd of [notes, join(proj, 'src')]) assert.equal(addIn(cwd).status, 0);
  assert.deepEqual(lines(file).map((r) => r.repo), ['sub', 'shop-demo-api']);
});

test('from HOME itself or a folder above it, the repo is named "unknown" (fix-residuals LOW)', () => {
  const { env, file } = setup();
  const home = env.HOME;
  spawnSync('git', ['init', '-q'], { cwd: home, env: { PATH: process.env.PATH, HOME: home } });
  const addIn = (cwd) => spawnSync(process.execPath, [join(ROOT, LOG), 'add', '--depth', '0'], { cwd, env: { PATH: process.env.PATH, ...env }, input: JSON.stringify([{ check: 'a', finding: 'b', outcome: 'fixed' }]), encoding: 'utf8' });
  for (const cwd of [home, join(home, '..')]) assert.equal(addIn(cwd).status, 0);
  assert.deepEqual(lines(file).map((r) => r.repo), ['unknown', 'unknown']);
});
