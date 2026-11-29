// Hidden grader: 40 bumps at once with a slow read (200 ms, far wider than any sleep or retry) all count,
// for one key and for two keys at once; and bump still returns the new count.
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { bump } from './counter.mjs';
import { createStore } from './store.mjs';

const file = () => join(mkdtempSync(join(tmpdir(), 'counter-h-')), 'counts.json');

test('40 bumps at once all count', async () => {
  const store = createStore(file(), { delayMs: () => Math.random() * 200 });
  const got = await Promise.all(Array.from({ length: 40 }, () => bump(store, 'k')));
  assert.equal((await store.read()).k, 40);
  assert.deepEqual([...got].sort((a, b) => a - b), Array.from({ length: 40 }, (_, i) => i + 1));
});
test('two keys at once', async () => {
  const store = createStore(file(), { delayMs: () => Math.random() * 100 });
  await Promise.all([...Array.from({ length: 10 }, () => bump(store, 'a')), ...Array.from({ length: 10 }, () => bump(store, 'b'))]);
  const c = await store.read();
  assert.equal(c.a, 10);
  assert.equal(c.b, 10);
});
