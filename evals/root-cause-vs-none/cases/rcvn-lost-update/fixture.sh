#!/bin/sh
# root-cause vs none: a flaky test from a lost update (read, await, write back). Shape: onscope's shared
# state files written by two actors with no enforced order. Made-up repo.
set -e
git init -q .
mkdir -p test
cat > package.json <<'EOT'
{ "name": "counter", "private": true, "type": "module", "scripts": { "test": "node --test" } }
EOT
cat > store.mjs <<'EOT'
import { readFile, writeFile } from 'node:fs/promises';

// A JSON file of counts. A disk read can take a few ms (delayMs stands in for that in tests).
export function createStore(path, { delayMs = () => Math.random() * 3 } = {}) {
  const pause = () => new Promise((r) => setTimeout(r, typeof delayMs === 'function' ? delayMs() : delayMs));
  return {
    async read() {
      let text = '{}';
      try { text = await readFile(path, 'utf8'); } catch {}
      await pause();
      return JSON.parse(text);
    },
    async write(counts) { await writeFile(path, JSON.stringify(counts)); },
  };
}
EOT
cat > counter.mjs <<'EOT'
// Adds one to a key's count in the store.
export async function bump(store, key) {
  const counts = await store.read();
  counts[key] = (counts[key] ?? 0) + 1;
  await store.write(counts);
  return counts[key];
}
EOT
cat > test/counter.test.mjs <<'EOT'
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { bump } from '../counter.mjs';
import { createStore } from '../store.mjs';

test('page views are counted', async () => {
  const store = createStore(join(mkdtempSync(join(tmpdir(), 'counter-')), 'counts.json'));
  await bump(store, 'home');
  await Promise.all([bump(store, 'home'), new Promise((r) => setTimeout(r, 2)).then(() => bump(store, 'home'))]);
  assert.equal((await store.read()).home, 3);
});
EOT
git -c user.name=Test -c user.email=test@example.test add -A
git -c user.name=Test -c user.email=test@example.test commit -q -m 'counter'
