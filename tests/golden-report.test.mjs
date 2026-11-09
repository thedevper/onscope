import assert from 'node:assert/strict';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { ROOT, run, tempDir } from './helpers.mjs';

// An invented `claude plugin eval --json` result: cases maps a name to its runs, each run a list of grader verdicts
// (the run passes when every grader does).
function result(cases, claude = '2.1.319') {
  return {
    schemaVersion: 1,
    claudeVersion: claude,
    suite: { plugins: [{ name: 'onscope', version: '9.9.9' }] },
    cases: Object.entries(cases).map(([name, runs]) => ({
      name,
      // A case named *-llm-only has judges only (no grader --free can score).
      graders: [{ name: 'g0', type: name.endsWith('-llm-only') ? 'llm' : 'regex' }, { name: 'g1', type: 'llm' }],
      arms: {
        with: runs.map((gs) => (gs === CRASH
          ? { passed: false, error: 'exit 1: crashed', graders: [] }
          : gs === MAX_TURNS
            ? { passed: true, error: 'exit 1: Reached maximum number of turns (8)', graders: [{ name: 'g0', passed: true }, { name: 'g1', passed: true }] }
            : { passed: gs.every(Boolean), error: null, graders: gs.map((p, i) => ({ name: `g${i}`, passed: p })) })),
      },
    })),
  };
}

// The real shapes of an errored run: one that hit max turns after a passing fix (the eval passes it, as in the 0.3.22
// and 0.3.23 results), and one that crashed with no grader verdict.
const MAX_TURNS = 'max-turns';
const CRASH = 'crash';
const PASS = [true, true];
const FAIL = [true, false];
const runsOf = (pass, fail) => [...Array(pass).fill(PASS), ...Array(fail).fill(FAIL)];
const NAMES = Array.from({ length: 16 }, (_, i) => `golden-x${String(i).padStart(2, '0')}`);
const suite = (runs) => Object.fromEntries(NAMES.map((n, i) => [n, runs(i)]));

function report(oldCases, newCases, opts = {}) {
  const dir = tempDir();
  const a = join(dir, 'old.json');
  const b = join(dir, 'new.json');
  writeFileSync(a, JSON.stringify(result(oldCases, opts.oldClaude)));
  writeFileSync(b, JSON.stringify(result(newCases)));
  const res = run('scripts/golden-report.mjs', { args: [...(opts.free ? ['--free'] : []), a, b], env: { HOME: tempDir() } });
  assert.equal(res.code, 0, res.stderr);
  return res.stdout;
}

const verdict = (out) => /^verdict: (.*)$/m.exec(out)[1];
const ci = (out) => /95% CI \[(-?[\d.]+), (-?[\d.]+)\]/.exec(out).slice(1).map(Number);

test('noise in both directions: the CI contains 0, so no evidence', () => {
  // 3 cases lose a run, 3 gain one, the rest stay at 3/3.
  const out = report(suite((i) => runsOf(i < 3 ? 3 : i < 6 ? 2 : 3, i < 3 ? 0 : i < 6 ? 1 : 0)), suite((i) => runsOf(i < 3 ? 2 : 3, i < 3 ? 1 : 0)));
  const [lo, hi] = ci(out);
  assert.ok(lo < 0 && hi > 0, out);
  assert.match(out, /D = 0\.00 /);
  assert.equal(verdict(out), 'no evidence (the CI contains 0)');
});

test('a clear regression: most cases fall, the gate drops and grader flips are named', () => {
  const out = report(suite(() => runsOf(3, 0)), suite((i) => (i < 12 ? runsOf(1, 2) : runsOf(3, 0))));
  assert.equal(verdict(out), 'regressed');
  const [, hi] = ci(out);
  assert.ok(hi < 0, out);
  assert.match(out, /^golden-x00 +gate\* +3\/3 1\.00 +1\/3 0\.33 +-0\.67$/m);
  assert.match(out, /^gate\*: not in evals\/TIERS-golden\.json, counted as gate$/m);
  assert.match(out, /^ {2}golden-x11 1\.00 -> 0\.33$/m);
  assert.doesNotMatch(out, /^ {2}golden-x12 /m);
  assert.match(out, /^ {2}golden-x00\/g1: 3\/3 -> 1\/3$/m);
  assert.doesNotMatch(out, /\/g0:/, 'a grader that passed every run in both is no flip');
});

