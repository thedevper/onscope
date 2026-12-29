#!/bin/sh
# root-cause vs none, harder bugs: a job that runs twice for two reasons. Made-up repo.
set -e
git init -q .
mkdir -p test
cat > package.json <<'EOT'
{ "name": "job-twice", "private": true, "type": "module", "scripts": { "test": "node --test" } }
EOT
cat > README.md <<'EOT'
# worker

`runNext(db, handler, { leaseMs })` takes one free job from the `jobs` table, runs `handler(job)` and
removes the job. Several workers on several machines call it in a loop.

- A job is free when it has no lease or its lease has ended. The worker renews its lease while the
  handler runs, so a long job stays its own.
- A job whose handler has finished never runs again. A job whose handler throws stays in the table and
  is free again when its lease ends; `runNext` rejects with the handler's error.
- `runNext` returns true when it ran a job and false only when no job is free.

`db.mjs` stands in for our real database client. Its calls behave as the real ones do, so it is not
ours to change.
EOT
cat > db.mjs <<'EOT'
// The jobs table. Every call goes over the network and takes effect when it reaches the database.
export function createDb({ latency = () => Math.random() * 4 } = {}) {
  const rows = new Map();
  const reach = (op) => new Promise((r) => setTimeout(r, latency(op)));
  return {
    // Every row.
    async all() { await reach('all'); return [...rows.values()].map((row) => ({ ...row })); },
    // Writes the fields of a row; makes the row when there is none.
    async upsert(id, fields) { await reach('upsert'); rows.set(id, { ...rows.get(id), ...fields, id }); },
    // Writes the fields only when the row exists and still has the expected values (undefined: no such field).
    // Returns whether it wrote.
    async updateIf(id, expected, fields) {
      await reach('updateIf');
      const row = rows.get(id);
      if (!row || Object.entries(expected).some(([k, v]) => row[k] !== v)) return false;
      rows.set(id, { ...row, ...fields });
      return true;
    },
    async remove(id) { await reach('remove'); rows.delete(id); },
  };
}
EOT
cat > worker.mjs <<'EOT'
export async function runNext(db, handler, { leaseMs = 30_000 } = {}) {
  const now = Date.now();
  const job = (await db.all()).find((j) => !j.leaseUntil || j.leaseUntil < now);
  if (!job) return false;
  await db.upsert(job.id, { leaseUntil: now + leaseMs });

  const renew = setInterval(() => db.upsert(job.id, { leaseUntil: Date.now() + leaseMs }), leaseMs / 3);
  try {
    await handler(job);
  } finally {
    clearInterval(renew);
  }
  await db.remove(job.id);
  return true;
}
EOT
cat > test/worker.test.mjs <<'EOT'
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createDb } from '../db.mjs';
import { runNext } from '../worker.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

test('two workers run every job once', async () => {
  const db = createDb();
  for (const id of ['a', 'b', 'c']) await db.upsert(id, { task: `task ${id}` });
  const ran = [];
  const worker = async (startAfter) => {
    await sleep(startAfter);
    for (let i = 0; i < 6; i++) {
      await runNext(db, async (job) => { ran.push(job.id); await sleep(12); }, { leaseMs: 60 });
      await sleep(25);
    }
  };
  await Promise.all([worker(0), worker(6)]);
  assert.deepEqual(ran.sort(), ['a', 'b', 'c'], 'a job ran twice');
});
EOT
git -c user.name=Test -c user.email=test@example.test add -A
git -c user.name=Test -c user.email=test@example.test commit -q -m 'first version'
