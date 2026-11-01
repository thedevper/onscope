import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { test } from 'node:test';
import { ROOT } from './helpers.mjs';

// Policy lint, not a boundary: it keeps onscope's own code from writing approvals. What stops the
// master model is the master sandbox (masterSettings in worker.mjs, tested in worker.test.mjs).
const ALLOWED = new Set(['mods/master-pane.tsx', 'scripts/broker.mjs']);
const SKIP = /^(\.git|node_modules|tests|docs)(\/|$)/;

function walk(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const abs = join(dir, e.name);
    const rel = relative(ROOT, abs);
    if (SKIP.test(rel)) return [];
    return e.isDirectory() ? walk(abs) : [rel];
  });
}

test('policy lint: only the master pane and the broker name the decision file', () => {
  const offenders = walk(ROOT).filter((f) => !ALLOWED.has(f) && /\.decision\b/.test(readFileSync(join(ROOT, f), 'utf8')));
  assert.deepEqual(offenders, []);
});

test('policy lint: the broker has no plain file-write call; stdout goes through fd 1 only', () => {
  const src = readFileSync(join(ROOT, 'scripts', 'broker.mjs'), 'utf8');
  assert.doesNotMatch(src, /writeFileSync|appendFileSync|createWriteStream|openSync|renameSync|copyFileSync/);
  for (const m of src.matchAll(/writeSync\(([^,]*),/g)) assert.equal(m[1], '1', 'writeSync only to stdout');
  assert.equal((src.match(/writeJsonAtomic\(/g) ?? []).length, 1);
  assert.match(src, /writeJsonAtomic\(requestPath,/);
});

test('policy lint: the master skill and its scripts carry no way to write an approval', () => {
  for (const f of walk(join(ROOT, 'skills', 'master'))) {
    const text = readFileSync(join(ROOT, f), 'utf8');
    assert.doesNotMatch(text, /\.decision\b/, f);
    assert.doesNotMatch(text, /(echo|printf)[^\n]*\ballow\b[^\n]*>/, f);
  }
});
