import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { ROOT, tempDir } from './helpers.mjs';

// #1122: pickBase read `git rev-parse HEAD` stdout without a status check, so a git that cannot spawn threw.
for (const role of ['dev', 'dev-ops']) {
  test(`#1122: ${role} pickBase returns null when git cannot spawn`, async () => {
    const { pickBase } = await import(pathToFileURL(join(ROOT, 'plugins', role, 'scripts', 'lib', 'base.mjs')).href);
    const empty = join(tempDir(), 'no-bin');
    mkdirSync(empty);
    const path = process.env.PATH;
    process.env.PATH = empty;
    try {
      assert.equal(pickBase(empty, undefined), null);
    } finally {
      process.env.PATH = path;
    }
  });
}
