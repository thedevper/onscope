import assert from 'node:assert/strict';
import { appendFileSync, existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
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
const summarize = (env) => JSON.parse(run(LOG, { args: ['summary'], env }).stdout);

test('add writes one JSONL line per finding with the fixed schema', () => {
  const { env, file } = setup();
  const res = add(env, ['--repo', 'shop-demo-api', '--depth', '1'], [
    { check: 'code-review', kind: 'off-by-one', finding: 'loop runs one past the end', outcome: 'fixed' },
    { check: 'test-hygiene', finding: 'test can never fail', outcome: 'dismissed' },
  ]);
  assert.equal(res.code, 0, res.stderr);
  const rows = lines(file);
  assert.equal(rows.length, 2);
  assert.deepEqual(Object.keys(rows[0]).sort(), ['check', 'date', 'depth', 'finding', 'kind', 'outcome', 'repo']);
  assert.equal(rows[0].kind, 'off-by-one');
  assert.equal('kind' in rows[1], false, 'no kind given, none written');
  assert.equal(res.stderr, '', 'fixed names give no warning');
  for (const r of rows) {
    assert.match(r.date, ISO_ZONE);
    assert.equal(r.repo, 'shop-demo-api');
    assert.equal(r.depth, 1);
  }
  assert.equal(rows[0].date, rows[1].date, 'one review shares one date');
  assert.deepEqual(rows.map((r) => r.outcome), ['fixed', 'dismissed']);
});

test('--model is kept on each row of that review; none given writes none; a bad one is refused (#659)', () => {
  const { env, file } = setup();
  const one = [{ check: 'code-review', finding: 'loop runs one past the end', outcome: 'fixed' }];
  assert.equal(add(env, ['--repo', 'shop-demo-api', '--depth', '1', '--model', 'sonnet'], [...one, ...one]).code, 0);
  assert.equal(add(env, ['--repo', 'shop-demo-api', '--depth', '1'], one).code, 0);
  assert.deepEqual(lines(file).map((r) => r.model), ['sonnet', 'sonnet', undefined]);
  // One it cannot read is said and left off: the findings are never lost over it.
  const bad = add(env, ['--repo', 'shop-demo-api', '--depth', '1', '--model', 'gpt-5 --x'], one);
  assert.equal(bad.code, 0, bad.stderr);
  assert.match(bad.stderr, /--model must be a Claude Code model alias.*written without it/);
  assert.deepEqual(lines(file).map((r) => r.model), ['sonnet', 'sonnet', undefined, undefined]);
  // Every name `claude --model` takes is kept: the aliases opusplan and default, a full id, the 1M suffix, any case,
  // a Bedrock id or ARN and a Vertex id.
  const good = ['opusplan', 'default', 'claude-opus-5-5', 'sonnet[1m]', 'Opus', 'us.anthropic.claude-sonnet-5-5-v1:0', 'arn:aws:bedrock:us-east-1:111122223333:inference-profile/us.anthropic.claude-opus-5-5-v1:0', 'claude-sonnet-5-5@20261001'];
  for (const m of good) assert.equal(add(env, ['--repo', 'shop-demo-api', '--depth', '1', '--model', m], one).code, 0, m);
  assert.deepEqual(lines(file).slice(4).map((r) => r.model), good);
  // Only add reads it: a summary is never filtered by it.
  assert.match(run(LOG, { args: ['summary', '--model', 'sonnet'], env }).stderr, /--model is read only by add/);
});

test('the model check refuses a flag, a shell word, whitespace, look-alike letters and a token past 120 characters (#659)', async () => {
  const { isModel, MODEL_MAX } = await import(join(ROOT, 'scripts', 'lib', 'model.mjs'));
  assert.equal(MODEL_MAX, 120);
  for (const ok of ['sonnet', 'Opus', 'opus[1m]', 'claude-opus-5-5', 'us.anthropic.claude-x-v1:0', `${'a'.repeat(114)}claude`]) assert.equal(isModel(ok), true, ok);
  const bad = ['', '-claude', '--model=claude', '.claude', '../claude', 'claude;rm', 'claude x', 'claude\n', 'sonnet\n', 'claude-$(id)', 'claude`id`', 'sonnet[2m]', 'ｃｌａｕｄｅ', 'clаude', 'gpt-5', `${'a'.repeat(115)}claude`, null];
  for (const b of bad) assert.equal(isModel(b), false, JSON.stringify(b));
});

test('an outcome outside the five is refused and nothing is written', () => {
  const { env, file } = setup();
  const res = add(env, ['--repo', 'r', '--depth', '2'], [
    { check: 'guards', finding: 'b', outcome: 'fixed' },
    { check: 'guards', finding: 'b', outcome: 'ignored' },
  ]);
  assert.notEqual(res.code, 0);
  assert.match(res.stderr, /outcome/);
  assert.equal(existsSync(file), false);
});

test('a depth outside 0-2, a missing check or bad stdin is refused', () => {
  const { env, file } = setup();
  assert.notEqual(add(env, ['--repo', 'r', '--depth', '3'], [{ check: 'guards', finding: 'b', outcome: 'fixed' }]).code, 0);
  assert.notEqual(add(env, ['--repo', 'r', '--depth', '1'], [{ finding: 'b', outcome: 'fixed' }]).code, 0);
  assert.notEqual(run(LOG, { args: ['add', '--repo', 'r', '--depth', '1'], env, input: 'not json' }).code, 0);
  assert.equal(existsSync(file), false);
});

test('a finding is kept to one line, and one holding a credential shape is dropped', () => {
  const { env, file } = setup();
  const res = add(env, ['--repo', 'r', '--depth', '0'], [
    { check: 'guards', finding: 'first\nsecond', outcome: 'missed' },
    { check: 'code-review', finding: 'leaked AKIAABCDEFGHIJKLMNOP in config', outcome: 'fixed' },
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
  const res = add(env, ['--repo', 'r', '--depth', '1'], [{ check: 'guards', finding: 'b', outcome: 'fixed' }]);
  assert.equal(res.code, 0, res.stderr);
  assert.equal(lines(join(cfg, 'onscope', 'review-log.jsonl')).length, 1);
  assert.equal(existsSync(join(home, 'plugin-data')), false);
});

test('summary counts reviews and outcomes per check, optionally since a date', () => {
  const { env } = setup();
  add(env, ['--repo', 'r', '--depth', '1'], [
    { check: 'simplify', kind: 'naming', finding: 'x', outcome: 'dismissed' },
    { check: 'code-review', finding: 'y', outcome: 'fixed' },
  ]);
  add(env, ['--repo', 'r', '--depth', '2'], [{ check: 'simplify', kind: 'naming', finding: 'z', outcome: 'dismissed' }]);
  const res = run(LOG, { args: ['summary'], env });
  assert.equal(res.code, 0, res.stderr);
  const s = JSON.parse(res.stdout);
  assert.equal(s.reviews, 2);
  const naming = { fixed: 0, reported: 0, carded: 0, nit: 0, dismissed: 2, missed: 0, real: 0 };
  assert.deepEqual(s.checks.simplify, { ...naming, dups: 0, unique_real: 0, kinds: { naming } });
  assert.deepEqual(s.checks['code-review'], { fixed: 1, reported: 0, carded: 0, nit: 0, dismissed: 0, missed: 0, real: 1, dups: 0, unique_real: 1, kinds: {} });
  const later = JSON.parse(run(LOG, { args: ['summary', '--since', '2999-01-01'], env }).stdout);
  assert.equal(later.reviews, 0);
});

test('add accepts all six outcomes; summary counts each and real = fixed + reported + carded', () => {
  const { env, file } = setup();
  const outcomes = ['fixed', 'reported', 'carded', 'nit', 'dismissed', 'missed'];
  const res = add(env, ['--repo', 'r', '--depth', '1'], outcomes.map((outcome) => ({ check: 'guards', finding: outcome, outcome })));
  assert.equal(res.code, 0, res.stderr);
  assert.deepEqual(lines(file).map((r) => r.outcome), outcomes);
  add(env, ['--repo', 'r', '--depth', '2'], [{ check: 'guards', finding: 'again', outcome: 'reported' }]);
  const s = JSON.parse(run(LOG, { args: ['summary'], env }).stdout);
  assert.deepEqual(s.checks.guards, { fixed: 1, reported: 2, carded: 1, nit: 1, dismissed: 1, missed: 1, real: 4, dups: 0, unique_real: 4, kinds: {} });
});

test('dup_of keeps the earlier finding\'s check on the row; summary counts dups and unique_real per check', () => {
  const { env, file } = setup();
  const res = add(env, ['--repo', 'r', '--depth', '2'], [
    { check: 'destination', finding: 'a', outcome: 'fixed' },
    { check: 'second-reviewer', finding: 'a again', outcome: 'fixed', dup_of: 1 },
    { check: 'second-reviewer', finding: 'new', outcome: 'reported' },
    { check: 'other', kind: 'gemini/x: y', finding: 'b', outcome: 'dismissed', dup_of: 2 },
    { check: 'other', kind: 'gemini/x: y', finding: 'a thrice', outcome: 'carded', dup_of: null },
  ]);
  assert.equal(res.code, 0, res.stderr);
  const rows = lines(file);
  assert.deepEqual(rows.map((r) => r.dup_of), [undefined, 'destination', undefined, 'second-reviewer', undefined]);
  const c = summarize(env).checks;
  assert.deepEqual([c.destination.dups, c.destination.unique_real], [0, 1]);
  assert.deepEqual([c['second-reviewer'].dups, c['second-reviewer'].unique_real, c['second-reviewer'].real], [1, 1, 2]);
  assert.deepEqual([c.other.dups, c.other.unique_real], [1, 1], 'a dismissed dup is a dup, not a unique real');
});

test('a repeat of a finding dropped for a credential shape is no repeat: it stands in for it', () => {
  const { env, file } = setup();
  const key = ['gh', 'p_', 'a1B2'.repeat(9)].join('');
  const res = add(env, ['--repo', 'r', '--depth', '2'], [
    { check: 'destination', finding: `token ${key}`, outcome: 'fixed' },
    { check: 'second-reviewer', finding: 'a again', outcome: 'fixed', dup_of: 1 },
    { check: 'guards', finding: 'a thrice', outcome: 'fixed', dup_of: 1 },
  ]);
  assert.equal(res.code, 0, res.stderr);
  assert.deepEqual(lines(file).map((r) => [r.check, r.dup_of]), [['second-reviewer', undefined], ['guards', 'second-reviewer']]);
  const c = summarize(env).checks;
  assert.deepEqual([c['second-reviewer'].unique_real, c.guards.dups, c.guards.unique_real], [1, 1, 0]);
});

test('a nit is counted as a nit, never as real, so a check that finds only nits can be retired', () => {
  const { env } = setup();
  assert.equal(add(env, ['--repo', 'r', '--depth', '1'], [{ check: 'least-code', kind: 'naming', finding: 'a', outcome: 'nit' }]).code, 0);
  const c = summarize(env).checks['least-code'];
  assert.deepEqual([c.nit, c.real, c.unique_real, c.kinds.naming.nit, c.kinds.naming.real], [1, 0, 0, 1, 0]);
});

test('dup_of pointing at itself, forward, out of range or not a whole number refuses the add and writes nothing', () => {
  for (const dup_of of [2, 3, 99, 0, -1, 1.5, '1', true]) {
    const { env, file } = setup();
    const res = add(env, ['--repo', 'r', '--depth', '1'], [
      { check: 'guards', finding: 'a', outcome: 'fixed' },
      { check: 'guards', finding: 'b', outcome: 'fixed', dup_of },
    ]);
    assert.notEqual(res.code, 0, `dup_of ${JSON.stringify(dup_of)}`);
    assert.match(res.stderr, /finding 2: dup_of/);
    assert.equal(existsSync(file), false);
  }
  const { env } = setup();
  const fwd = add(env, ['--repo', 'r', '--depth', '1'], [{ check: 'guards', finding: 'a', outcome: 'fixed', dup_of: 2 }, { check: 'guards', finding: 'b', outcome: 'fixed' }]);
  assert.match(fwd.stderr, /finding 1: dup_of 2 must point at an earlier finding, not a later one/);
});

test('old log lines (fixed / dismissed / missed only) still read, new outcomes at zero', () => {
  const { env, file } = setup();
  mkdirSync(join(file, '..'), { recursive: true });
  const row = (outcome) => JSON.stringify({ date: '2026-11-01T10:00:00.000+07:00', repo: 'r', depth: 1, check: 'guards', finding: 'f', outcome });
  writeFileSync(file, ['fixed', 'dismissed', 'missed', 'ignored'].map(row).join('\n') + '\n');
  const s = JSON.parse(run(LOG, { args: ['summary'], env }).stdout);
  assert.equal(s.reviews, 1);
  assert.deepEqual(s.checks.guards, { fixed: 1, reported: 0, carded: 0, nit: 0, dismissed: 1, missed: 1, real: 1, dups: 0, unique_real: 1, kinds: {} });
});

test('a kind named like an Object member (constructor, __proto__) is still counted', () => {
  // __proto__ folds to proto (underscores are separators), so no kind key can be __proto__; constructor still can
  const { env } = setup();
  add(env, ['--repo', 'r', '--depth', '1'], [
    { check: 'constructor', finding: 'a', outcome: 'fixed' },
    { check: 'guards', kind: '__proto__', finding: 'b', outcome: 'carded' },
    { check: 'guards', kind: 'constructors', finding: 'c', outcome: 'carded' },
  ]);
  const s = JSON.parse(run(LOG, { args: ['summary'], env }).stdout);
  assert.deepEqual(Object.keys(s.checks), ['other', 'guards']);
  assert.equal(s.checks.other.kinds.constructor.fixed, 1);
  assert.equal(s.checks.guards.kinds.proto.real, 1);
  assert.equal(Object.getOwnPropertyDescriptor(s.checks.guards.kinds, 'constructor').value.real, 1, 'constructors folds to constructor, still its own key');
});

test('a check outside the fixed list is logged as other, its name kept as kind, with one warning line', () => {
  const { env, file } = setup();
  const res = add(env, ['--repo', 'r', '--depth', '2'], [
    { check: 'wrong-logic', finding: 'inverted condition', outcome: 'fixed' },
    { check: 'logic', kind: 'pane', finding: 'pane total sums the wrong column', outcome: 'fixed' },
    { check: 'Guards ', finding: 'case and spaces fold to the fixed name', outcome: 'fixed' },
    { check: 'other', kind: 'docs', finding: 'stale count', outcome: 'carded' },
  ]);
  assert.equal(res.code, 0, res.stderr);
  assert.deepEqual(lines(file).map((r) => [r.check, r.kind]), [['other', 'wrong-logic'], ['other', 'logic / pane'], ['guards', undefined], ['other', 'docs']]);
  const warn = res.stderr.trim().split('\n');
  assert.equal(warn.length, 1);
  assert.match(warn[0], /^review log: .*'other'.*: wrong-logic, logic \(checks: destination, /);
});

test('a kind that is not a string is refused; a credential in the kind drops the finding', () => {
  const { env, file } = setup();
  assert.notEqual(add(env, ['--repo', 'r', '--depth', '1'], [{ check: 'guards', kind: 3, finding: 'b', outcome: 'fixed' }]).code, 0);
  assert.equal(existsSync(file), false);
  const res = add(env, ['--repo', 'r', '--depth', '1'], [{ check: 'guards', kind: 'AKIAABCDEFGHIJKLMNOP', finding: 'b', outcome: 'fixed' }]);
  assert.match(res.stderr, /dropped/);
  assert.equal(existsSync(file), false);
});

test('a dropped finding\'s check name is never echoed in the warning; kind null is no kind', () => {
  const { env, file } = setup();
  const res = add(env, ['--repo', 'r', '--depth', '1'], [
    { check: 'token=abcdefgh12345678', finding: 'b', outcome: 'fixed' },
    { check: 'guards', kind: null, finding: 'c', outcome: 'fixed' },
  ]);
  assert.equal(res.code, 0, res.stderr);
  assert.doesNotMatch(res.stderr, /abcdefgh/);
  assert.doesNotMatch(res.stderr, /'other'/);
  assert.deepEqual(lines(file).map((r) => [r.check, r.kind]), [['guards', undefined]]);
});

test('a long free-text check keeps the given kind; a private-only check is logged as other, not refused', () => {
  const { env, file } = setup();
  const res = add(env, ['--repo', 'r', '--depth', '1'], [
    { check: 'x'.repeat(200), kind: 'off-by-one', finding: 'b', outcome: 'fixed' },
    { check: '<private>client</private>', finding: 'c', outcome: 'fixed' },
  ]);
  assert.equal(res.code, 0, res.stderr);
  const rows = lines(file);
  assert.equal(rows[0].kind, `${'x'.repeat(80)} / off-by-one`);
  assert.deepEqual([rows[1].check, rows[1].kind], ['other', undefined]);
  assert.doesNotMatch(res.stderr, /client/);
});

test('lines in the real log shape: a fixed name with a kind, an old free-text name, and an old fixed name, read together', () => {
  const { env, file } = setup();
  mkdirSync(join(file, '..'), { recursive: true });
  writeFileSync(file, [
    '{"date":"2026-11-07T16:48:35.572+07:00","repo":"shop-demo-api","depth":2,"check":"destination","finding":"docs do not list the new cache file","outcome":"carded"}',
    '{"date":"2026-11-07T16:48:35.572+07:00","repo":"shop-demo-api","depth":2,"check":"simplification","finding":"a Set replaces the manual dedupe loop","outcome":"fixed"}',
    '{"date":"2026-11-06T09:12:01.004+07:00","repo":"shop-demo-api","depth":1,"check":"altitude","finding":"helper belongs in lib","outcome":"dismissed"}',
    '{"date":"2026-11-06T09:12:01.004+07:00","repo":"shop-demo-api","depth":1,"check":"altitude","finding":"second one","outcome":"dismissed"}',
    '{"date":"2026-11-08T10:00:00.000+07:00","repo":"shop-demo-api","depth":1,"check":"simplify","kind":"altitude","finding":"helper at the wrong layer","outcome":"dismissed"}',
    '{"date":"2026-11-06T09:12:01.004+07:00","repo":"shop-demo-api","depth":1,"check":"logic","finding":"inverted condition","outcome":"fixed"}',
  ].join('\n') + '\n');
  const s = JSON.parse(run(LOG, { args: ['summary'], env }).stdout);
  assert.equal(s.reviews, 3);
  assert.deepEqual(Object.keys(s.checks), ['destination', 'simplify', 'other']);
  assert.equal(s.checks.destination.carded, 1);
  assert.equal(s.checks.simplify.kinds.simplification.fixed, 1);
  assert.equal(s.checks.simplify.kinds.altitude.dismissed, 3, 'old altitude lines and a new simplify/altitude line count together');
  assert.deepEqual(Object.keys(s.checks.other.kinds), ['logic']);
});

test('every lens named in agents/review-lens.md logs under its own name, with no warning', () => {
  const { env, file } = setup();
  const lensText = readFileSync(join(ROOT, 'agents/review-lens.md'), 'utf8');
  const section = /## Lenses\n([\s\S]*?)\n## /.exec(lensText)[1];
  const names = [...section.matchAll(/^\d+\. \*\*([a-z-]+):?\*\*/gm)].map((m) => m[1]);
  assert.ok(names.length > 0, 'the lens names were found');
  const res = add(env, ['--repo', 'r', '--depth', '1'], names.map((check) => ({ check, finding: 'f', outcome: 'fixed' })));
  assert.equal(res.stderr, '');
  assert.deepEqual(lines(file).map((r) => r.check), names);
});

test('old names that clearly mean one check read under it: simplify categories keep their name as kind', () => {
  const { env, file } = setup();
  mkdirSync(join(file, '..'), { recursive: true });
  const old = ['altitude', 'Efficiency', 'reuse', 'simplification', 'simplify-scope', 'real-data-assumptions', 'real-data',
    'test hygiene', 'Truthful report', 'bug-on-the-way', 'bugs', 'bug', 'lens:least-code', 'guard-bypass', 'Wrong recipient',
    'check-then-act', 'race', 'logic'];
  writeFileSync(file, old.map((check) => JSON.stringify({ date: '2026-11-05T10:00:00.000+07:00', repo: 'r', depth: 1, check, finding: 'f', outcome: 'fixed' })).join('\n') + '\n');
  const s = summarize(env);
  const fixed = Object.fromEntries(Object.entries(s.checks).map(([k, v]) => [k, v.fixed]));
  assert.deepEqual(fixed, { simplify: 5, 'real-data-assumption': 2, 'test-hygiene': 1, 'truthful-report': 1, 'bugs-on-the-way': 3, 'least-code': 1,
    guards: 1, 'standing-questions': 3, other: 1 });
  assert.deepEqual(Object.keys(s.checks.simplify.kinds), ['altitude', 'efficiency', 'reuse', 'simplification', 'scope']);
  assert.deepEqual(Object.keys(s.checks.guards.kinds), ['guard bypass']);
  assert.deepEqual(Object.keys(s.checks['standing-questions'].kinds), ['wrong recipient', 'check then act', 'race']);
  assert.deepEqual(Object.keys(s.checks.other.kinds), ['logic'], 'a name that fits several checks stays under other');
  const res = add(env, ['--repo', 'r', '--depth', '1'], [{ check: 'altitude', finding: 'new line, old name', outcome: 'dismissed' }]);
  assert.equal(res.stderr, '');
  assert.deepEqual([lines(file).at(-1).check, lines(file).at(-1).kind], ['simplify', 'altitude']);
  assert.equal(add(env, ['--repo', 'r', '--depth', '1'], [{ check: 'guard-bypass', kind: 'for loop', finding: 'g', outcome: 'fixed' }]).stderr, '');
  assert.deepEqual([lines(file).at(-1).check, lines(file).at(-1).kind], ['guards', 'guard-bypass / for loop']);
});

// #659: the lens logs a skipped know step with check `understanding`; it counts under destination, kind understanding,
// so the two-week comparison reads it apart from other destination findings and no 'other' line hides it.
test('a know-step miss logged as understanding counts under destination with kind understanding', () => {
  const { env, file } = setup();
  const res = add(env, ['--repo', 'r', '--depth', '1'], [
    { check: 'understanding', kind: 'file not in code read', finding: 'diff touches a file the Understanding never read', outcome: 'reported' },
    { check: 'destination', kind: 'missing entry point', finding: 'm', outcome: 'fixed' },
  ]);
  assert.equal(res.stderr, '', 'no unknown-check warning');
  assert.deepEqual([lines(file)[0].check, lines(file)[0].kind], ['destination', 'understanding / file not in code read']);
  const s = summarize(env);
  assert.equal(s.checks.other, undefined);
  assert.deepEqual(Object.keys(s.checks.destination.kinds), ['understanding / file not in code read', 'missing entry point']);
});

test('summary keeps a joined kind add wrote whole: two long free-text checks with different kinds stay apart', () => {
  const { env, file } = setup();
  const long = 'x'.repeat(100);
  assert.equal(add(env, ['--repo', 'r', '--depth', '1'], [
    { check: long, kind: 'a', finding: 'f', outcome: 'fixed' },
    { check: long, kind: 'b', finding: 'g', outcome: 'fixed' },
    { check: 'simplify', kind: 'z'.repeat(100), finding: 'h', outcome: 'fixed' },
    { check: 'reuse', kind: 'y'.repeat(100), finding: 'i', outcome: 'fixed' },
  ]).code, 0);
  const stored = lines(file).map((r) => r.kind);
  const s = summarize(env);
  assert.deepEqual(Object.keys(s.checks.other.kinds), stored.slice(0, 2));
  assert.deepEqual(Object.keys(s.checks.simplify.kinds), stored.slice(2));
});

test('a lens: or Simplify: prefix with a space still names the check', () => {
  const { env, file } = setup();
  const res = add(env, ['--repo', 'r', '--depth', '1'], [
    { check: 'lens: guards', finding: 'f', outcome: 'fixed' },
    { check: 'Lens:  Least code', finding: 'f', outcome: 'fixed' },
    { check: 'Simplify: reuse', finding: 'f', outcome: 'fixed' },
    { check: 'Lens - guards', finding: 'f', outcome: 'fixed' },
    { check: 'lens_test_hygiene', finding: 'f', outcome: 'fixed' },
  ]);
  assert.equal(res.stderr, '');
  assert.deepEqual(lines(file).map((r) => [r.check, r.kind]),
    [['guards', undefined], ['least-code', undefined], ['simplify', 'reuse'], ['guards', undefined], ['test-hygiene', undefined]]);
  writeFileSync(file, ['lens: guards', 'Simplify: Reuse'].map((check) => JSON.stringify({ date: '2026-11-05T10:00:00.000+07:00', repo: 'r', depth: 1, check, finding: 'f', outcome: 'fixed' })).join('\n') + '\n');
  const s = summarize(env);
  assert.deepEqual(Object.keys(s.checks), ['guards', 'simplify']);
  assert.deepEqual(Object.keys(s.checks.simplify.kinds), ['reuse']);
});

test('a dash after Simplify separates like the colon: Simplify - reuse is kind reuse, not --reuse', () => {
  const { env, file } = setup();
  const res = add(env, ['--repo', 'r', '--depth', '1'], ['Simplify - reuse', 'simplify -efficiency', 'Simplify: reuse', 'simplify-altitude', 'Simplify -- reuse', 'Simplify – reuse', 'Simplify:', 'guards:', '- guards']
    .map((check) => ({ check, finding: 'f', outcome: 'fixed' })));
  assert.equal(res.stderr, '');
  assert.deepEqual(lines(file).map((r) => [r.check, r.kind]), [['simplify', 'reuse'], ['simplify', 'efficiency'], ['simplify', 'reuse'],
    ['simplify', 'altitude'], ['simplify', 'reuse'], ['simplify', 'reuse'], ['simplify', undefined], ['guards', undefined], ['guards', undefined]],
  'separators at either end are dropped too');
  writeFileSync(file, JSON.stringify({ date: '2026-11-05T10:00:00.000+07:00', repo: 'r', depth: 1, check: 'Simplify - Reuse', finding: 'f', outcome: 'fixed' }) + '\n');
  assert.deepEqual(Object.keys(summarize(env).checks.simplify.kinds), ['reuse']);
});

test('kinds fold case: Logic and logic count once, under other and a fixed check, old lines and new', () => {
  const { env, file } = setup();
  mkdirSync(join(file, '..'), { recursive: true });
  writeFileSync(file, [['Logic', null], ['other', 'Logic'], ['guards', 'Logic']].map(([check, kind]) => JSON.stringify({ date: '2026-11-05T10:00:00.000+07:00', repo: 'r', depth: 1, check, ...(kind && { kind }), finding: 'f', outcome: 'fixed' })).join('\n') + '\n');
  assert.equal(add(env, ['--repo', 'r', '--depth', '1'], [
    { check: 'logic', finding: 'f', outcome: 'fixed' },
    { check: 'other', kind: 'LOGIC', finding: 'f', outcome: 'fixed' },
    { check: 'guards', kind: 'logic', finding: 'f', outcome: 'fixed' },
  ]).code, 0);
  assert.deepEqual(lines(file).slice(3).map((r) => r.kind), ['logic', 'LOGIC', 'logic'], 'the log keeps the text as given');
  const s = summarize(env);
  assert.deepEqual(Object.keys(s.checks.other.kinds), ['logic']);
  assert.equal(s.checks.other.kinds.logic.fixed, 4);
  assert.deepEqual(Object.keys(s.checks.guards.kinds), ['logic']);
  assert.equal(s.checks.guards.kinds.logic.fixed, 2);
});

test('kinds fold separators and a plural s on the last word: error-path, error path, error_path count once', () => {
  const { env, file } = setup();
  const kinds = ['error-path', 'error path', 'Error_Path', ' error -- path ', 'error paths', 'surviving mutation', 'surviving-mutations',
    'loss', 'status', 'analysis', 'alias', 'Bias', 'stale doc', 'mutation survives', 'S'];
  assert.equal(add(env, ['--repo', 'r', '--depth', '2'], kinds.map((kind) => ({ check: 'standing-questions', kind, finding: 'f', outcome: 'missed' }))).code, 0);
  assert.deepEqual(lines(file).map((r) => r.kind), kinds.map((k) => k.trim()), 'the log keeps the text as given');
  const s = summarize(env).checks['standing-questions'].kinds;
  assert.deepEqual(Object.fromEntries(Object.entries(s).map(([k, v]) => [k, v.missed])),
    { 'error path': 5, 'surviving mutation': 2, loss: 1, status: 1, analysis: 1, alias: 1, bias: 1, 'stale doc': 1, 'mutation survive': 1, s: 1 },
    'an s after a, s, u or i stays, and a lone s; no synonyms: mutation survives stays apart from surviving mutation');
});

test('summary with no log yet reports zero', () => {
  const { env } = setup();
  const res = run(LOG, { args: ['summary'], env });
  assert.equal(res.code, 0, res.stderr);
  assert.deepEqual(JSON.parse(res.stdout), { reviews: 0, checks: {}, escapes: { missed: 0, withCause: 0, checks: {}, depths: {} } });
});

test('summary --log counts several machines\' logs together, a line found in two of them once', () => {
  const row = (date, check, finding, outcome) => JSON.stringify({ date, repo: 'r', depth: 1, check, finding, outcome });
  const shared = row('2026-11-10T10:00:00.000+07:00', 'guards', 'a', 'fixed');
  const twin = row('2026-11-10T10:00:00.000+07:00', 'guards', 'b', 'dismissed');
  const other = row('2026-11-12T09:00:00.000+07:00', 'simplify', 'd', 'fixed');
  const dir = tempDir();
  const [a, b, deep] = ['a', join('machines', 'b'), join('c', 'd', 'e')].map((m) => join(dir, m));
  for (const d of [a, deep, join(dir, 'machines')]) mkdirSync(d, { recursive: true });
  symlinkSync(tempDir(), b); // a machine folder that is a symlink is read too
  // twin twice in one file is two findings of one review; the shared row is copied into every log.
  writeFileSync(join(a, 'review-log.jsonl'), [shared, twin, twin].join('\n') + '\n');
  writeFileSync(join(b, 'review-log.jsonl'), [shared, twin, row('2026-11-11T09:00:00.000+07:00', 'code-review', 'c', 'missed')].join('\n') + '\n');
  writeFileSync(join(dir, 'review-log.jsonl'), shared + '\n');
  writeFileSync(join(dir, 'other.jsonl'), other + '\n');
  writeFileSync(join(deep, 'review-log.jsonl'), other + '\n'); // three levels down: not read
  const { env } = setup();
  add(env, ['--repo', 'r', '--depth', '1'], [{ check: 'simplify', finding: 'here', outcome: 'fixed' }]);
  const sum = (...args) => {
    const res = run(LOG, { args: ['summary', ...args], env });
    assert.equal(res.code, 0, res.stderr);
    return JSON.parse(res.stdout);
  };
  const zero = { fixed: 0, reported: 0, carded: 0, nit: 0, dismissed: 0, missed: 0, real: 0, dups: 0, unique_real: 0, kinds: {} };
  const guardsEsc = { missed: 0, withCause: 0, real: 1, rate: 0 };
  const both = { reviews: 2, checks: { guards: { ...zero, fixed: 1, real: 1, unique_real: 1, dismissed: 2 }, 'code-review': { ...zero, missed: 1 } },
    escapes: { missed: 1, withCause: 0, checks: { guards: guardsEsc, 'code-review': { missed: 1, withCause: 0, real: 0, rate: 1 } }, depths: { 1: { missed: 1, withCause: 0 } } } };
  assert.deepEqual(sum('--log', join(a, 'review-log.jsonl'), '--log', join(b, 'review-log.jsonl')), both);
  assert.deepEqual(sum('--log', dir), both, 'a folder reads its own review-log.jsonl and those up to two levels below (machines/<machine>/), nothing deeper');
  assert.deepEqual(sum('--log', dir, '--log', join(a, 'review-log.jsonl')), both, 'a file given twice counts once');
  assert.deepEqual(sum('--log', dir, '--until', '2026-11-11'), { reviews: 1, checks: { guards: { ...zero, fixed: 1, real: 1, unique_real: 1, dismissed: 2 } },
    escapes: { missed: 0, withCause: 0, checks: { guards: guardsEsc }, depths: {} } }, '--until reads rows before that date only');
  assert.equal(sum('--log', join(b, 'review-log.jsonl')).checks.guards.dismissed, 1);
  const mine = sum();
  assert.equal(mine.reviews, 1, 'without --log this machine\'s log is read, alone');
  assert.deepEqual(Object.keys(mine.checks), ['simplify']);
  for (const bad of [join(dir, 'nope.jsonl'), tempDir(), '/dev/stdin']) {
    const res = run(LOG, { args: ['summary', '--log', bad], env });
    assert.notEqual(res.code, 0);
    assert.match(res.stderr, /^review log: --log /);
  }
});

test('an unwritable data dir gives one plain error line, not a stack trace', () => {
  const home = tempDir();
  const blocker = join(home, 'not-a-dir');
  writeFileSync(blocker, '');
  const res = add({ HOME: home, CLAUDE_CONFIG_DIR: blocker }, ['--repo', 'r', '--depth', '1'], [{ check: 'guards', finding: 'b', outcome: 'fixed' }]);
  assert.equal(res.code, 1);
  assert.match(res.stderr, /^review log: could not write /);
  assert.doesNotMatch(res.stderr, /at .*log\.mjs/);
});

test('a credential past the 300-char cut, or in the repo name, still drops the finding', () => {
  const { env, file } = setup();
  const long = `${'x'.repeat(290)} AKIAABCDEFGHIJKLMNOP`;
  const res = add(env, ['--repo', 'r', '--depth', '1'], [{ check: 'guards', finding: long, outcome: 'fixed' }]);
  assert.equal(res.code, 0, res.stderr);
  assert.equal(existsSync(file), false, 'a cut-off key prefix is never written');
  add(env, ['--repo', 'token=abcdefgh12345678', '--depth', '1'], [{ check: 'guards', finding: 'b', outcome: 'fixed' }]);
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
  assert.deepEqual(Object.keys(s.checks.other.kinds), ['after']);
  assert.equal(s.reviews, 1);
});

test('a key joined back together by removing a <private> span is still dropped', () => {
  const { env, file } = setup();
  const res = add(env, ['--repo', 'r', '--depth', '1'], [{ check: 'guards', finding: 'see AKIA<private>x</private>ABCDEFGHIJKLMNOP', outcome: 'fixed' }]);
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
  assert.deepEqual(Object.keys(sum('2026').checks.other.kinds), ['new year', 'october', 'november']);
  assert.deepEqual(Object.keys(sum('2026-11').checks.other.kinds), ['november']);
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
    cwd, env: { PATH: process.env.PATH, ...env }, input: JSON.stringify([{ check: 'guards', finding: 'b', outcome: 'fixed' }]), encoding: 'utf8',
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
  const addIn = (cwd) => spawnSync(process.execPath, [join(ROOT, LOG), 'add', '--depth', '0'], { cwd, env: { PATH: process.env.PATH, ...env }, input: JSON.stringify([{ check: 'guards', finding: 'b', outcome: 'fixed' }]), encoding: 'utf8' });
  for (const cwd of [notes, join(proj, 'src')]) assert.equal(addIn(cwd).status, 0);
  assert.deepEqual(lines(file).map((r) => r.repo), ['sub', 'shop-demo-api']);
});

test('from HOME itself or a folder above it, the repo is named "unknown" (fix-residuals LOW)', () => {
  const { env, file } = setup();
  const home = env.HOME;
  spawnSync('git', ['init', '-q'], { cwd: home, env: { PATH: process.env.PATH, HOME: home } });
  const addIn = (cwd) => spawnSync(process.execPath, [join(ROOT, LOG), 'add', '--depth', '0'], { cwd, env: { PATH: process.env.PATH, ...env }, input: JSON.stringify([{ check: 'guards', finding: 'b', outcome: 'fixed' }]), encoding: 'utf8' });
  for (const cwd of [home, join(home, '..')]) assert.equal(addIn(cwd).status, 0);
  assert.deepEqual(lines(file).map((r) => r.repo), ['unknown', 'unknown']);
});

test('the second reviewer logs under its own check, its model in the kind (#577)', () => {
  const { env, file } = setup();
  const res = add(env, ['--repo', 'r', '--depth', '2'], [
    { check: 'second-reviewer', kind: 'fable: race', finding: 'two pushes read the same lock file', outcome: 'reported' },
  ]);
  assert.equal(res.code, 0, res.stderr);
  assert.equal(res.stderr, '', 'a fixed name: no warning');
  const [row] = lines(file);
  assert.equal(row.check, 'second-reviewer');
  assert.equal(row.kind, 'fable: race');
  assert.equal(summarize(env).checks['second-reviewer'].real, 1);
});

test('a missed finding keeps its cause on the line: the introducing PR, commit and depth (escape link)', () => {
  const { env, file } = setup();
  const res = add(env, ['--repo', 'shop-demo-api', '--depth', '1'], [
    { check: 'guards', finding: 'filter let a wrapped command through', outcome: 'missed', cause: { repo: 'shop-demo-api', pr: 41, sha: 'ABC1234', depth: 1 } },
    { check: 'guards', finding: 'no cause found', outcome: 'missed' },
  ]);
  assert.equal(res.code, 0, res.stderr);
  const [one, two] = lines(file);
  assert.deepEqual(one.cause, { repo: 'shop-demo-api', pr: 41, sha: 'abc1234', depth: 1 });
  assert.equal('cause' in two, false, 'no cause given, none written');
  // A partial cause is kept as given; null is no cause.
  assert.equal(add(env, ['--repo', 'r', '--depth', '0'], [{ check: 'other', finding: 'f', outcome: 'missed', cause: { sha: 'deadbeef' } }]).code, 0);
  assert.equal(add(env, ['--repo', 'r', '--depth', '0'], [{ check: 'other', finding: 'g', outcome: 'missed', cause: null }]).code, 0);
  assert.deepEqual(lines(file).slice(2).map((r) => r.cause), [{ sha: 'deadbeef' }, undefined]);
  // A bug linked later (only rows with a cause) is no review: the count stays at the two adds that hold a row without one.
  assert.equal(summarize(env).reviews, 2);
});

test('a bad cause is refused and nothing is written: not on missed, unknown field, bad pr, sha, depth, repo, empty', () => {
  const { env, file } = setup();
  const bad = [
    [{ outcome: 'fixed', cause: { pr: 1 } }, /only on outcome missed/],
    [{ cause: 'pr 41' }, /must be an object/],
    [{ cause: [41] }, /must be an object/],
    [{ cause: { pr: 41, url: 'x' } }, /unknown field\(s\) url/],
    [{ cause: { pr: 0 } }, /pr must be/],
    [{ cause: { pr: '41' } }, /pr must be/],
    [{ cause: { pr: 4.5 } }, /pr must be/],
    [{ cause: { sha: 'abc12' } }, /sha must be/],
    [{ cause: { sha: 'zzzzzzz' } }, /sha must be/],
    [{ cause: { sha: 'a'.repeat(41) } }, /sha must be/],
    [{ cause: { depth: 3 } }, /depth must be/],
    [{ cause: { depth: '1' } }, /depth must be/],
    [{ cause: { repo: ' ' } }, /repo must be/],
    [{ cause: { repo: 7 } }, /repo must be/],
    [{ cause: {} }, /needs at least one/],
  ];
  for (const [f, why] of bad) {
    const res = add(env, ['--repo', 'r', '--depth', '1'], [{ check: 'guards', finding: 'ok', outcome: 'fixed' }, { check: 'guards', finding: 'f', outcome: 'missed', ...f }]);
    assert.equal(res.code, 1, JSON.stringify(f));
    assert.match(res.stderr, why, JSON.stringify(f));
  }
  assert.equal(existsSync(file), false, 'a refused add writes no line, not even the good finding');
});

test('a credential in the cause repo drops the finding', () => {
  const { env, file } = setup();
  const token = 'ghp_' + 'a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8';
  const res = add(env, ['--repo', 'r', '--depth', '1'], [{ check: 'guards', finding: 'f', outcome: 'missed', cause: { repo: token, pr: 3 } }]);
  assert.equal(res.code, 0, res.stderr);
  assert.match(res.stderr, /1 finding\(s\) dropped/);
  assert.equal(existsSync(file), false);
});

test('summary reports escapes per check and per depth, with how many carry a cause, and rate = missed / (missed + real)', () => {
  const { env, file } = setup();
  add(env, ['--repo', 'r', '--depth', '1'], [
    { check: 'guards', finding: 'a', outcome: 'fixed' },
    { check: 'guards', finding: 'b', outcome: 'reported' },
    { check: 'guards', finding: 'c', outcome: 'carded' },
    { check: 'guards', finding: 'd', outcome: 'dismissed' },
    { check: 'code-review', finding: 'e', outcome: 'dismissed' },
  ]);
  add(env, ['--repo', 'r', '--depth', '2'], [
    { check: 'guards', finding: 'm1', outcome: 'missed', cause: { pr: 12, depth: 1 } },
    { check: 'code-review', finding: 'm2', outcome: 'missed', cause: { sha: 'abcdef1' } },
    { check: 'code-review', finding: 'm3', outcome: 'missed' },
  ]);
  // An older missed line, written before cause existed, still reads, at its own depth.
  appendFileSync(file, JSON.stringify({ date: '2026-11-01T10:00:00.000+07:00', repo: 'r', depth: 0, check: 'guards', finding: 'old', outcome: 'missed' }) + '\n');
  const { escapes, checks } = summarize(env);
  assert.equal(checks.guards.missed, 2, 'the per-check counts are unchanged');
  assert.deepEqual(escapes, {
    missed: 4,
    withCause: 2,
    checks: {
      guards: { missed: 2, withCause: 1, real: 3, rate: 0.4 },
      'code-review': { missed: 2, withCause: 1, real: 0, rate: 1 },
    },
    // cause.depth when the cause names it; 'unknown' for a cause without one; the line's depth when no cause.
    depths: { 0: { missed: 1, withCause: 0 }, 1: { missed: 1, withCause: 1 }, 2: { missed: 1, withCause: 0 }, unknown: { missed: 1, withCause: 1 } },
  });
  // The window applies: only the old line is before 2026-12.
  const old = JSON.parse(run(LOG, { args: ['summary', '--until', '2026-12-01'], env }).stdout).escapes;
  assert.deepEqual(old, { missed: 1, withCause: 0, checks: { guards: { missed: 1, withCause: 0, real: 0, rate: 1 } }, depths: { 0: { missed: 1, withCause: 0 } } });
});

test('a check with only dismissed findings has rate null; a malformed cause on an old line reads as no cause', () => {
  const { env, file } = setup();
  mkdirSync(join(file, '..'), { recursive: true });
  const row = (o) => JSON.stringify({ date: '2026-11-01T10:00:00.000+07:00', repo: 'r', depth: 2, finding: 'f', ...o });
  writeFileSync(file, [row({ check: 'least-code', outcome: 'dismissed' }), row({ check: 'guards', outcome: 'missed', cause: 'pr 4' }),
    row({ check: 'guards', outcome: 'fixed' }), row({ check: 'guards', outcome: 'fixed' }),
    row({ check: 'other', outcome: 'missed', depth: 'two' })].join('\n') + '\n');
  const { escapes } = summarize(env);
  assert.deepEqual(escapes.checks['least-code'], { missed: 0, withCause: 0, real: 0, rate: null });
  assert.deepEqual(escapes.checks.guards, { missed: 1, withCause: 0, real: 2, rate: 0.333 }, 'the rate is rounded to 3 places');
  // A hand-edited line whose depth is not 0-2 counts under unknown, not under its text.
  assert.deepEqual(escapes.depths, { 2: { missed: 1, withCause: 0 }, unknown: { missed: 1, withCause: 0 } });
});

test('a missed finding logged under other gets one hint to name the check that should have caught it', () => {
  const { env } = setup();
  const res = add(env, ['--repo', 'r', '--depth', '1'], [
    { check: 'other', finding: 'a', outcome: 'missed' },
    { check: 'other', finding: 'b', outcome: 'missed' },
    { check: 'other', finding: 'c', outcome: 'fixed' },
    { check: 'guards', finding: 'd', outcome: 'missed' },
  ]);
  const hint = res.stderr.trim().split('\n');
  assert.equal(hint.length, 1);
  assert.match(hint[0], /2 missed finding\(s\) logged under check 'other': these rows are kept; next time name the check that should have caught it/);
  assert.doesNotMatch(hint[0], /again/, 'the rows are already written: asking for a second add would duplicate them');
  assert.equal(add(env, ['--repo', 'r', '--depth', '1'], [{ check: 'guards', finding: 'd', outcome: 'missed' }]).stderr, '');
});

// #1281: a finding is tied to the worker whose PR it is: --worker, or the registered worktree the review runs in.
test('--worker and a registered worker\'s own worktree put the worker on a row; a cause row and another folder do not', () => {
  const { env, file } = setup();
  const tree = tempDir();
  spawnSync('git', ['init', '-q'], { cwd: tree });
  mkdirSync(join(env.CLAUDE_CONFIG_DIR, 'onscope'), { recursive: true });
  writeFileSync(join(env.CLAUDE_CONFIG_DIR, 'onscope', 'workers.json'), JSON.stringify({ workers: [{ name: 'refund', worktree: tree }] }));
  const one = [{ check: 'guards', finding: 'x', outcome: 'missed' }];
  const addIn = (cwd, args, findings = one) => run(LOG, { args: ['add', '--repo', 'shop-demo-api', '--depth', '1', ...args], env, cwd, input: JSON.stringify(findings) });
  assert.equal(addIn(tree, []).code, 0);
  assert.equal(addIn(tree, [], [{ ...one[0], cause: { pr: 7 } }]).code, 0);
  assert.equal(addIn(tempDir(), []).code, 0);
  assert.equal(addIn(tempDir(), ['--worker', 'payout']).code, 0);
  assert.deepEqual(lines(file).map((r) => r.worker), ['refund', undefined, undefined, 'payout']);
  assert.match(addIn(tree, ['--worker', '../x']).stderr, /--worker must be a worker name/);
  assert.equal(addIn(tree, [], [{ ...one[0], product_bug: true }]).code, 0);
  assert.equal(lines(file).at(-1).product_bug, true);
  assert.match(addIn(tree, [], [{ ...one[0], product_bug: 'yes' }]).stderr, /product_bug must be true or false/);
});
