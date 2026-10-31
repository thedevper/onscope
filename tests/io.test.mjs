import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync, writeFileSync, chmodSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { readJson, writeJsonAtomic } from '../scripts/lib/io.mjs';
import { tempDir } from './helpers.mjs';

test('readJson: undefined when missing, throws on invalid JSON', () => {
  const dir = tempDir();
  assert.equal(readJson(join(dir, 'none.json')), undefined);
  writeFileSync(join(dir, 'bad.json'), '{');
  assert.throws(() => readJson(join(dir, 'bad.json')), /not valid JSON/);
});

test('writeJsonAtomic writes, keeps the mode and leaves no temp file', () => {
  const dir = tempDir();
  const file = join(dir, 'settings.json');
  writeFileSync(file, '{}');
  chmodSync(file, 0o644);
  writeJsonAtomic(file, { a: 1, list: ['$defaults'] });
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), { a: 1, list: ['$defaults'] });
  assert.equal(statSync(file).mode & 0o777, 0o644);
  assert.deepEqual(readdirSync(dir), ['settings.json']);
});

test('a value that cannot be serialised leaves the old file and no temp file', () => {
  const dir = tempDir();
  const file = join(dir, 'settings.json');
  writeFileSync(file, '{"keep": true}');
  assert.throws(() => writeJsonAtomic(file, { bad: 1n }));
  assert.equal(readFileSync(file, 'utf8'), '{"keep": true}');
  assert.deepEqual(readdirSync(dir), ['settings.json']);
});
