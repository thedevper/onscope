import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { ROOT } from './helpers.mjs';

test('loading the helpers clears test folders a killed run left behind, and keeps fresh ones', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'helpers-sweep-'));
  try {
    const old = join(tmp, 'onscope-test-old123');
    const oldRm = join(tmp, 'onscope-rm-old456');
    const fresh = join(tmp, 'onscope-test-new789');
    const other = join(tmp, 'other-old000');
    for (const d of [old, oldRm, fresh, other]) mkdirSync(join(d, 'sub'), { recursive: true });
    const dayAgo = (Date.now() - 864e5) / 1000;
    for (const d of [old, oldRm, other]) utimesSync(d, dayAgo, dayAgo);
    const res = spawnSync(process.execPath, ['--input-type=module', '-e', `await import(${JSON.stringify(pathToFileURL(join(ROOT, 'tests', 'helpers.mjs')).href)})`], { env: { PATH: process.env.PATH, TMPDIR: tmp + '/' }, encoding: 'utf8' });
    assert.equal(res.status, 0, res.stderr);
    assert.equal(existsSync(old), false, 'an old onscope-test- folder goes');
    assert.equal(existsSync(oldRm), false, 'any old onscope- test folder goes');
    assert.equal(existsSync(fresh), true, 'a folder a running test may still use stays');
    assert.equal(existsSync(other), true, 'folders that are not ours stay');
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});
