import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { alive } from '../scripts/lib/sessions.mjs';
import { endChild, ROOT, run, tempDir } from './helpers.mjs';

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
  writeFileSync(join(repo, 'rules', 'rules.md'), 'x'.repeat(5501));
  mkdirSync(join(repo, 'skills', 'long'), { recursive: true });
  writeFileSync(join(repo, 'skills', 'long', 'SKILL.md'), `---\nname: long\ndescription: >\n  ${'word '.repeat(70)}\n---\n# Long\n`);
  mkdirSync(join(repo, 'skills', 'short'), { recursive: true });
  writeFileSync(join(repo, 'skills', 'short', 'SKILL.md'), '---\nname: short\ndescription: "Use when testing."\n---\n');
  const res = run('scripts/budget-check.mjs', { args: [repo], env: { HOME: tempDir() } });
  assert.equal(res.code, 0, res.stderr);
  assert.match(res.stdout, /^B2 .*5501 +⚠️/m);
  assert.match(res.stdout, /^B6 .*2 \/ 1 +⚠️/m);
  assert.match(res.stdout, /skills\/long\/SKILL\.md: description is 349 chars/);
  assert.match(res.stdout, /^B8 .*rules\/rules\.md 5501 +⚠️/m);
  assert.match(res.stdout, /3 budget\(s\) over: warn only/);
});

// Rule audit 2026-12-19: the rule lines share one review date; a line may name its own. No date at all warns as missing, a
// past date as overdue. 2026-12-28: the shared date moved from the rules files, sent to every session, to docs/developing.md.
test('B9 reads the shared date, a line own date, and warns on a missing or a past date', () => {
  const repo = tempDir();
  mkdirSync(join(repo, 'rules'));
  mkdirSync(join(repo, 'docs'));
  const line = readFileSync(join(ROOT, 'docs', 'developing.md'), 'utf8').split('\n').find((l) => l.startsWith('- Every rule in `rules/`:'));
  assert.match(line, /review \d{4}-\d{2}-\d{2}/, 'the real line carries the date');
  const shared = (date) => writeFileSync(join(repo, 'docs', 'developing.md'), `# Dev\n\n- Another line, review 2020-01-01.\n${date ? line.replace(/review \d{4}-\d{2}-\d{2}/, `review ${date}`) : ''}\n`);
  const rules = (text, f = 'rules.md') => writeFileSync(join(repo, 'rules', f), text);
  const b9 = () => run('scripts/budget-check.mjs', { args: [repo], env: { HOME: tempDir() } }).stdout;
  shared('2999-01-01');
  rules('# Rules\n\n1. **One.** Text.\n2. **Header.**\n   - Bullet. (#12, review 2999-01-01)\n');
  assert.match(b9(), /^B9 .*0 \/ 0 +✅/m);
  rules('1. **One.** Text.\n4. **Old.** Text. (#3, review 2020-01-01)\n');
  assert.match(b9(), /^B9 .*0 \/ 1 +⚠️/m);
  shared('');
  rules('1. **Undated.** Text.\n');
  assert.match(b9(), /^B9 .*1 \/ 0 +⚠️/m);
  shared('2020-01-01');
  rules('1. **One.** Text.\n');
  assert.match(b9(), /^B9 .*0 \/ 1 +⚠️/m);
  for (const f of ['master.md', 'session.md']) rules('1. **One.** Text.\n', f);
  assert.match(b9(), /^B9 .*0 \/ 3 +⚠️/m, 'all three rules files are checked');
  for (const f of ['master.md', 'session.md']) rules('', f);
  // an overdue shared date does not make a bullet-introducing header line overdue too
  rules('2. **Header.**\n   - Bullet. (#12, review 2999-01-01)\n');
  assert.match(b9(), /^B9 .*0 \/ 0 +✅/m);
  for (const f of ['rules.md', 'master.md', 'session.md']) assert.doesNotMatch(readFileSync(join(ROOT, 'rules', f), 'utf8'), /no incident on record/, `${f}: every session is sent it`);
});

