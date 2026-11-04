import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { ROOT, run, tempDir } from './helpers.mjs';

test('prints the B1-B7 table for this repo and exits 0', () => {
  const res = run('scripts/budget-check.mjs', { env: { HOME: tempDir() } });
  assert.equal(res.code, 0, res.stderr);
  for (const id of ['B1', 'B2', 'B3', 'B4', 'B5', 'B6', 'B7']) assert.match(res.stdout, new RegExp(`^${id} `, 'm'));
  assert.match(res.stdout, /^B4 .*✅/m); // not the real count: a hook change must not break this test (rule 10)
  // Raised from 3,000 on 2026-11-02 (a full Thai resume costs about 1,400 tokens) and to 4,500 on 2026-11-04 (the 0.2.0 rules page); kept there after the 0.2.2 cut (worst +4,110).
  assert.match(res.stdout, /^B1 +startup context +≤ 4,500 tokens/m);
});

test('B3 is measured and leaves no fixture folder behind, not even one a late scan writes into', () => {
  // budget-check makes its B3 fixture in the temp dir; TMPDIR points that at a folder this test owns.
  const tmp = tempDir();
  const res = run('scripts/budget-check.mjs', { env: { HOME: tempDir(), TMPDIR: tmp } });
  assert.equal(res.code, 0, res.stderr);
  assert.match(res.stdout, /^B3 +resume injection +≤ 2,000 chars +[1-9]\d* /m, 'B3 still measures the resume');
  // A scan spawned by the fixture's session-start would recreate the folder when it logs, after the cleanup.
  // Wait 1 s (before the fix the leftover showed 26-39 ms after exit): a slower machine can only make this miss
  // a late write, a false pass, never fail wrongly.
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1000);
  assert.deepEqual(readdirSync(tmp).filter((n) => n.startsWith('onscope-b3-')), []);
});

test('over-budget numbers warn and still exit 0', () => {
  const repo = tempDir();
  mkdirSync(join(repo, 'rules'));
  writeFileSync(join(repo, 'rules', 'rules.md'), 'x'.repeat(6001));
  mkdirSync(join(repo, 'skills', 'long'), { recursive: true });
  writeFileSync(join(repo, 'skills', 'long', 'SKILL.md'), `---\nname: long\ndescription: >\n  ${'word '.repeat(70)}\n---\n# Long\n`);
  mkdirSync(join(repo, 'skills', 'short'), { recursive: true });
  writeFileSync(join(repo, 'skills', 'short', 'SKILL.md'), '---\nname: short\ndescription: "Use when testing."\n---\n');
  const res = run('scripts/budget-check.mjs', { args: [repo], env: { HOME: tempDir() } });
  assert.equal(res.code, 0, res.stderr);
  assert.match(res.stdout, /^B2 .*6001 +⚠️/m);
  assert.match(res.stdout, /^B6 .*2 \/ 1 +⚠️/m);
  assert.match(res.stdout, /skills\/long\/SKILL\.md: description is 349 chars/);
  assert.match(res.stdout, /2 budget\(s\) over: warn only/);
});

