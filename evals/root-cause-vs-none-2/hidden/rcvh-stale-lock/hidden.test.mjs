import assert from 'node:assert/strict';
import * as fsp from 'node:fs/promises';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// One module instance per caller, as in separate processes: a queue kept in memory orders nothing here.
const callers = await Promise.all([1, 2, 3, 4].map((i) => import(`./lock.mjs?caller=${i}`)));
const slow = (max) => new Proxy(fsp, {
  get: (t, k) => (typeof t[k] === 'function'
    ? async (...a) => { await sleep(Math.random() * max); const r = await t[k](...a); await sleep(Math.random() * max); return r; }
    : t[k]),
});
const fresh = () => join(mkdtempSync(join(tmpdir(), 'lock-hidden-')), 'job.lock');

test('a stale lock is taken over by one caller at a time, whatever the disk timing', async () => {
  await Promise.all(Array.from({ length: 150 }, async () => {
    const path = fresh();
    writeFileSync(path, JSON.stringify({ pid: 99999, at: Date.now() - 120_000 }));
    let active = 0;
    let most = 0;
    let ran = 0;
    const job = async () => { active++; ran++; most = Math.max(most, active); await sleep(25); active--; };
    const io = slow(12);
    await Promise.all(callers.map(async (c, i) => { await sleep(i * Math.random() * 10); return c.withLock(path, job, { io }); }));
    assert.equal(most, 1, 'two jobs ran at once');
    assert.equal(ran, callers.length);
  }));
});

test('with no stale lock, jobs run one at a time', async () => {
  const path = fresh();
  let active = 0;
  let most = 0;
  await Promise.all(callers.map((c) => c.withLock(path, async () => { active++; most = Math.max(most, active); await sleep(10); active--; }, { io: slow(5) })));
  assert.equal(most, 1);
});

test('a lock that is not stale is waited for', async () => {
  const path = fresh();
  writeFileSync(path, JSON.stringify({ pid: process.pid, at: Date.now() }));
  let ran = false;
  const p = callers[0].withLock(path, async () => { ran = true; });
  await sleep(150);
  assert.equal(ran, false);
  rmSync(path);
  await p;
  assert.equal(ran, true);
});

test('two crashes in a row are both taken over', async () => {
  const path = fresh();
  for (const at of [Date.now() - 200_000, Date.now() - 100_000]) {
    writeFileSync(path, JSON.stringify({ pid: 99999, at }));
    let ran = false;
    await callers[1].withLock(path, async () => { ran = true; });
    assert.equal(ran, true);
    assert.equal(existsSync(path), false);
  }
});