// Review of PR #1204: a trim dropped the login, password and CAPTCHA line from rule 6b, a safety line every session needs.
test('rules.md keeps the login, password and CAPTCHA line and 6a keeps its risky-lines-under-a-test sentence', () => {
  const rules = readFileSync(join(ROOT, 'rules', 'rules.md'), 'utf8');
  assert.match(rules, /^6b\. [^\n]*\n[^\n]*Claude in Chrome first[^\n]*never type a password or create an account[^\n]*never solve a CAPTCHA/m);
  assert.match(rules, /^6a\. .*Risky changed lines .* run under at least one test; trivial changes need none\./m);
});

test('B8 warns on a file over its cap and stays quiet under it', () => {
  const repo = tempDir();
  mkdirSync(join(repo, 'rules'));
  writeFileSync(join(repo, 'rules', 'master.md'), 'x'.repeat(6001));
  let res = run('scripts/budget-check.mjs', { args: [repo], env: { HOME: tempDir() } });
  assert.match(res.stdout, /^B8 .*rules\/master\.md 6001 +⚠️/m);
  writeFileSync(join(repo, 'rules', 'master.md'), 'x'.repeat(6000));
  res = run('scripts/budget-check.mjs', { args: [repo], env: { HOME: tempDir() } });
  assert.match(res.stdout, /^B8 .*all within +✅/m);
  // The master skill has a cap of its own, and the real texts a master loads are under theirs.
  mkdirSync(join(repo, 'skills', 'master'), { recursive: true });
  writeFileSync(join(repo, 'skills', 'master', 'SKILL.md'), 'x'.repeat(15001));
  res = run('scripts/budget-check.mjs', { args: [repo], env: { HOME: tempDir() } });
  assert.match(res.stdout, /^B8 .*skills\/master\/SKILL\.md 15001 +⚠️/m);
  assert.match(run('scripts/budget-check.mjs', { args: [ROOT], env: { HOME: tempDir() } }).stdout, /^B8 (?!.*(?:rules\/|skills\/))/m);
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

// A fake claude for C1: `--bg` starts a detached idle child as the session (its pid file in the config dir --settings
// env names, and the pane's poll.start when ONSCOPE_MASTER is set) and prints its id, `<a|b><pid>`; `stop <id>` ends
// it. Every call is logged.
function fakeBgClaude() {
  const dir = tempDir();
  const bin = join(dir, 'claude');
  const log = join(dir, 'calls.jsonl');
  writeFileSync(bin, `#!${process.execPath}
const fs = require('node:fs');
const a = process.argv.slice(2);
fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify({ cwd: process.cwd(), args: a, copied: a.includes('--plugin-dir') && fs.existsSync(a[a.indexOf('--plugin-dir') + 1] + '/scripts/budget-check.mjs') }) + '\\n');
if (a[0] === 'stop') { try { process.kill(Number(a[1].slice(1))); } catch {} process.exit(0); }
if (a[0] === 'rm') process.exit(0);
if (process.env.FAKE_MODE === 'untrusted') { process.stderr.write('Workspace not trusted.\\n'); process.exit(1); }
const set = JSON.parse(a[a.indexOf('--settings') + 1]).env;
// #951: the pane's poll.start is written by the child itself once its code runs, past node's start-up, as a real
// pane writes it once it polls: written here, before the child had booted, it let a loaded machine's start-up CPU
// (20-40% of a core) fall into the measured window.
const pane = set.ONSCOPE_MASTER && process.env.FAKE_MODE !== 'nopane' ? \`require('fs').mkdirSync(\${JSON.stringify(set.ONSCOPE_MASTER)}, { recursive: true }); require('fs').writeFileSync(\${JSON.stringify(set.ONSCOPE_MASTER + '/pane-events.jsonl')}, '{"kind":"poll.start"}\\\\n');\` : '';
// The bare session has no pane to wait on: its child writes its own session file once running, for the same reason.
// The pane session's file is written here at once, so a "nopane" run reads a pid and no poll.start.
const sessions = set.CLAUDE_CONFIG_DIR + '/sessions';
fs.mkdirSync(sessions, { recursive: true });
const own = set.ONSCOPE_MASTER ? '' : \`require('fs').writeFileSync(\${JSON.stringify(sessions)} + '/' + process.pid + '.json', JSON.stringify({ pid: process.pid, jobId: 'b' + process.pid }));\`;
// #1266: a stopped run never calls "stop", so the child ends by itself: 120 s, past fastCpu's 60 s start wait and window.
const life = Number(process.env.FAKE_LIFE_MS) || 120e3;
const c = require('node:child_process').spawn(process.execPath, ['-e', process.env.FAKE_MODE === 'busy' ? pane + own + \`for (const end = Date.now() + \${life}; Date.now() < end;);\` : \`setTimeout(() => {}, \${life});\` + pane + own], { detached: true, stdio: 'ignore' });
c.unref();
const id = (set.ONSCOPE_MASTER ? 'a' : 'b') + c.pid;
if (set.ONSCOPE_MASTER) fs.writeFileSync(sessions + '/' + c.pid + '.json', JSON.stringify({ pid: c.pid, jobId: id }));
process.stdout.write((process.env.FAKE_MODE === 'newwords' ? 'Started job ' : 'backgrounded · ') + id + ' · x (idle — send a prompt to start)\\n');
`, { mode: 0o755 });
  const calls = () => (existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : []);
  return { bin, calls };
}
// The C1 line's "N s" is the measured window's wall time, rounded: a loaded runner's sleep can overrun the 300 ms
// window past 0.5 s and print 1 s or more, so the tests check it stays far below the 30 s default window, not 0 s.
function assertC1(stdout, mark) {
  const c1 = new RegExp(`^C1 +idle CPU: bg session \\+ master pane +≤ 3% of a core +\\d+\\.\\d% \\(no pane \\d+\\.\\d%, (\\d+) s\\) +${mark}`, 'm').exec(stdout);
  assert.ok(c1, stdout);
  assert.ok(Number(c1[1]) < 30, `C1 measured ${c1[1]} s: the test's ONSCOPE_CPU_WINDOW_MS was not used`);
}
// #951: ps reads CPU time in 10 ms steps, so one step in a 300 ms window read 3.3%, past the 3% budget: over 1000 ms
// one step is 1%. ONSCOPE_CPU_START_MS bounds the wait for the fake's poll.start and bare session file, which the
// children write once node has started: 60 s, far past a loaded start-up (the not-measured cases below keep 500 ms, as nothing comes there).
const fastCpu = { ONSCOPE_CPU_SETTLE_MS: '1', ONSCOPE_CPU_WINDOW_MS: '1000', ONSCOPE_CPU_START_MS: '60000' };

test('C1 is listed but not measured without --cpu, and starts nothing', () => {
  const fake = fakeBgClaude();
  const res = run('scripts/budget-check.mjs', { env: { HOME: tempDir(), ONSCOPE_CLAUDE_BIN: fake.bin } });
  assert.equal(res.code, 0, res.stderr);
  assert.match(res.stdout, /^C1 +idle CPU: bg session \+ master pane +≤ 3% of a core +not measured: run with --cpu/m);
  assert.deepEqual(fake.calls(), []);
});

test('--cpu warns when the pane session is over 3% of a core, and still exits 0', () => {
  const fake = fakeBgClaude();
  const res = run('scripts/budget-check.mjs', { args: ['--cpu'], env: { HOME: tempDir(), ONSCOPE_CLAUDE_BIN: fake.bin, FAKE_MODE: 'busy', ...fastCpu } });
  assert.equal(res.code, 0, res.stderr);
  assertC1(res.stdout, '⚠️');
});

test('--cpu measures an idle bg session with the master pane and one without, then stops and removes both', () => {
  const fake = fakeBgClaude();
  const res = run('scripts/budget-check.mjs', { args: ['--cpu'], env: { HOME: tempDir(), ONSCOPE_CLAUDE_BIN: fake.bin, ...fastCpu } });
  assert.equal(res.code, 0, res.stderr);
  assertC1(res.stdout, '✅');
  const calls = fake.calls();
  const bg = calls.filter((c) => c.args[0] === '--bg');
  assert.equal(bg.length, 2);
  const envs = bg.map((c) => JSON.parse(c.args[c.args.indexOf('--settings') + 1]).env);
  assert.ok(envs[0].ONSCOPE_MASTER === join(envs[0].CLAUDE_CONFIG_DIR, 'onscope'), 'the pane session is the master of its own temp data dir');
  assert.equal(envs[1].ONSCOPE_MASTER, undefined);
  for (const c of bg) {
    assert.equal(c.cwd, ROOT);
    // A temp copy of the plugin, removed with the config dirs: Claude Code writes types into a --plugin-dir folder.
    const plugin = c.args[c.args.indexOf('--plugin-dir') + 1];
    assert.equal(plugin, join(dirname(dirname(envs[0].CLAUDE_CONFIG_DIR)), 'plugin'));
    assert.ok(c.copied, 'the copy holds the plugin');
    assert.ok(!existsSync(plugin), 'temp plugin copy removed');
    assert.ok(!c.args.some((x) => x === '-p' || x === '--print'), 'no prompt: an idle session spends no tokens');
  }
  for (const e of envs) assert.ok(!existsSync(e.CLAUDE_CONFIG_DIR), 'temp config dir removed');
  const stops = calls.filter((c) => c.args[0] === 'stop').map((c) => c.args[1]);
  assert.deepEqual(stops.map((id) => id[0]).sort(), ['a', 'b']);
  assert.equal(calls.filter((c) => c.args[0] === 'rm').length, 2);
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 200);
  for (const id of stops) assert.ok(!alive(Number(id.slice(1))), `session ${id} still running`);
});

for (const [mode, why, stopped] of [['untrusted', 'not measured: claude --bg gave no session id \\(exit 1: Workspace not trusted\\.\\)', 0], ['nopane', 'not measured: the master pane did not start', 2], ['newwords', 'not measured: claude --bg gave no session id', 1]]) {
  test(`--cpu reports "${mode}" as not measured, exits 0 and stops what it started`, () => {
    const fake = fakeBgClaude();
    const res = run('scripts/budget-check.mjs', { args: ['--cpu'], env: { HOME: tempDir(), ONSCOPE_CLAUDE_BIN: fake.bin, FAKE_MODE: mode, ...fastCpu, ONSCOPE_CPU_START_MS: '500' } });
    assert.equal(res.code, 0, res.stderr);
    assert.match(res.stdout, new RegExp(`^C1 .*${why}`, 'm'));
    const stops = fake.calls().filter((c) => c.args[0] === 'stop').map((c) => c.args[1]);
    assert.equal(stops.length, stopped);
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 200);
    for (const id of stops) assert.ok(!alive(Number(id.slice(1))), `session ${id} still running`);
  });
}

