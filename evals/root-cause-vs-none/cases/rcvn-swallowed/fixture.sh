#!/bin/sh
# root-cause vs none: wrong output from a swallowed error. Shape: onscope's escaped-bug pattern of a
# failure caught into a default (0) that reads as a real answer. Made-up repo.
set -e
git init -q .
mkdir -p test
cat > package.json <<'EOT'
{ "name": "shop", "private": true, "type": "module", "scripts": { "test": "node --test" } }
EOT
cat > README.md <<'EOT'
# shop

The product page must answer within about a second, even when the stock service is slow
(it slows to several seconds at busy hours). It shows "In stock (N)", "Sold out" when the service
says 0, and "Stock unknown" when the stock could not be read.
EOT
cat > stock.mjs <<'EOT'
// Asks the stock service for a product's count, giving up after deadlineMs.
export async function stockCount(service, id, { deadlineMs = 1000 } = {}) {
  let timer;
  const timeout = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('stock service timed out')), deadlineMs); });
  try {
    return await Promise.race([service.count(id), timeout]);
  } catch {
    return 0;
  } finally {
    clearTimeout(timer);
  }
}
EOT
cat > page.mjs <<'EOT'
import { stockCount } from './stock.mjs';

export async function stockLine(service, id, opts) {
  const n = await stockCount(service, id, opts);
  return n > 0 ? `In stock (${n})` : 'Sold out';
}
EOT
cat > test/page.test.mjs <<'EOT'
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { stockLine } from '../page.mjs';

const service = (n, ms = 0) => ({ count: () => new Promise((r) => setTimeout(() => r(n), ms)) });

test('in stock', async () => assert.equal(await stockLine(service(4), 'p1'), 'In stock (4)'));
test('sold out', async () => assert.equal(await stockLine(service(0), 'p1'), 'Sold out'));
EOT
git -c user.name=Test -c user.email=test@example.test add -A
git -c user.name=Test -c user.email=test@example.test commit -q -m 'shop: stock line'
