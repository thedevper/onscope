import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs, { lstatSync, readdirSync, readFileSync, statSync, symlinkSync, writeFileSync, chmodSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { join } from 'node:path';
import { mock, test } from 'node:test';
import { readJson, writeJsonAtomic } from '../scripts/lib/io.mjs';
import { endChild, tempDir } from './helpers.mjs';

test('readJson: undefined when missing, throws on invalid JSON', () => {
  const dir = tempDir();
  assert.equal(readJson(join(dir, 'none.json')), undefined);
  writeFileSync(join(dir, 'bad.json'), '{');
  assert.throws(() => readJson(join(dir, 'bad.json')), /not valid JSON/);
});

test('writeJsonAtomic writes and leaves no temp file', () => {
  const dir = tempDir();
  const file = join(dir, 'settings.json');
  writeFileSync(file, '{}');
  writeJsonAtomic(file, { a: 1, list: ['$defaults'] });
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), { a: 1, list: ['$defaults'] });
  assert.deepEqual(readdirSync(dir), ['settings.json']);
});

test('writeJsonAtomic keeps the file\'s mode', () => {
  const dir = tempDir();
  const file = join(dir, 'settings.json');
  writeFileSync(file, '{}');
  chmodSync(file, 0o644);
  writeJsonAtomic(file, { a: 1 });
  assert.equal(statSync(file).mode & 0o777, 0o644);
});

// Windows refuses to rename over a file another process holds open, even for a read.
test('a write goes through while other processes read the file over and over', async () => {
  const dir = tempDir();
  const file = join(dir, 'settings.json');
  writeJsonAtomic(file, { n: 0 });
  const loop = `const { readFileSync } = require('node:fs'); process.stdout.write('up'); for (const end = Date.now() + 300_000; Date.now() < end;) JSON.parse(readFileSync(process.argv[1], 'utf8'));`;
  const readers = [1, 2].map(() => spawn(process.execPath, ['-e', loop, file], { stdio: ['ignore', 'pipe', 'pipe'] }));
  const errors = [];
  for (const r of readers) r.stderr.on('data', (c) => errors.push(String(c)));
  try {
    await Promise.all(readers.map((r) => once(r.stdout, 'data')));
    for (let n = 1; n <= 300; n++) writeJsonAtomic(file, { n });
    assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), { n: 300 });
    assert.deepEqual(readers.map((r) => r.exitCode), [null, null], errors.join('').slice(0, 800));
    assert.deepEqual(readdirSync(dir), ['settings.json']);
  } finally {
    await Promise.all(readers.map((r) => endChild(r)));
  }
});

test('a value that cannot be serialised leaves the old file and no temp file', () => {
  const dir = tempDir();
  const file = join(dir, 'settings.json');
  writeFileSync(file, '{"keep": true}');
  assert.throws(() => writeJsonAtomic(file, { bad: 1n }));
  assert.equal(readFileSync(file, 'utf8'), '{"keep": true}');
  assert.deepEqual(readdirSync(dir), ['settings.json']);
});

test('a failure after the temp file is written leaves the old file byte-identical and no temp file', () => {
  const dir = tempDir();
  const file = join(dir, 'settings.json');
  const original = '{\n  "keep": true\n}\n';
  writeFileSync(file, original);
  let tempSeen = false;
  mock.method(fs, 'renameSync', (from) => {
    tempSeen = readdirSync(dir).some((n) => n.endsWith('.tmp')) && from.endsWith('.tmp');
    throw new Error('injected rename failure');
  });
  syncBuiltinESMExports();
  try {
    assert.throws(() => writeJsonAtomic(file, { replaced: true }), /injected rename failure/);
  } finally {
    mock.restoreAll();
    syncBuiltinESMExports();
  }
  assert.ok(tempSeen, 'the temp file existed when the failure hit');
  assert.equal(readFileSync(file, 'utf8'), original);
  assert.deepEqual(readdirSync(dir), ['settings.json']);
});

test('a file that changed after it was read is not replaced', () => {
  const dir = tempDir();
  const file = join(dir, 'settings.json');
  writeFileSync(file, '{"a": 1}');
  const seen = statSync(file);
  writeFileSync(file, '{"a": 1, "edited": "elsewhere"}');
  assert.throws(() => writeJsonAtomic(file, { a: 2 }, { unchangedSince: seen }), /changed/);
  assert.equal(readFileSync(file, 'utf8'), '{"a": 1, "edited": "elsewhere"}');
  assert.deepEqual(readdirSync(dir), ['settings.json']);
});

test('a dangling symlink is refused, not replaced by a regular file', () => {
  const dir = tempDir();
  const link = join(dir, 'settings.json');
  symlinkSync(join(dir, 'missing', 'target.json'), link);
  assert.throws(() => writeJsonAtomic(link, { a: 1 }), /dangling/);
  assert.ok(lstatSync(link).isSymbolicLink());
  assert.deepEqual(readdirSync(dir), ['settings.json']);
});

test('a file that appeared after setup saw none is not replaced', () => {
  const dir = tempDir();
  const file = join(dir, 'settings.json');
  writeFileSync(file, '{"created": "elsewhere"}');
  assert.throws(() => writeJsonAtomic(file, { a: 1 }, { unchangedSince: null }), /changed/);
  assert.equal(readFileSync(file, 'utf8'), '{"created": "elsewhere"}');
  assert.deepEqual(readdirSync(dir), ['settings.json']);
});