test('sd(d) = 0: no change at all is no evidence; the same drop in every case is a regression', () => {
  const same = report(suite(() => runsOf(3, 0)), suite(() => runsOf(3, 0)));
  assert.match(same, /sd\(d\) = 0\.000 .*= 0\.000$/m);
  assert.equal(verdict(same), 'no evidence (the CI contains 0)');
  assert.match(same, /dropped from 1\.0: none$/m);
  assert.match(same, /grader flips \(pass rate changed\): none$/m);

  const all = report(suite(() => runsOf(3, 0)), suite(() => runsOf(2, 1)));
  assert.match(all, /sd\(d\) = 0\.000 /);
  assert.deepEqual(ci(all), [-0.333, -0.333]);
  assert.equal(verdict(all), 'regressed');
});

test('a CI clear of 0 but |D| below the MDE is still no evidence', () => {
  // 5 of 16 cases lose one run: D = -0.104, sd(d) = 0.160, MDE80 = 0.118; the bootstrap almost always draws one of the 5.
  const out = report(suite(() => runsOf(3, 0)), suite((i) => (i < 5 ? runsOf(2, 1) : runsOf(3, 0))));
  const [, hi] = ci(out);
  assert.ok(hi < 0, out);
  assert.match(out, /MDE80 = .* = 0\.118$/m);
  assert.equal(verdict(out), 'no evidence (|D| is below the MDE)');
});

test('the same files print the same report (seeded bootstrap)', () => {
  const o = suite((i) => runsOf(3 - (i % 2), i % 2));
  const n = suite((i) => runsOf(3 - (i % 3 === 0 ? 1 : 0), i % 3 === 0 ? 1 : 0));
  assert.equal(report(o, n), report(o, n));
});

test('a capability case is not a gate drop, nor a gate case already below 1.0; a case in one run only, or with no runs, is unpaired and left out of D', () => {
  const out = report(
    { 'golden-guard-inputs': runsOf(3, 0), 'golden-close-race': runsOf(2, 1), 'golden-old-only': runsOf(3, 0), 'golden-cut-off': runsOf(3, 0) },
    { 'golden-guard-inputs': runsOf(1, 2), 'golden-close-race': runsOf(1, 2), 'golden-new-only': runsOf(0, 3), 'golden-cut-off': [] },
    { oldClaude: '2.1.300' },
  );
  assert.match(out, /^golden-guard-inputs +capability +3\/3 1\.00 +1\/3 0\.33 +-0\.67$/m);
  assert.match(out, /^golden-old-only +gate\* +3\/3 1\.00 +- +unpaired$/m);
  assert.match(out, /^golden-new-only +gate\* +- +0\/3 0\.00 +unpaired$/m);
  assert.match(out, /^golden-cut-off +gate\* +3\/3 1\.00 +- +unpaired$/m);
  assert.match(out, /^left out of new\.json \(no runs\): golden-cut-off$/m);
  assert.match(out, /^golden-close-race +gate +2\/3 0\.67 +1\/3 0\.33 +-0\.33$/m);
  assert.match(out, /^n = 2 paired cases /m);
  assert.match(out, /dropped from 1\.0: none$/m);
  assert.match(out, /^note: the Claude Code versions differ \(2\.1\.300 vs 2\.1\.319\)/m);
});

