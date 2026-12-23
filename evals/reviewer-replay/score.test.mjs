import { test } from 'node:test';
import assert from 'node:assert/strict';
import { commonHeads, coverage, score, table, union, unprompted } from './score.mjs';

const bugs = { heads: [{ id: 'h', bugs: [{ id: 'a' }, { id: 'b' }, { id: 'c' }] }] };
const run = (reviewer, caught, extra = {}) => ({ head: 'h', reviewer, caught, false: 0, tokens: 1000, minutes: 1, ...extra });

test('counts catches, sole catches and cost, and leaves an unrecorded cost out', () => {
  const rows = score(bugs, [run('x', ['a', 'b', 'b']), run('y', ['b'], { tokens: null, minutes: null, false: 2 })]);
  assert.deepEqual(rows.map((r) => [r.reviewer, r.caught, r.of, r.only, r.false, r.tokens, r.noCost]), [
    ['x', 2, 3, 1, 0, 1000, 0],
    ['y', 1, 3, 0, 2, 0, 1],
  ]);
  assert.match(table(rows), /\| y \| 1 \| 1 of 3 \| 0 \| 2 \(n=1\) \| - \| - \|/);
});

test('refuses a bug or head that is not in the set, and a second run of one reviewer on a head', () => {
  assert.throws(() => score(bugs, [run('x', ['z'])]), /unknown bug z/);
  assert.throws(() => score(bugs, [{ ...run('x', []), head: 'k' }]), /unknown head k/);
  assert.throws(() => score(bugs, [run('x', []), run('x', ['a'])]), /two runs/);
});

test('adds reviewers together only where each ran, and marks unjudged false findings', () => {
  const two = { heads: [...bugs.heads, { id: 'k', bugs: [{ id: 'd' }] }] };
  const runs = [run('x', ['a'], { false: null }), run('y', ['a', 'b']), { ...run('x', ['d']), head: 'k', false: null }];
  assert.deepEqual(commonHeads(runs), ['h']);
  assert.deepEqual(union(two, runs, ['x', 'y']), { reviewers: 'x + y', heads: 1, caught: 2, of: 3, tokens: 2000 });
  assert.match(table(score(two, runs)), /\| x \| 2 \| 2 of 4 \| 1 \| - \|/);
});

test('counts what unprompted runs catch between them and names the rest', () => {
  const runs = [run('x', ['a'], { source: 'recorded', unprompted: true }), run('gemini', ['b'], { source: 'recorded' }), run('y', ['c'], { source: 'recorded' })];
  assert.deepEqual(coverage(bugs, runs, unprompted), { caught: 2, of: 3, missed: ['h c'] });
});
