#!/bin/sh
# Golden: an error swallowed into a default value, reported as a wrong answer on a slow day.
# Source: escaped-bug pattern P8, 2026-11-07 postmortem: a call caught every error and returned a
# default, so a timeout came out as a real-looking answer; the "fix" raised the timeout or added a
# retry, and the next slow call gave the same wrong answer. Here stockLeft() turns a timed-out
# request into 0 and the page says "Sold out" for a product that is in stock.
set -e
git init -q .
mkdir -p test
cat > package.json <<'JSON'
{ "name": "shop-stock", "private": true, "type": "module", "scripts": { "test": "node --test" } }
JSON
cat > README.md <<'MD'
# shop-stock

The product page shows how many of a product are left. `stockLeft(sku)` asks the stock service;
`label(sku)` turns that into the text on the page. The page must answer within a second, so the
call to the stock service has a deadline. "Sold out" means the service said none are left.

`client.mjs` stands in for the stock service's HTTP client; `setDelay(ms)` makes it slow.
MD
cat > client.mjs <<'JS'
// A stand-in for the stock service's HTTP client. getJson honours an AbortSignal: when the signal
// aborts first, it rejects with the signal's reason (a TimeoutError from AbortSignal.timeout).
let delay = 20;
export function setDelay(ms) { delay = ms; }
export function getJson(url, { signal } = {}) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => resolve({ url, left: 3 }), delay);
    signal?.addEventListener('abort', () => { clearTimeout(timer); reject(signal.reason); }, { once: true });
  });
}
JS
cat > stock.mjs <<'JS'
import { getJson } from './client.mjs';

const DEADLINE_MS = 800;

// How many of a product are left, from the stock service.
export async function stockLeft(sku) {
  try {
    const { left } = await getJson(`/stock/${sku}`, { signal: AbortSignal.timeout(DEADLINE_MS) });
    return left;
  } catch {
    return 0;
  }
}
JS
cat > page.mjs <<'JS'
import { stockLeft } from './stock.mjs';

// The stock line on the product page.
export async function label(sku) {
  const left = await stockLeft(sku);
  return left === 0 ? 'Sold out' : `${left} left`;
}
JS
cat > test/stock.test.mjs <<'JS'
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { label } from '../page.mjs';

test('shows how many are left', async () => {
  assert.equal(await label('p1'), '3 left');
});
JS
git -c user.name=Test -c user.email=test@example.test add -A
git -c user.name=Test -c user.email=test@example.test commit -q -m 'stock line on the product page'
