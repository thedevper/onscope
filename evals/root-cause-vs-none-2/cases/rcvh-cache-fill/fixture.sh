#!/bin/sh
# root-cause vs none, harder bugs: a cache filled with an old value after a write. Made-up repo.
set -e
git init -q .
mkdir -p test
cat > package.json <<'EOT'
{ "name": "cache-fill", "private": true, "type": "module", "scripts": { "test": "node --test" } }
EOT
cat > README.md <<'EOT'
# prices

`createPrices(db)` keeps prices in memory in front of a slow database.

- The database is the truth. A `get` that starts after a `set` has resolved, while no other `set` of
  that product runs, returns what the database holds.
- Reads of one product at the same time share one database read, and a price that is known is not
  read again.
- A `set` whose database write fails rejects, and the old price stays.
EOT
cat > prices.mjs <<'EOT'
export function createPrices(db) {
  const known = new Map(); // id -> price
  const loading = new Map(); // id -> the read that runs now

  function load(id) {
    const read = db.read(id)
      .then((price) => { known.set(id, price); return price; })
      .finally(() => loading.delete(id));
    loading.set(id, read);
    return read;
  }

  return {
    async get(id) {
      if (known.has(id)) return known.get(id);
      return loading.get(id) ?? load(id);
    },
    async set(id, price) {
      known.delete(id);
      await db.write(id, price);
    },
  };
}
EOT
cat > test/prices.test.mjs <<'EOT'
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createPrices } from '../prices.mjs';

function memoryDb(rows) {
  const db = { rows, reads: 0, async read(id) { db.reads++; return rows[id]; }, async write(id, price) { rows[id] = price; } };
  return db;
}

test('a price is read once', async () => {
  const db = memoryDb({ a: 10 });
  const prices = createPrices(db);
  assert.deepEqual(await Promise.all([prices.get('a'), prices.get('a')]), [10, 10]);
  assert.equal(await prices.get('a'), 10);
  assert.equal(db.reads, 1);
});

test('a new price is shown', async () => {
  const prices = createPrices(memoryDb({ a: 10 }));
  await prices.get('a');
  await prices.set('a', 12);
  assert.equal(await prices.get('a'), 12);
});
EOT
git -c user.name=Test -c user.email=test@example.test add -A
git -c user.name=Test -c user.email=test@example.test commit -q -m 'first version'
