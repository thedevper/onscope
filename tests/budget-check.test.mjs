import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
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

// A fake claude for B1: logs each call (cwd, whether it was empty, args) and prints usage JSON that
// depends on --plugin-dir / --append-system-prompt. FAKE_MODE picks ok, over or garbled output.
function fakeClaude() {
  const dir = tempDir();
  const bin = join(dir, 'claude');
  const log = join(dir, 'calls.jsonl');
  writeFileSync(bin, `#!${process.execPath}
const fs = require('node:fs');
const a = process.argv.slice(2);
const i = a.indexOf('--append-system-prompt');
fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify({ cwd: process.cwd(), empty: fs.readdirSync('.').length === 0, args: a, append: i < 0 ? null : a[i + 1] }) + '\\n');
const mode = process.env.FAKE_MODE || 'ok';
if (mode === 'garbled') { process.stdout.write('not json'); process.exit(0); }
const extra = mode === 'over' ? 4500 : 2000;
let total = 20000 + (a.includes('--plugin-dir') ? extra : 0) + (i < 0 ? 0 : 1500);
process.stdout.write(JSON.stringify({ usage: { input_tokens: 10, cache_read_input_tokens: total - 110, cache_creation_input_tokens: 100 } }));
`, { mode: 0o755 });
  const calls = () => (existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : []);
  return { bin, calls };
}

test('--b1 fills the B1 row from three claude calls, each in a fresh empty folder that is removed', () => {
  const fake = fakeClaude();
  const res = run('scripts/budget-check.mjs', { args: ['--b1'], env: { HOME: tempDir(), ONSCOPE_CLAUDE_BIN: fake.bin } });
  assert.equal(res.code, 0, res.stderr);
  assert.match(res.stdout, /^B1 +startup context +≤ 4,000 tokens +\+2000 \(worst \+3500\) +✅/m);
  const calls = fake.calls();
  assert.equal(calls.length, 3);
  assert.equal(new Set(calls.map((c) => c.cwd)).size, 3);
  for (const c of calls) {
    assert.ok(c.empty, `cwd not empty: ${c.cwd}`);
    assert.ok(!existsSync(c.cwd), `cwd left behind: ${c.cwd}`);
    assert.ok(c.args.includes('--max-turns') && c.args.includes('haiku'));
    assert.ok(c.args.includes('--strict-mcp-config'), 'MCP servers stay off so runs repeat');
  }
  assert.equal(calls.filter((c) => c.args.includes('--plugin-dir')).length, 2);
  // The worst case appends the real B3 resume injection (Thai text from the SessionStart hook).
  const worst = calls.find((c) => c.append !== null);
  assert.ok(worst.append.length > 500 && /ที่/.test(worst.append), 'worst case uses the B3 injection');
});

test('--b1 warns when B1 is over 4,000 and still exits 0', () => {
  const fake = fakeClaude();
  const res = run('scripts/budget-check.mjs', { args: ['--b1'], env: { HOME: tempDir(), ONSCOPE_CLAUDE_BIN: fake.bin, FAKE_MODE: 'over' } });
  assert.equal(res.code, 0, res.stderr);
  assert.match(res.stdout, /^B1 .*\+4500 \(worst \+6000\) +⚠️/m);
});

test('--b1 with a garbled claude reply says not measured and exits 1', () => {
  const fake = fakeClaude();
  const res = run('scripts/budget-check.mjs', { args: ['--b1'], env: { HOME: tempDir(), ONSCOPE_CLAUDE_BIN: fake.bin, FAKE_MODE: 'garbled' } });
  assert.equal(res.code, 1);
  assert.match(res.stdout, /^B1 .*not measured: \S/m);
});

test('--b1 with a missing claude binary says not measured and exits 1', () => {
  const res = run('scripts/budget-check.mjs', { args: ['--b1'], env: { HOME: tempDir(), ONSCOPE_CLAUDE_BIN: join(tempDir(), 'nope') } });
  assert.equal(res.code, 1);
  assert.match(res.stdout, /^B1 .*not measured: \S/m);
});

test('without --b1 claude is never called and B1 points at --b1', () => {
  const fake = fakeClaude();
  const res = run('scripts/budget-check.mjs', { env: { HOME: tempDir(), ONSCOPE_CLAUDE_BIN: fake.bin } });
  assert.equal(res.code, 0, res.stderr);
  assert.equal(fake.calls().length, 0);
  assert.match(res.stdout, /^B1 .*not measured: run with --b1/m);
});