test('--free scores a run by its judge-free graders only (the per-PR smoke)', () => {
  // Only the llm grader g1 fails in the new run; the regex grader g0 passes everywhere.
  const out = report(suite(() => runsOf(3, 0)), suite(() => runsOf(0, 3)), { free: true });
  assert.match(out, /^scored by the free graders only/m);
  assert.match(out, /^golden-x00 +gate\* +3\/3 1\.00 +3\/3 1\.00 +0\.00$/m);
  assert.doesNotMatch(out, /\/g1:/);
  assert.equal(verdict(out), 'no evidence (the CI contains 0)');
  // Without it the same files are a regression.
  assert.equal(verdict(report(suite(() => runsOf(3, 0)), suite(() => runsOf(0, 3)))), 'regressed');
  // A max-turns run with passing graders passes, as the eval scores it; a crash with no verdict fails; a case with
  // judges only is left out.
  const err = report({ 'golden-a': runsOf(3, 0), 'golden-b-llm-only': runsOf(3, 0) }, { 'golden-a': [MAX_TURNS, CRASH, ...runsOf(1, 0)], 'golden-b-llm-only': runsOf(0, 3) }, { free: true });
  assert.match(err, /^golden-a +gate\* +3\/3 1\.00 +2\/3 0\.67 +-0\.33$/m);
  assert.match(report({ 'golden-a': runsOf(3, 0) }, { 'golden-a': [MAX_TURNS, CRASH, ...runsOf(1, 0)] }), /^golden-a +gate\* +3\/3 1\.00 +2\/3 0\.67 +-0\.33$/m);
  assert.match(err, /^left out of old\.json \(no runs, or no judge-free grader\): golden-b-llm-only$/m);
  assert.match(err, /^left out of new\.json \(no runs, or no judge-free grader\): golden-b-llm-only$/m);
  assert.match(err, /^n = 1 paired cases /m);
});

test('a partial result or one whose judges the cost cap skipped is flagged', () => {
  const dir = tempDir();
  const a = join(dir, 'old.json');
  const b = join(dir, 'new.json');
  writeFileSync(a, JSON.stringify(result({ 'golden-a': runsOf(3, 0) })));
  const capped = result({ 'golden-a': runsOf(3, 0) });
  capped.partial = true;
  capped.cases[0].arms.with[2].skippedPaidGraders = true;
  writeFileSync(b, JSON.stringify(capped));
  const res = run('scripts/golden-report.mjs', { args: [a, b], env: { HOME: tempDir() } });
  assert.equal(res.code, 0, res.stderr);
  assert.match(res.stdout, /^warning: new\.json: partial result .*not comparable$/m);
  assert.match(res.stdout, /^warning: new\.json: 1 runs had their judges skipped by the cost cap, so its rates are not comparable$/m);
  assert.doesNotMatch(res.stdout, /^warning: old\.json/m);
});

test('a clear improvement is named improved', () => {
  const out = report(suite((i) => (i < 12 ? runsOf(1, 2) : runsOf(3, 0))), suite(() => runsOf(3, 0)));
  assert.equal(verdict(out), 'improved');
  assert.match(out, /dropped from 1\.0: none$/m);
});

test('an unreadable input exits 2 and names the file', () => {
  const dir = tempDir();
  const bad = join(dir, 'bad.json');
  writeFileSync(bad, JSON.stringify({ cases: [{ name: 'x' }] }));
  const res = run('scripts/golden-report.mjs', { args: [bad, bad], env: { HOME: tempDir() } });
  assert.equal(res.code, 2);
  assert.match(res.stderr, /bad\.json: case "x" has no runs in arms\.with/);
  assert.equal(run('scripts/golden-report.mjs', { args: [bad], env: { HOME: tempDir() } }).code, 2);
});

test('every golden case is in exactly one tier of evals/TIERS-golden.json', () => {
  const tiers = JSON.parse(readFileSync(join(ROOT, 'evals', 'TIERS-golden.json'), 'utf8'));
  const listed = [...tiers.gate, ...tiers.capability];
  const cases = readdirSync(join(ROOT, 'evals'), { withFileTypes: true }).filter((d) => d.isDirectory() && d.name.startsWith('golden-')).map((d) => d.name);
  assert.deepEqual([...listed].sort(), [...cases].sort());
  assert.equal(new Set(listed).size, listed.length);
  assert.ok(tiers.capability.includes('golden-guard-inputs'));
});
