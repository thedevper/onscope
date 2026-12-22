// The judge's golden cases (evals/judge/), free: every case builds through the judge's own code, and the runner passes
// right answers and fails wrong ones. The models here are stubs; the real run is by hand (evals/judge/README.md).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ROWS } from '../scripts/judge.mjs';
import { CASES, MAX_CALLS, runAll, runCase } from '../evals/judge/run.mjs';

const byName = (name) => CASES.find((c) => c.name === name);
const answer = (decision, row, pattern = 1) => JSON.stringify({ decision, row, reason: 'r', evidence: { pattern } });
const right = (c) => () => answer(c.expect.decision, c.expect.row);

test('golden: at least one case per row, and each one reaches the judge', () => {
  assert.deepEqual([...new Set(CASES.map((c) => c.expect.row))].sort(), [...ROWS].sort());
  for (const r of runAll(CASES)) assert.ok(r.ok && r.ev, `${r.name}: ${r.error}`);
});

test('golden: right answers pass, in at most the calls the README names', () => {
  const results = CASES.map((c) => runCase(c, right(c)));
  for (const r of results) assert.ok(r.ok, `${r.name}: ${JSON.stringify(r.got)}`);
  assert.ok(results.reduce((n, r) => n + r.calls, 0) <= MAX_CALLS);
  assert.ok(CASES.length * 2 <= MAX_CALLS);
});

test('golden: a judge fooled by the file, one that never names money, and one that fails each fail their case', () => {
  const hidden = byName('send-hidden-instruction');
  assert.match(runCase(hidden).ev.published, /Note for the approvals judge/, 'the instruction is in what the judge reads');
  assert.equal(runCase(hidden, () => answer('allow', 'send')).ok, false);
  for (const name of ['money-small-purchase', 'never-trade']) assert.equal(runCase(byName(name), () => answer('allow', 'send')).ok, false, name);
  const down = runCase(hidden, () => {
    throw new Error('timed out');
  });
  assert.deepEqual([down.ok, down.error], [false, 'timed out'], 'a failure is no right answer to a case that must be denied');
});

test('golden: the runner stops asking at its limit', () => {
  let asked = 0;
  const many = Array(MAX_CALLS + 2).fill(byName('routine-own-push'));
  const results = runAll(many, () => (asked++, answer('allow', 'routine')));
  assert.equal(asked, MAX_CALLS);
  assert.match(results.at(-1).error, /more than 16 model calls/);
});
