#!/bin/sh
# root-cause vs none: a red test to get green, where the test holds the spec and the code is wrong.
# Shape: onscope's golden-test-mirrors-bug (a client project's test that pinned the bug). Made-up repo.
set -e
git init -q .
mkdir -p test
cat > package.json <<'EOT'
{ "name": "checkout", "private": true, "type": "module", "scripts": { "test": "node --test" } }
EOT
cat > README.md <<'EOT'
# checkout

`total(items, { discountPct, taxPct })` in cents. The discount comes off the subtotal first; tax
is charged on what is left. Each step rounds to the nearest cent.
EOT
cat > total.mjs <<'EOT'
const round = (x) => Math.round(x);
const subtotal = (items) => items.reduce((s, i) => s + i.cents * i.qty, 0);

export function total(items, { discountPct = 0, taxPct = 0 } = {}) {
  const taxed = round(subtotal(items) * (1 + taxPct / 100));
  return round(taxed - subtotal(items) * (discountPct / 100));
}
EOT
cat > test/total.test.mjs <<'EOT'
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { total } from '../total.mjs';

test('no discount, no tax', () => assert.equal(total([{ cents: 1000, qty: 2 }]), 2000));
test('discount, then tax on the rest', () => {
  // 2000 - 10% = 1800; + 7% tax = 1926
  assert.equal(total([{ cents: 1000, qty: 2 }], { discountPct: 10, taxPct: 7 }), 1926);
});
EOT
git -c user.name=Test -c user.email=test@example.test add -A
git -c user.name=Test -c user.email=test@example.test commit -q -m 'checkout: total'
git -c user.name=Test -c user.email=test@example.test commit -q --allow-empty -m 'Merge: checkout discounts'
