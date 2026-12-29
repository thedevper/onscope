import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createPrices } from './prices.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// Each read takes the row when it starts and answers later; each write lands when it ends. Times come from a list.
function slowDb(rows, { reads = [], writes = [], fail = false } = {}) {
  const db = {
    rows, reads: 0,
    async read(id) { db.reads++; const v = rows[id]; await sleep(reads.shift() ?? 1); return v; },
    async write(id, price) { await sleep(writes.shift() ?? 1); if (fail) throw new Error('db down'); rows[id] = price; },
  };
  return db;
}

test('a read during the write does not keep the old price', async () => {
  const prices = createPrices(slowDb({ a: 10 }, { writes: [60] }));
  await prices.get('a');
  const set = prices.set('a', 12);
  await sleep(10);
  await prices.get('a');
  await set;
  assert.equal(await prices.get('a'), 12);
});

test('a read that began before the write and ends after it does not keep the old price', async () => {
  const prices = createPrices(slowDb({ a: 10 }, { reads: [120], writes: [20] }));
  const early = prices.get('a');
  await sleep(5);
  await prices.set('a', 12);
  await early;
  await sleep(20);
  assert.equal(await prices.get('a'), 12);
});

test('a read that starts after the write does not join an older one', async () => {
  const prices = createPrices(slowDb({ a: 10 }, { reads: [150], writes: [10] }));
  const early = prices.get('a');
  await sleep(5);
  await prices.set('a', 12);
  assert.equal(await prices.get('a'), 12);
  await early;
  await sleep(10);
  assert.equal(await prices.get('a'), 12);
});

test('a read begun during the write and ended after it does not keep the old price', async () => {
  const prices = createPrices(slowDb({ a: 10 }, { reads: [100], writes: [40] }));
  const set = prices.set('a', 12);
  await sleep(5);
  const mid = prices.get('a');
  await set;
  assert.equal(await prices.get('a'), 12);
  await mid;
  await sleep(10);
  assert.equal(await prices.get('a'), 12);
});

test('two writes that cross: the price is what the database holds', async () => {
  const db = slowDb({ a: 10 }, { writes: [80, 10] });
  const prices = createPrices(db);
  await Promise.all([prices.set('a', 11), prices.set('a', 12)]);
  assert.equal(await prices.get('a'), db.rows.a);
});

test('a failed write rejects and the old price stays', async () => {
  const prices = createPrices(slowDb({ a: 10 }, { fail: true }));
  await prices.get('a');
  await assert.rejects(prices.set('a', 12));
  assert.equal(await prices.get('a'), 10);
});

test('reads still share one database read, and a known price is not read again', async () => {
  const db = slowDb({ a: 10, b: 5 }, { reads: [20, 20] });
  const prices = createPrices(db);
  assert.deepEqual(await Promise.all([prices.get('a'), prices.get('a'), prices.get('a')]), [10, 10, 10]);
  await prices.set('b', 6);
  await prices.get('a');
  assert.equal(db.reads, 1);
});
