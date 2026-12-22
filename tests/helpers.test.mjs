import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { endChild, ROOT } from './helpers.mjs';

test('loading the helpers clears test folders a killed run left behind, and keeps fresh ones', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'helpers-sweep-'));
  try {
    const old = join(tmp, 'onscope-test-old123');
    const oldRm = join(tmp, 'onscope-rm-old456');
    const fresh = join(tmp, 'onscope-test-new789');
    const other = join(tmp, 'other-old000');
    // #816: a run's root holds its runner's pid; while that pid lives the root is kept, however old its mtime.
    const live = join(tmp, 'onscope-suite-live01');
    const dead = join(tmp, 'onscope-suite-dead02');
    for (const d of [old, oldRm, fresh, other, live, dead]) mkdirSync(join(d, 'sub'), { recursive: true });
    writeFileSync(join(live, 'run.pid'), String(process.pid));
    const gone = spawnSync(process.execPath, ['-e', 'console.log(process.pid)'], { encoding: 'utf8' });
    writeFileSync(join(dead, 'run.pid'), gone.stdout.trim());
    const dayAgo = (Date.now() - 864e5) / 1000;
    for (const d of [old, oldRm, other, live, dead]) utimesSync(d, dayAgo, dayAgo);
    const res = spawnSync(process.execPath, ['--input-type=module', '-e', `await import(${JSON.stringify(pathToFileURL(join(ROOT, 'tests', 'helpers.mjs')).href)})`], { env: { PATH: process.env.PATH, TMPDIR: tmp + '/' }, encoding: 'utf8' });
    assert.equal(res.status, 0, res.stderr);
    assert.equal(existsSync(old), false, 'an old onscope-test- folder goes');
    assert.equal(existsSync(oldRm), false, 'any old onscope- test folder goes');
    assert.equal(existsSync(fresh), true, 'a folder a running test may still use stays');
    assert.equal(existsSync(other), true, 'folders that are not ours stay');
    assert.equal(existsSync(join(live, 'sub')), true, 'the root of a run still running stays');
    assert.equal(existsSync(dead), false, 'an old root whose run has ended goes');
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

// #488: a temp dir that could not be removed (ENOTEMPTY while a check still wrote there) threw from tempDir()'s hook, and
// node:test then skipped the test's later after hooks, the one that killed that check among them: it lived, and kept the
// file's process alive for 40+ minutes. The failed removal still fails the file and names the test; the hooks still run.
test("a temp dir that cannot be removed fails the file, names the test, and still lets the test's later after hooks run", () => {
  const tmp = mkdtempSync(join(tmpdir(), 'helpers-stuck-'));
  try {
    const file = join(tmp, 'stuck.test.mjs');
    const helpers = JSON.stringify(pathToFileURL(join(ROOT, 'tests', 'helpers.mjs')).href);
    // A read-only subfolder with a file in it cannot be emptied, so the removal fails; the later hook restores it.
    writeFileSync(file, `import { chmodSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { tempDir } from ${helpers};
test('leaves a folder it cannot remove', (t) => {
  const dir = tempDir();
  mkdirSync(join(dir, 'ro'));
  writeFileSync(join(dir, 'ro', 'f'), '');
  chmodSync(join(dir, 'ro'), 0o500);
  t.after(() => {
    chmodSync(join(dir, 'ro'), 0o700);
    rmSync(dir, { recursive: true, force: true });
    console.log('later hook ran');
  });
});
`);
    const res = spawnSync(process.execPath, ['--test', '--test-reporter=spec', file], { env: { PATH: process.env.PATH, TMPDIR: tmp + '/' }, encoding: 'utf8' });
    const out = res.stdout + res.stderr;
    assert.notEqual(res.status, 0, `a failed removal still fails the file:\n${out}`);
    assert.match(out, /temp dir cleanup failed after test "leaves a folder it cannot remove" in .*stuck\.test\.mjs: E\w+; left: ro, ro\/f/);
    assert.match(out, /later hook ran/, `the test's later after hook still ran:\n${out}`);
  } finally {
    // Had the later hook been skipped, its read-only folder would still block this removal.
    for (const d of readdirSync(tmp)) if (existsSync(join(tmp, d, 'ro'))) chmodSync(join(tmp, d, 'ro'), 0o700);
    rmSync(tmp, { recursive: true, force: true });
  }
});

// #488: an after hook gets no test timeout, so endChild must never wait forever: a spawn that failed has no pid and
// never emits 'exit'.
test('endChild ends a live child and waits for it, and returns at once for one whose spawn failed', async () => {
  const live = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 300000)'], { stdio: 'ignore' });
  await Promise.all([live].map(endChild)); // as the hooks call it: map's index must not become a signal
  assert.equal(live.signalCode, 'SIGKILL');
  const failed = spawn(join(tmpdir(), 'onscope-no-such-binary-488'), [], { stdio: 'ignore' });
  failed.on('error', () => {});
  const t0 = Date.now();
  await endChild(failed);
  assert.ok(Date.now() - t0 < 1000, `returned after ${Date.now() - t0} ms`);
});
