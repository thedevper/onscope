import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { ROOT } from './helpers.mjs';
import { repoFiles } from './mods/helpers/roots.mjs';

// Policy lint, not a boundary: it keeps onscope's own code from writing approvals. The master runs
// without a sandbox (owner decision 2026-11-02); a decision without its nonce counts as deny.
// Owner 2026-11-16: the owner approves from the master chat too ("คำสั่งผ่าน master ถือเป็นคำสั่งของฉัน"), so worker.mjs
// --approve writes a decision, only behind the owner's proof (below); lib/approve.mjs reads the file's name.
const MASTER_WRITER = 'skills/master/scripts/worker.mjs';
const ALLOWED = new Set(['mods/master-pane.tsx', 'scripts/broker.mjs', MASTER_WRITER, 'skills/master/scripts/lib/approve.mjs']);
// The board (.onscope) is prose like docs, and a board-only change no longer runs CI, so it is not linted.
const SKIP = /^(tests|docs|\.onscope)(\/|$)/;

// The decision file's name, not a `.decision` property (map.mjs reads o.decision for a thread's Decisions).
const DECISION_FILE = /(?<![\w$)\]?])\.decision\b|[\w$]\.decision['"`]/;

test('policy lint: the decision-file pattern tells file names from properties', () => {
  for (const hit of ['join(queue, `${id}.decision`)', "f.replace(/x/, '.decision')", 'queue/<id>.decision', 'echo allow > "abc.decision"']) assert.match(hit, DECISION_FILE, hit);
  for (const miss of ['if (o.decision !== undefined)', 'val(o.decision, "decision")', 'input.decision?.behavior', 'r?.decision === "allow"']) assert.doesNotMatch(miss, DECISION_FILE, miss);
});

test('policy lint: only the master pane and the broker name the decision file', () => {
  const offenders = repoFiles().filter((f) => !SKIP.test(f)).filter((f) => !ALLOWED.has(f) && DECISION_FILE.test(readFileSync(join(ROOT, f), 'utf8')));
  assert.deepEqual(offenders, []);
});

test('policy lint: the broker has no plain file-write call; stdout goes through fd 1 only', () => {
  const src = readFileSync(join(ROOT, 'scripts', 'broker.mjs'), 'utf8');
  assert.doesNotMatch(src, /writeFileSync|appendFileSync|createWriteStream|openSync|renameSync|copyFileSync/);
  for (const m of src.matchAll(/writeSync\(([^,]*),/g)) assert.equal(m[1], '1', 'writeSync only to stdout');
  // Two writes: the request, and (#550) --watch --once's list of request ids it printed, in the data dir, never the queue.
  assert.equal((src.match(/writeJsonAtomic\(/g) ?? []).length, 2);
  assert.match(src, /writeJsonAtomic\(requestPath,/);
  assert.match(src, /writeJsonAtomic\(seenFile,/);
  assert.match(src, /const seenFile = join\(D, 'watch-seen\.json'\);/);
  // #823: a third, through scripts/missed.mjs: the missed ledger, one line per request denied unanswered, never the queue.
  assert.equal((src.match(/recordMissed\(/g) ?? []).length, 1);
  const missed = readFileSync(join(ROOT, 'scripts', 'missed.mjs'), 'utf8');
  assert.equal((missed.match(/appendFileSync\(/g) ?? []).length, 1);
  assert.match(missed, /function recordLine\(file, rec\) \{[\s\S]{0,120}appendFileSync\(file,/);
  // #823 item 4: and a fourth, the used mark of a re-offer allow, in the answers file, under its lock.
  // And a fifth, the reasked mark that closes a row the worker asked again, in the answers file, under its lock.
  assert.deepEqual([...missed.matchAll(/recordLine\((join\(D, MISSED_FILE\)|[^,]+),/g)].map((m) => m[1]), ['join(D, MISSED_FILE)', 'file', 'file', 'file']);
  assert.match(missed, /const file = join\(D, ANSWERS_FILE\);[\s\S]{0,400}withLock\(file, \(\) => \{[\s\S]{0,300}recordLine\(file, \{[^}]*used: true \}\)/);
  assert.match(missed, /const file = join\(D, ANSWERS_FILE\);[\s\S]{0,600}withLock\(file, \(\) => \{[\s\S]{0,300}recordLine\(file, \{[^}]*decision: 'reasked', by: 'broker' \}\)/);
});

test('policy lint: the master skill writes an approval in one place only, after the owner\'s proof', () => {
  for (const f of repoFiles().filter((f) => f.startsWith('skills/master/'))) {
    const text = readFileSync(join(ROOT, f), 'utf8');
    if (!ALLOWED.has(f)) assert.doesNotMatch(text, DECISION_FILE, f);
    assert.doesNotMatch(text, /(echo|printf)[^\n]*\ballow\b[^\n]*>/, f);
  }
  assert.doesNotMatch(readFileSync(join(ROOT, 'skills', 'master', 'scripts', 'lib', 'approve.mjs'), 'utf8'), /writeFileSync|renameSync|linkSync|openSync/);
  const src = readFileSync(join(ROOT, MASTER_WRITER), 'utf8');
  const writes = src.split('\n').filter((l) => DECISION_FILE.test(l));
  assert.equal(writes.length, 1, writes.join('\n'));
  const fn = src.slice(src.indexOf('async function approve('), src.indexOf(writes[0]));
  assert.match(fn, /const allow = verdict === 'allow';/);
  assert.match(fn, /if \(allow && !proof\.ok\) throw/, 'the allow is refused without the owner\'s proof before the write');
});