// A fake claude for B1: logs each call (cwd, whether it was empty, args) and prints usage JSON that
// depends on --plugin-dir / --append-system-prompt. FAKE_MODE picks the reply.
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
if (mode === 'exit') process.exit(3);
if (mode === 'kill') process.kill(process.pid, 'SIGKILL');
if (mode === 'slow') Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5000);
if (mode === 'nousage') { process.stdout.write('{"result":"ok"}'); process.exit(0); }
// \`hook\`: run the plugin's SessionStart hook as Claude Code does, with this process's env and the
// config dir that --settings env gives (Claude Code applies it to the whole call).
if (mode === 'hook' && a.includes('--plugin-dir')) {
  const set = a.includes('--settings') ? JSON.parse(a[a.indexOf('--settings') + 1]).env ?? {} : {};
  const root = a[a.indexOf('--plugin-dir') + 1];
  const r = require('node:child_process').spawnSync(process.execPath, [root + '/scripts/session-start.mjs'], { env: { ...process.env, ...set, CLAUDE_PLUGIN_ROOT: root }, input: JSON.stringify({ hook_event_name: 'SessionStart', source: 'startup', session_id: 'b1', cwd: process.cwd() }) });
  if (r.status !== 0) process.exit(4);
}
// Claude Code writes the session under the config dir --settings env names; \`nosession\` acts like one that ignores it.
if (mode !== 'nosession') {
  const set = a.includes('--settings') ? JSON.parse(a[a.indexOf('--settings') + 1]).env ?? {} : {};
  if (set.CLAUDE_CONFIG_DIR) { fs.mkdirSync(set.CLAUDE_CONFIG_DIR + '/projects/p', { recursive: true }); fs.writeFileSync(set.CLAUDE_CONFIG_DIR + '/projects/p/s.jsonl', '{}\\n'); }
}
const extra = { over: 5000, bigbare: -100, noplugin: 0 }[mode] ?? 2000;
const total = mode === 'zero' ? 0 : 20000 + (a.includes('--plugin-dir') ? extra : 0) + (i < 0 ? 0 : mode === 'worstlow' ? -500 : 1500);
process.stdout.write(JSON.stringify({ is_error: mode === 'is_error', usage: { input_tokens: total && 10, cache_read_input_tokens: total && total - 110, cache_creation_input_tokens: total && 100 } }));
`, { mode: 0o755 });
  const calls = () => (existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : []);
  return { bin, calls };
}

test('--b1 fills the B1 row from three claude calls, each in a fresh empty folder that is removed', () => {
  const fake = fakeClaude();
  const res = run('scripts/budget-check.mjs', { args: ['--b1'], env: { HOME: tempDir(), ONSCOPE_CLAUDE_BIN: fake.bin } });
  assert.equal(res.code, 0, res.stderr);
  assert.match(res.stdout, /^B1 +startup context +≤ 4,500 tokens +\+2000 \(worst \+3500\) +✅/m);
  const calls = fake.calls();
  assert.equal(calls.length, 3);
  assert.equal(new Set(calls.map((c) => c.cwd)).size, 3);
  for (const c of calls) {
    assert.ok(c.empty, `cwd not empty: ${c.cwd}`);
    assert.ok(!existsSync(c.cwd), `cwd left behind: ${c.cwd}`);
    assert.ok(c.args.includes('--max-turns') && c.args.includes('haiku'));
    assert.ok(c.args.includes('--strict-mcp-config'), 'MCP servers stay off so runs repeat');
    assert.equal(c.args[c.args.indexOf('--setting-sources') + 1], 'project', 'user settings stay off');
    if (c.args.includes('--plugin-dir')) assert.equal(c.args[c.args.indexOf('--plugin-dir') + 1], ROOT);
  }
  assert.equal(calls.filter((c) => c.args.includes('--plugin-dir')).length, 2);
  // The worst case appends the real B3 resume injection (Thai text from the SessionStart hook).
  const worst = calls.find((c) => c.append !== null);
  assert.ok(worst.append.length > 500 && /ที่/.test(worst.append), 'worst case uses the B3 injection');
});

// Incident 2026-11-04: B1 run from a master session loaded the repo copy's hooks against the real config
// dir, and the SessionStart hook rewrote the real master settings to point at that copy's scripts.
test('--b1 never writes the onscope data folder of the config it runs under, even from a master', () => {
  const fake = fakeClaude();
  const home = tempDir();
  const cfg = join(home, 'cfg');
  const data = join(cfg, 'onscope');
  const desk = join(home, 'desk');
  const tmp = join(home, 'tmp');
  for (const d of [data, desk, tmp]) mkdirSync(d, { recursive: true });
  const file = join(data, 'master-settings.json');
  const sentinel = JSON.stringify({ env: { ONSCOPE_MASTER: data, ONSCOPE_CWD: desk }, permissions: { allow: ['Bash(node /old/worker.mjs:*)'] } });
  writeFileSync(file, sentinel);
  const env = { HOME: home, CLAUDE_CONFIG_DIR: cfg, TMPDIR: tmp, ONSCOPE_MASTER: data, ONSCOPE_CWD: desk, ONSCOPE_CLAUDE_BIN: fake.bin, FAKE_MODE: 'hook' };
  const res = run('scripts/budget-check.mjs', { args: ['--b1'], env });
  assert.equal(res.code, 0, res.stdout + res.stderr);
  assert.equal(fake.calls().length, 3);
  assert.equal(readFileSync(file, 'utf8'), sentinel, 'master settings rewritten');
  assert.deepEqual(readdirSync(data), ['master-settings.json']);
  assert.deepEqual(readdirSync(tmp), [], 'temp folders left behind');
});

test('--b1 warns when B1 is over 4,500 and still exits 0', () => {
  const fake = fakeClaude();
  const res = run('scripts/budget-check.mjs', { args: ['--b1'], env: { HOME: tempDir(), ONSCOPE_CLAUDE_BIN: fake.bin, FAKE_MODE: 'over' } });
  assert.equal(res.code, 0, res.stderr);
  assert.match(res.stdout, /^B1 .*\+5000 \(worst \+6500\) +⚠️/m);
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

for (const [mode, reason] of [
  ['is_error', /reply is an error/],
  ['zero', /reply counts no tokens/],
  ['exit', /claude exited 3/],
  ['nousage', /reply has no usage/],
  ['kill', /claude killed by SIGKILL/],
  ['bigbare', /onscope added nothing/],
  ['noplugin', /onscope added nothing/],
  ['slow', /claude timed out/],
  ['worstlow', /worst case below plain/],
  ['nosession', /the temp config dir got no session file/],
]) {
  test(`--b1 with a ${mode} reply says not measured and exits 1`, () => {
    const fake = fakeClaude();
    const res = run('scripts/budget-check.mjs', { args: ['--b1'], env: { HOME: tempDir(), ONSCOPE_CLAUDE_BIN: fake.bin, FAKE_MODE: mode, ...(mode === 'slow' && { ONSCOPE_B1_TIMEOUT_MS: '1000' }) } });
    assert.equal(res.code, 1, res.stdout);
    assert.match(res.stdout, new RegExp(`^B1 .*not measured: ${reason.source}`, 'm'));
  });
}

// A repo whose SessionStart hook injects only the rules (B3 empty), or has no hook (B3 not measured):
// the worst case falls back to the fixed Thai filler and says why.
for (const [hook, note] of [[true, /B3 injected nothing/], [false, /B3 was not measured/]]) {
  test(`--b1 worst case uses the filler when ${hook ? 'B3 is empty' : 'there is no B3'}`, () => {
    const repo = tempDir();
    mkdirSync(join(repo, 'rules'));
    writeFileSync(join(repo, 'rules', 'rules.md'), 'R\n');
    if (hook) {
      mkdirSync(join(repo, 'scripts'));
      writeFileSync(join(repo, 'scripts', 'session-start.mjs'), `process.stdout.write(JSON.stringify({ hookSpecificOutput: { additionalContext: 'R' } }));`);
    }
    const fake = fakeClaude();
    const res = run('scripts/budget-check.mjs', { args: ['--b1', repo], env: { HOME: tempDir(), ONSCOPE_CLAUDE_BIN: fake.bin } });
    assert.equal(res.code, 0, res.stderr);
    assert.match(res.stdout, note);
    assert.equal(fake.calls().find((c) => c.append !== null).append, 'ทดสอบ'.repeat(400));
  });
}
