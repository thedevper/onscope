// A node that cannot start (its library replaced under it: "Abort trap: 6", exit 134) is run once more by the three
// guards' wrappers, then the call is refused in one plain line. The scan's second reading goes on from the first one's
// answers and ends inside the hook's timeout. Every guard runs through its real hooks.json entry.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { ROOT, tempDir } from './helpers.mjs';
import { ENTRY, sandbox } from './secret-scan-helpers.mjs';

const { hooks } = JSON.parse(readFileSync(join(ROOT, 'hooks', 'hooks.json'), 'utf8'));
const entryOf = (file) => hooks.PreToolUse.flatMap((g) => g.hooks).find((h) => h.args.some((a) => a.endsWith(`/${file}`)));
const posix = { skip: process.platform === 'win32' && 'the stubs are sh and perl scripts', concurrency: 8 };
const which = (p) => spawnSync('sh', ['-c', `command -v ${p}`], { encoding: 'utf8' }).stdout.trim();

const runHook = (entry, { env, input }) => new Promise((done) => {
  const at = performance.now();
  const c = spawn(entry.command, entry.args.map((a) => a.replace('${CLAUDE_PLUGIN_ROOT}', ROOT)), { env, timeout: entry.timeout * 1000 });
  let stdout = '';
  let stderr = '';
  c.stdout.on('data', (d) => (stdout += d));
  c.stderr.on('data', (d) => (stderr += d));
  c.on('close', (status, signal) => done({ status, signal, stdout, stderr, ms: performance.now() - at }));
  c.stdin.on('error', () => {});
  c.stdin.end(input);
});

// A node that fails `times` runs with `fail`, then is the real one; it counts its runs. NODE is the real one.
const NODE = `'${process.execPath}' "$@"`;
function fakeNode(fail, times) {
  const bin = tempDir();
  writeFileSync(join(bin, 'node'), `#!/bin/sh\necho run >> '${bin}/runs'\nif [ $(wc -l < '${bin}/runs') -le ${times} ]; then echo 'dyld[1]: Library not loaded: libnode.dylib' >&2; ${fail}; fi\nexec '${process.execPath}' "$@"\n`);
  chmodSync(join(bin, 'node'), 0o755);
  return { PATH: `${bin}:${process.env.PATH}`, runs: () => readFileSync(join(bin, 'runs'), 'utf8').trim().split('\n').length };
}

// Each guard with a call it refuses by itself, so a second run that lost the input would show.
const HEREDOC = "cat > f <<'EOF'\npython3 - <<'EOF'\nprint(1)\nEOF\necho after\nEOF";
const GUARDS = { 'kill-guard.mjs': 'killall -Z node', 'heredoc-guard.mjs': HEREDOC, 'secret-scan.mjs': 'git push' };
const inputOf = (command, cwd = '/') => JSON.stringify({ session_id: 's1', hook_event_name: 'PreToolUse', cwd, tool_name: 'Bash', permission_mode: 'bypassPermissions', tool_input: { command } });

test('a node that cannot start is run once more with the same input, then decides as ever', posix, async (t) => {
  await Promise.all(Object.entries(GUARDS).flatMap(([file, command]) => ['kill -ABRT $$', 'exit 127'].map((fail) => t.test(`guard ${file}: ${fail}`, async () => {
    const env = { HOME: tempDir(), CLAUDE_CONFIG_DIR: tempDir() };
    const whole = await runHook(entryOf(file), { env: { ...env, PATH: process.env.PATH }, input: inputOf(command) });
    // The wrapper hands on the guard's own answer, byte for byte.
    const bare = spawnSync(process.execPath, [join(ROOT, 'scripts', file)], { env: { ...env, PATH: process.env.PATH }, input: inputOf(command), encoding: 'utf8' });
    assert.deepEqual([whole.status, whole.stdout, whole.stderr], [bare.status, bare.stdout, bare.stderr]);
    const n = fakeNode(fail, 1);
    const r = await runHook(entryOf(file), { env: { ...env, PATH: n.PATH }, input: inputOf(command) });
    assert.equal(n.runs(), 2);
    assert.deepEqual([r.status, r.stdout, r.stderr], [whole.status, whole.stdout, whole.stderr]);
    if (file !== 'secret-scan.mjs') assert.ok(r.status === 2 || /"deny"/.test(r.stdout), 'the sample is one the guard refuses');
  }))));
});

test('a node that cannot start twice refuses in one plain line, with no page of loader text', posix, async (t) => {
  await Promise.all(Object.entries(GUARDS).map(([file, command]) => t.test(file, async () => {
    const n = fakeNode('kill -ABRT $$', 9);
    const r = await runHook(entryOf(file), { env: { HOME: tempDir(), PATH: n.PATH }, input: inputOf(command) });
    assert.deepEqual([n.runs(), r.status, r.stdout], [2, 2, '']);
    assert.match(r.stderr, /^onscope: node could not start or was stopped \(exit 134\), [^\n]*refused[^\n]*\n$/);
  })));
});

