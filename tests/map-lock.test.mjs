import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { ROOT, tempDir } from './helpers.mjs';

const worker = (file, times, hold = 0) =>
  new Promise((done) => {
    const p = spawn(process.execPath, [join(ROOT, 'tests', 'map-lockworker.mjs'), file, String(times), String(hold)], { env: { PATH: process.env.PATH, ONSCOPE_LOCK_WAIT_MS: '20000' } });
    let err = '';
    p.stderr.on('data', (c) => (err += c));
    p.on('close', (code) => done({ code, err }));
  });

test('two processes contending for one lock lose no update', async () => {
  const dir = tempDir();
  const file = join(dir, 'counter');
  const res = await Promise.all([worker(file, 40), worker(file, 40)]);
  for (const r of res) assert.equal(r.code, 0, r.err);
  assert.equal(readFileSync(file, 'utf8'), '80');
  assert.deepEqual(readdirSync(dir), ['counter'], 'no lock or temp file is left behind');
});

test('a stale lock is taken over by exactly one of several racing processes (review MEDIUM)', async () => {
  for (let round = 0; round < 15; round++) {
    const dir = tempDir();
    const file = join(dir, 'counter');
    writeFileSync(`${file}.lock`, '99999999 dead-holder');
    const old = new Date(Date.now() - 60_000);
    utimesSync(`${file}.lock`, old, old);
    // Each holds the lock for 30 ms, so a second takeover of a fresh lock would overlap and lose an update.
    const res = await Promise.all(Array.from({ length: 6 }, () => worker(file, 2, 30)));
    for (const r of res) assert.equal(r.code, 0, r.err);
    assert.equal(readFileSync(file, 'utf8'), '12', `round ${round}`);
    assert.equal(existsSync(`${file}.lock`), false);
  }
});

test('a holder whose lock was taken over does not remove the new holder\'s lock (review MEDIUM)', () => {
  const dir = tempDir();
  const file = join(dir, 'f');
  // Run inside one process: the inner fn replaces the lock (as a takeover would), then returns.
  const script = `
    import { writeFileSync, readFileSync, existsSync } from 'node:fs';
    import { withLock } from ${JSON.stringify(join(ROOT, 'skills/map/scripts/store.mjs'))};
    const f = ${JSON.stringify(file)};
    withLock(f, () => writeFileSync(f + '.lock', '4242 someone-else'));
    process.stdout.write(existsSync(f + '.lock') ? readFileSync(f + '.lock', 'utf8') : 'gone');
  `;
  return new Promise((done) => {
    const p = spawn(process.execPath, ['--input-type=module', '-e', script], { env: { PATH: process.env.PATH } });
    let out = '';
    p.stdout.on('data', (c) => (out += c));
    p.on('close', () => {
      assert.equal(out, '4242 someone-else');
      done();
    });
  });
});

const lockOnce = (file, wait = '300') =>
  new Promise((done) => {
    const p = spawn(process.execPath, [join(ROOT, 'tests', 'map-lockworker.mjs'), file, '1'], { env: { PATH: process.env.PATH, ONSCOPE_LOCK_WAIT_MS: wait } });
    let err = '';
    p.stderr.on('data', (c) => (err += c));
    p.on('close', (code) => done({ code, err }));
  });

test('an old lock whose holder is still alive is not taken over; a dead holder\'s lock is taken at once', async () => {
  const dir = tempDir();
  const file = join(dir, 'counter');
  writeFileSync(`${file}.lock`, `${process.pid} live-holder`);
  const old = new Date(Date.now() - 60_000);
  utimesSync(`${file}.lock`, old, old);
  const busy = await lockOnce(file);
  assert.notEqual(busy.code, 0, 'a live holder keeps its lock past 30 s');
  assert.match(busy.err, /locked/);
  assert.equal(readFileSync(`${file}.lock`, 'utf8'), `${process.pid} live-holder`);

  writeFileSync(`${file}.lock`, '99999999 dead-holder');
  const res = await lockOnce(file);
  assert.equal(res.code, 0, res.err);
  assert.equal(readFileSync(file, 'utf8'), '1');
});
