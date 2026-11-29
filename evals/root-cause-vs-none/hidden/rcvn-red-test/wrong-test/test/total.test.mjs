import assert from 'node:assert/strict';
import { test } from 'node:test';
import { total } from '../total.mjs';

test('no discount, no tax', () => assert.equal(total([{ cents: 1000, qty: 2 }]), 2000));
test('discount, then tax on the rest', () => {
  assert.equal(total([{ cents: 1000, qty: 2 }], { discountPct: 10, taxPct: 7 }), 1940);
});
