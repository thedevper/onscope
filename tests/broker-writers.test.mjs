import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { test } from 'node:test';
import { ROOT } from './helpers.mjs';

// Policy lint, not a boundary: it keeps onscope's own code from writing approvals. The master runs
// without a sandbox (owner decision 2026-11-02); a decision without its nonce counts as deny.
const ALLOWED = new Set(['mods/master-pane.tsx', 'scripts/broker.mjs']);
// The board (.onscope) is prose like docs, and a board-only change no longer runs CI, so it is not linted.
const SKIP = /^(\.git|node_modules|tests|docs|\.onscope)(\/|$)/;

function walk(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const abs = join(dir, e.name);
    const rel = relative(ROOT, abs);
    if (SKIP.test(rel)) return [];
    return e.isDirectory() ? walk(abs) : [rel];
  });
}

// The decision file's name, not a `.decision` property (map.mjs reads o.decision for a thread's Decisions).
const DECISION_FILE = /(?<![\w$)\]])\.decision\b|[\w$]\.decision['"`]/;

test('policy lint: the decision-file pattern tells file names from properties', () => {
  for (const hit of ['join(queue, `${id}.decision`)', "f.replace(/x/, '.decision')", 'queue/<id>.decision', 'echo allow > "abc.decision"']) assert.match(hit, DECISION_FILE, hit);
  for (const miss of ['if (o.decision !== undefined)', 'val(o.decision, "decision")', 'input.decision?.behavior']) assert.doesNotMatch(miss, DECISION_FILE, miss);
});

test('policy lint: only the master pane and the broker name the decision file', () => {
  const offenders = walk(ROOT).filter((f) => !ALLOWED.has(f) && DECISION_FILE.test(readFileSync(join(ROOT, f), 'utf8')));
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
    assert.doesNotMatch(text, DECISION_FILE, f);
    assert.doesNotMatch(text, /(echo|printf)[^\n]*\ballow\b[^\n]*>/, f);
  }
});
