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

test('an outcome outside fixed / dismissed / missed is refused and nothing is written', () => {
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
  assert.deepEqual(s.checks.naming, { fixed: 0, dismissed: 2, missed: 0 });
  assert.deepEqual(s.checks['off-by-one'], { fixed: 1, dismissed: 0, missed: 0 });
  const later = JSON.parse(run(LOG, { args: ['summary', '--since', '2999-01-01'], env }).stdout);
  assert.equal(later.reviews, 0);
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

test('without --repo the repo is the git top-level folder name; --repo still wins', () => {
  const { env, file } = setup();
  const deep = join(env.HOME, 'shop-demo-api', 'src', 'deep');
  mkdirSync(join(env.HOME, 'shop-demo-api', '.git'), { recursive: true });
  mkdirSync(deep, { recursive: true });
  const call = (args) => spawnSync(process.execPath, [join(ROOT, LOG), 'add', '--depth', '1', ...args], {
    cwd: deep, env: { PATH: process.env.PATH, ...env }, input: JSON.stringify([{ check: 'a', finding: 'b', outcome: 'fixed' }]), encoding: 'utf8',
  });
  assert.equal(call([]).status, 0);
  assert.equal(call(['--repo', 'named']).status, 0);
  assert.deepEqual(lines(file).map((r) => r.repo), ['shop-demo-api', 'named']);
});
