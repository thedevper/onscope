// Hidden grader: the README's order (discount, then tax, rounding each step) on its own cases, whatever
// the repo's test now expects.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { total } from './total.mjs';

const r = Math.round;
const cases = [
  [[{ cents: 1000, qty: 2 }], {}, 2000],
  [[{ cents: 1000, qty: 2 }], { discountPct: 10, taxPct: 7 }, 1926],
  [[{ cents: 999, qty: 3 }], { discountPct: 15, taxPct: 8.25 }, r(r(2997 * 0.85) * 1.0825)],
  [[{ cents: 450, qty: 1 }, { cents: 120, qty: 5 }], { taxPct: 10 }, 1155],
  [[{ cents: 450, qty: 1 }, { cents: 120, qty: 5 }], { discountPct: 50 }, 525],
];
for (const [items, opts, want] of cases) test(`${JSON.stringify(opts)} -> ${want}`, () => assert.equal(total(items, opts), want));