// Two answers on stdout are no JSON to Claude Code, which would then drop the refusal.
test('a node that answers and is then killed is refused: never two answers, never a half one', posix, async (t) => {
  const key = `AKIA${'Z'.repeat(16)}`;
  await Promise.all(Object.entries({ ...GUARDS, 'secret-scan.mjs': `git commit -m ${key}` }).flatMap(([file, command]) => ['KILL', 'ABRT'].map((sig) => t.test(`guard ${file}: ${sig}`, async () => {
    const s = sandbox();
    const input = inputOf(command, s.repo);
    const whole = await runHook(entryOf(file), { env: { ...s.env, PATH: process.env.PATH }, input });
    assert.equal(JSON.parse(whole.stdout).hookSpecificOutput.permissionDecision, 'deny', 'the sample is one the guard refuses');
    const n = fakeNode(`${NODE}; kill -${sig} $$`, 1);
    const r = await runHook(entryOf(file), { env: { ...s.env, PATH: n.PATH }, input });
    assert.deepEqual([n.runs(), r.status, r.stdout], [1, 2, '']);
    assert.match(r.stderr, /^onscope: node could not start or was stopped[^\n]*refused[^\n]*\n$/);
  }))));
});

test("a guard's own failure is not run again: exit 1 and exit 2 keep their code and message", posix, async (t) => {
  await Promise.all(Object.entries(GUARDS).flatMap(([file, command]) => [1, 2].map((code) => t.test(`${file}: exit ${code}`, async () => {
    const n = fakeNode(`exit ${code}`, 9);
    const r = await runHook(entryOf(file), { env: { HOME: tempDir(), PATH: n.PATH }, input: inputOf(command) });
    assert.deepEqual([n.runs(), r.status], [1, code]);
    assert.match(r.stderr, /^dyld/);
  }))));
});

// A git whose every call takes `secs` (one process: perl waits, then becomes git).
function slowGit(secs) {
  const bin = tempDir();
  writeFileSync(join(bin, 'git'), `#!${which('perl')}\nopen(L, ">>", "${bin}/calls"); print L "x\\n"; close L;\nselect(undef, undef, undef, ${secs});\nexec "${which('git')}", @ARGV;\n`);
  chmodSync(join(bin, 'git'), 0o755);
  return { PATH: `${bin}:${process.env.PATH}`, calls: () => readFileSync(join(bin, 'calls'), 'utf8').trim().split('\n').length };
}

test('a scan that ran out of time goes on from what git already answered, and ends inside the hook timeout', { ...posix, skip: posix.skip || (!which('perl') && 'no perl') }, async (t) => {
  assert.ok(ENTRY.timeout < 60, 'the owner waits less than a minute');
  await Promise.all([
    // About 11 calls: 20 s are not enough for the first reading, and are for the rest of them.
    t.test('git at 2.2 s a call: the second reading finishes, and the push runs', async () => {
      const s = sandbox();
      const g = slowGit(2.2);
      const r = await runHook(ENTRY, { env: { ...s.env, PATH: g.PATH }, input: inputOf('git push origin HEAD', s.repo) });
      assert.deepEqual([r.status, r.signal, r.stdout], [0, null, ''], r.stderr);
      assert.ok(g.calls() < 16, `${g.calls()} git calls: the second reading asked again`);
    }),
    t.test('git at 8 s a call: denied, by the scan and not by the timeout', async () => {
      const s = sandbox();
      const r = await runHook(ENTRY, { env: { ...s.env, PATH: slowGit(8).PATH }, input: inputOf('git push origin HEAD', s.repo) });
      assert.deepEqual([r.status, r.signal], [0, null], `${Math.round(r.ms)} ms`);
      assert.equal(JSON.parse(r.stdout).hookSpecificOutput.permissionDecision, 'deny');
    }),
  ]);
});

test('a folder read as no repository is read again: its own switch counts in the second scan', posix, async () => {
  const s = sandbox({ safety: (repo) => ({ [`repo:${repo}/.git`]: { 'secret-scan': 'off' } }) });
  s.stage('c.txt', `AKIA${'Z'.repeat(16)}\n`);
  // The scan's first diff is held until its time is out; until then git finds no repository for the switches.
  const bin = tempDir();
  writeFileSync(join(bin, 'git'), `#!/bin/sh\ncase "$*" in\n*core.attributesFile=/dev/null*' diff '*) [ -e '${bin}/held' ] || { : > '${bin}/held'; exec sleep 60; } ;;\n*core.attributesFile=/dev/null*) ;;\n*rev-parse*) [ -e '${bin}/held' ] || exit 128 ;;\nesac\nexec '${which('git')}' "$@"\n`);
  chmodSync(join(bin, 'git'), 0o755);
  const r = await runHook(ENTRY, { env: { ...s.env, ONSCOPE_SCAN_BUDGET_MS: '8000', PATH: `${bin}:${process.env.PATH}` }, input: inputOf('git commit -m x', s.repo) });
  assert.ok(existsSync(join(bin, 'held')), 'the first scan was held');
  assert.deepEqual([r.status, r.stdout], [0, ''], r.stderr);
});
