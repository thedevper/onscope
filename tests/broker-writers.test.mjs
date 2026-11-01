import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { test } from 'node:test';
import { ROOT } from './helpers.mjs';

// Only a human button press in the master pane approves. So no file in the plugin may name the
// decision file except the pane (M8) that writes it and the broker that reads and removes it,
// and the broker itself has no plain file-write call at all.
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

test('only the master pane and the broker name the decision file', () => {
  const offenders = walk(ROOT).filter((f) => !ALLOWED.has(f) && /\.decision\b/.test(readFileSync(join(ROOT, f), 'utf8')));
  assert.deepEqual(offenders, []);
});

test('the broker never writes a decision: no plain write calls, only the atomic request write', () => {
  const src = readFileSync(join(ROOT, 'scripts', 'broker.mjs'), 'utf8');
  assert.doesNotMatch(src, /writeFileSync|appendFileSync|createWriteStream|openSync|renameSync|copyFileSync/);
  assert.equal((src.match(/writeJsonAtomic\(/g) ?? []).length, 1);
  assert.match(src, /writeJsonAtomic\(requestPath,/);
});

test('the master skill and worker script carry no way to write an approval', () => {
  const dir = join(ROOT, 'skills', 'master');
  for (const f of walk(dir)) {
    const text = readFileSync(join(ROOT, f), 'utf8');
    assert.doesNotMatch(text, /\.decision\b/, f);
    assert.doesNotMatch(text, /(echo|printf)[^\n]*\ballow\b[^\n]*>/, f);
  }
});