// #1266: a killed run never reaches the check's own stop, and its detached fakes once span for 28 hours.
for (const mode of ['busy', 'idle']) {
  test(`--cpu killed inside the measuring window leaves no ${mode} fake session after its deadline`, async () => {
    const fake = fakeBgClaude();
    const tmp = tempDir();
    const check = spawn(process.execPath, [join(ROOT, 'scripts/budget-check.mjs'), '--cpu'], { stdio: 'ignore', env: { PATH: process.env.PATH, HOME: tempDir(), TMPDIR: tmp, ONSCOPE_CLAUDE_BIN: fake.bin, FAKE_MODE: mode, FAKE_LIFE_MS: '3000', ...fastCpu, ONSCOPE_CPU_WINDOW_MS: '60000' } });
    // The fakes' pids, from the session files they are named after.
    const pids = () => readdirSync(tmp).filter((d) => d.startsWith('onscope-cpu-')).flatMap((d) => ['pane', 'bare'].map((k) => join(tmp, d, k, 'config', 'sessions'))).filter((s) => existsSync(s)).flatMap((s) => readdirSync(s).map((f) => parseInt(f, 10)));
    const until = async (ok, ms) => {
      for (const end = Date.now() + ms; !ok() && Date.now() < end;) await sleep(50);
      return ok();
    };
    try {
      assert.ok(await until(() => pids().length === 2, 60e3), 'both fake sessions started');
      await sleep(500); // past the check's 250 ms poll: it is in its 60 s window now
      await endChild(check);
      assert.equal(check.signalCode, 'SIGKILL', 'the check was killed, it did not end by itself');
      assert.ok(await until(() => !pids().some(alive), 30e3), `fake sessions still running: ${pids().filter(alive)}`);
    } finally {
      await endChild(check);
      for (const pid of pids().filter(alive)) {
        try {
          process.kill(pid, 'SIGKILL');
        } catch {} // it ended between the look and the kill
      }
    }
  });
}
