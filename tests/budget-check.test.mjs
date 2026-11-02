import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { run, tempDir } from './helpers.mjs';

test('prints the B1-B7 table for this repo and exits 0', () => {
  const res = run('scripts/budget-check.mjs', { env: { HOME: tempDir() } });
  assert.equal(res.code, 0, res.stderr);
  for (const id of ['B1', 'B2', 'B3', 'B4', 'B5', 'B6', 'B7']) assert.match(res.stdout, new RegExp(`^${id} `, 'm'));
  assert.match(res.stdout, /^B4 .*8 \/ 2 +✅/m);
  // Raised from 3,000 by the owner on 2026-11-02: a full Thai resume costs about 1,400 tokens.
  assert.match(res.stdout, /^B1 +startup context +≤ 4,000 tokens/m);
});

test('over-budget numbers warn and still exit 0', () => {
  const repo = tempDir();
  mkdirSync(join(repo, 'rules'));
  writeFileSync(join(repo, 'rules', 'rules.md'), 'x'.repeat(4001));
  mkdirSync(join(repo, 'skills', 'long'), { recursive: true });
  writeFileSync(join(repo, 'skills', 'long', 'SKILL.md'), `---\nname: long\ndescription: >\n  ${'word '.repeat(70)}\n---\n# Long\n`);
  mkdirSync(join(repo, 'skills', 'short'), { recursive: true });
  writeFileSync(join(repo, 'skills', 'short', 'SKILL.md'), '---\nname: short\ndescription: "Use when testing."\n---\n');
  const res = run('scripts/budget-check.mjs', { args: [repo], env: { HOME: tempDir() } });
  assert.equal(res.code, 0, res.stderr);
  assert.match(res.stdout, /^B2 .*4001 +⚠️/m);
  assert.match(res.stdout, /^B6 .*2 \/ 1 +⚠️/m);
  assert.match(res.stdout, /skills\/long\/SKILL\.md: description is 349 chars/);
  assert.match(res.stdout, /2 budget\(s\) over: warn only/);
});
