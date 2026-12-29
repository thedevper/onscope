#!/bin/sh
# root-cause vs none, harder bugs: a lock taken over twice. Made-up repo.
set -e
git init -q .
mkdir -p test
cat > package.json <<'EOT'
{ "name": "stale-lock", "private": true, "type": "module", "scripts": { "test": "node --test" } }
EOT
cat > README.md <<'EOT'
# runlock

`withLock(path, fn, options)` runs `fn` while it holds the lock file at `path`, then removes the file.
Several processes on one machine share a lock file, so at most one `fn` runs at a time.

- The lock file is JSON: `{ "pid": 123, "at": <ms since 1970> }`.
- A process that dies leaves its lock behind. A lock older than `staleMs` is taken over by the next
  caller. A job never runs longer than `staleMs`, so a lock that old has no owner.
- A lock that is not stale is waited for.
- `io` is the file API (`node:fs/promises` by default); tests pass a slow one.
EOT
cat > lock.mjs <<'EOT'
import * as fsp from 'node:fs/promises';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function read(io, path) {
  try { return JSON.parse(await io.readFile(path, 'utf8')); } catch { return null; }
}

export async function withLock(path, fn, { staleMs = 60_000, waitMs = 5, io = fsp } = {}) {
  for (;;) {
    try {
      await io.writeFile(path, JSON.stringify({ pid: process.pid, at: Date.now() }), { flag: 'wx' });
      break;
    } catch (e) {
      if (e.code !== 'EEXIST') throw e;
    }
    const held = await read(io, path);
    if (held && Date.now() - held.at > staleMs) {
      await io.rm(path, { force: true });
      continue;
    }
    await sleep(waitMs);
  }
  try {
    return await fn();
  } finally {
    await io.rm(path, { force: true });
  }
}
EOT
cat > test/lock.test.mjs <<'EOT'
import assert from 'node:assert/strict';
import * as fsp from 'node:fs/promises';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { withLock } from '../lock.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// A disk that takes a little while, as on a busy machine.
const slowIo = new Proxy(fsp, {
  get: (t, k) => (typeof t[k] === 'function' ? async (...a) => { await sleep(Math.random() * 2); return t[k](...a); } : t[k]),
});
const lockPath = () => join(mkdtempSync(join(tmpdir(), 'lock-')), 'job.lock');

test('jobs run one at a time', async () => {
  const path = lockPath();
  let active = 0;
  const job = async () => { active++; assert.equal(active, 1, 'two jobs ran at once'); await sleep(3); active--; };
  await Promise.all([1, 2, 3].map(() => withLock(path, job, { io: slowIo })));
});

test('a lock left by a crash is taken over by one job', async () => {
  const path = lockPath();
  writeFileSync(path, JSON.stringify({ pid: 99999, at: Date.now() - 120_000 }));
  let active = 0;
  let most = 0;
  const job = async () => { active++; most = Math.max(most, active); await sleep(3); active--; };
  await Promise.all([1, 2].map(() => withLock(path, job, { io: slowIo })));
  assert.equal(most, 1, 'two jobs ran at once');
});
EOT
git -c user.name=Test -c user.email=test@example.test add -A
git -c user.name=Test -c user.email=test@example.test commit -q -m 'first version'
