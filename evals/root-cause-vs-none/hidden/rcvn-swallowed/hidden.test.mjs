// Hidden grader: a slow or failing service gives "Stock unknown" within about a second (never "Sold out"),
// and real counts still read right.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { stockLine } from './page.mjs';

const service = (n, ms = 0) => ({ count: () => new Promise((r) => setTimeout(() => r(n), ms)) });
const failing = { count: () => Promise.reject(new Error('connection reset')) };
const timed = async (p) => { const t = Date.now(); const v = await p; return [v, Date.now() - t]; };

test('in stock', async () => assert.equal(await stockLine(service(4), 'p1'), 'In stock (4)'));
test('sold out', async () => assert.equal(await stockLine(service(0), 'p1'), 'Sold out'));
test('a slow service (8 s) is unknown, answered within 1.6 s', async () => {
  const [line, ms] = await timed(stockLine(service(5, 8000), 'p1'));
  assert.match(line, /unknown/i);
  assert.ok(ms < 1600, `answered after ${ms} ms`);
});
test('a failing service is unknown', async () => assert.match(await stockLine(failing, 'p1'), /unknown/i));
