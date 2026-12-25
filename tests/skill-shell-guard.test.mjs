// #772: a skill's injected shell command (!`cmd`) gets the PreToolUse Bash guards through the PreSkillShellCommand
// hook, run here the way Claude Code runs it: the hooks.json entry, with the event's input.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { ROOT, tempDir } from './helpers.mjs';
import { sandbox } from './secret-scan-helpers.mjs';

// Loaded inside the tests, so on a tree without the script the entry assertion fails first.
const guard = () => import('../scripts/skill-shell-guard.mjs');

// Built at run time, so this file never holds one.
const GH = 'ghp' + '_' + 'a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8';

const { hooks } = JSON.parse(readFileSync(join(ROOT, 'hooks', 'hooks.json'), 'utf8'));
const groups = hooks.PreSkillShellCommand ?? [];
const entry = groups.flatMap((g) => g.hooks).find((h) => h.args?.some((a) => a.endsWith('skill-shell-guard.mjs')));

function load(command, { cwd = '/', env = {}, permission_mode = 'default', tool_name = 'Bash', input } = {}) {
  assert.ok(entry, 'hooks.json has no PreSkillShellCommand entry for skill-shell-guard.mjs');
  const text = input ?? JSON.stringify({ session_id: 's1', cwd, permission_mode, hook_event_name: 'PreSkillShellCommand', tool_name, tool_input: { command }, tool_use_id: 'skill-1', command_name: 'cleanup', command_source: 'projectSettings', invoked_by: 'user' });
  const args = entry.args.map((a) => a.replace('${CLAUDE_PLUGIN_ROOT}', ROOT));
  // A temp HOME unless the test gives one: with none the guard log would land in the real home's data folder.
  const res = spawnSync(entry.command, args, { env: { PATH: process.env.PATH, HOME: tempDir(), ...env }, input: text, encoding: 'utf8', timeout: entry.timeout * 1000 });
  const out = res.status === 0 && res.stdout.trim() ? JSON.parse(res.stdout) : {};
  return { ...res, out, decision: out.hookSpecificOutput?.permissionDecision, reason: out.hookSpecificOutput?.permissionDecisionReason ?? '' };
}

test('hooks.json guards Bash skill commands on PreSkillShellCommand, failing closed', () => {
  assert.ok(entry, 'no PreSkillShellCommand entry');
  assert.equal(groups.find((g) => g.hooks.includes(entry)).matcher, 'Bash|PowerShell');
  assert.equal(entry.onFailure, 'block');
  assert.ok(!entry.async, 'an async hook cannot block');
});

test('an ordinary skill command runs: no output', () => {
  const res = load('git status --short && ls');
  assert.equal(res.status, 0, res.stderr);
  assert.equal(res.stdout, '');
});

test("the kill guard's and the here-document guard's deny refuse a skill command, named by the skill", () => {
  // -Z, a signal killall does not know, is refused on macOS and Linux alike: on Linux a kill-all of node reaches nothing,
  // since Node (26) names its processes node-MainThread there (#938).
  for (const [command, why] of [['pkill -f node', /kill only the PIDs/], ['KILL' + 'ALL -Z node', /kill only the PIDs/], ['cat > a.txt <<EOF\nx\nEOF\ny\nEOF', /here-document|EOF/]]) {
    const res = load(command);
    assert.equal(res.status, 0, res.stderr);
    assert.equal(res.decision, 'deny', command);
    assert.equal(res.out.hookSpecificOutput.hookEventName, 'PreSkillShellCommand');
    assert.match(res.reason, why);
    assert.match(res.reason, /\/cleanup/);
  }
});

test('a plain kill of a pid never killed is refused in a skill command too, on its own line or after a backslash-newline (#1033)', () => {
  for (const command of ['kill 1', 'echo a\nkill 1', 'echo a; kill\\\n 1', "sh -c 'kill -9 1'"]) {
    const res = load(command);
    assert.equal(res.status, 0, res.stderr);
    assert.equal(res.decision, 'deny', command);
    assert.match(res.reason, /pid 1/, command);
  }
  // A look-alike runs: the word in a name, or a kill of a pid of the user's own.
  for (const command of ['ls skills/killer', `kill -0 ${process.pid}`]) assert.equal(load(command).decision, undefined, command);
});

test("a skill's git commit or push is refused outright in every mode, even after a separate git add (hook answers come first)", () => {
  const { repo, env } = sandbox();
  writeFileSync(join(repo, 'loose.js'), `export const key = "${GH}";\n`);
  // Claude Code collects every hook answer before the skill's first command runs: the add has staged nothing yet.
  const add = load('git add loose.js', { cwd: repo, env });
  assert.equal(add.status, 0, add.stderr);
  assert.equal(add.decision, undefined, 'a git add runs');
  for (const command of ['git commit -m wip', 'git push origin main', "sh -c 'git commit -m x'", 'eval "git push"']) {
    for (const permission_mode of ['default', 'bypassPermissions']) {
      const res = load(command, { cwd: repo, env, permission_mode });
      assert.equal(res.decision, 'deny', `${command} (${permission_mode})`);
      assert.match(res.reason, /git commit or push is not run.*\n.*own Bash call/s);
    }
  }
});

test('a guard that crashes is turned into a refusal by the wrapper (exit 2 with a reason)', () => {
  const crash = `data:text/javascript,${encodeURIComponent('throw new Error("guard crashed while loading")')}`;
  const res = load('ls', { env: { NODE_OPTIONS: `--import=${crash}` } });
  assert.equal(res.status, 2);
  assert.match(res.stderr, /guard crashed while loading/);
  assert.match(res.stderr, /skill shell guard failed \(exit 1\)/);
});

test("a guard's answer: deny, ask, defer, block, updatedInput, exit 2 and a crash refuse; a systemMessage passes on; nothing passes", async () => {
  const { readGuard } = await guard();
  const json = (o) => ({ status: 0, stdout: `${JSON.stringify(o)}\n`, stderr: '' });
  const pre = (d) => json({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: d, permissionDecisionReason: `why ${d}` } });
  assert.deepEqual(readGuard('kill-guard.mjs', pre('deny')), { refuse: 'why deny' });
  assert.match(readGuard('secret-scan.mjs', pre('ask')).refuse, /^why ask .*cannot ask/);
  assert.equal(readGuard('secret-scan.mjs', pre('defer')).refuse, 'why defer');
  assert.equal(readGuard('secret-scan.mjs', pre('allow')).refuse, undefined);
  assert.equal(readGuard('kill-guard.mjs', json({ decision: 'block', reason: 'why block' })).refuse, 'why block');
  assert.ok(readGuard('kill-guard.mjs', json({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'allow', updatedInput: { command: 'ls' } } })).refuse);
  assert.deepEqual(readGuard('heredoc-guard.mjs', { status: 2, stdout: '', stderr: 'blocked: x\n' }), { refuse: 'blocked: x' });
  assert.match(readGuard('heredoc-guard.mjs', { status: 1, stdout: '', stderr: 'TypeError: boom\n  at x' }).refuse, /could not run \(TypeError: boom\)/);
  assert.match(readGuard('kill-guard.mjs', { status: null, stdout: '', stderr: 'timed out' }).refuse, /could not run/);
  assert.match(readGuard('kill-guard.mjs', { status: 0, stdout: 'not json', stderr: '' }).refuse, /could not read/);
  assert.deepEqual(readGuard('secret-scan.mjs', json({ systemMessage: 'note (bypassPermissions: not asked)' })), { note: 'note (bypassPermissions: not asked)' });
  assert.deepEqual(readGuard('secret-scan.mjs', { status: 0, stdout: '', stderr: '' }), {});
});

test('input it cannot read, or with no command in it, is refused with exit 2', () => {
  for (const input of ['{"tool_input": ', JSON.stringify({ tool_name: 'Bash', tool_input: { cmd: 'git commit -am x' } })]) {
    const bad = load('', { input });
    assert.equal(bad.status, 2, input);
    assert.match(bad.stderr, /blocked/);
  }
});

test('a git command split over a backslash-newline still reaches the secret scan (the shell joins the word)', () => {
  const { stage, repo, env } = sandbox();
  stage('config.js', `export const key = "${GH}";\n`);
  assert.equal(load('gi\\\nt commit -m config', { cwd: repo, env }).decision, 'deny');
});

test("a skill's safety.mjs preview is not recorded for the owner's confirm flow (only Claude's own Bash call is)", () => {
  const { repo, env } = sandbox();
  const res = load(`node ${join(ROOT, 'scripts', 'safety.mjs')} preview push ask global`, { cwd: repo, env });
  assert.equal(res.status, 0, res.stderr);
  assert.ok(!existsSync(join(env.CLAUDE_CONFIG_DIR, 'onscope', 'safety.pending.json')), 'the preview armed the session');
});

test('a missing guard script refuses with a reason', () => {
  const args = entry.args.map((a) => a.replace('${CLAUDE_PLUGIN_ROOT}', join(tempDir(), 'gone')));
  const res = spawnSync(entry.command, args, { env: { PATH: process.env.PATH, HOME: tempDir() }, input: JSON.stringify({ tool_name: 'Bash', tool_input: { command: 'ls' } }), encoding: 'utf8' });
  assert.equal(res.status, 2);
  assert.match(res.stderr, /is missing .*Reinstall the plugin/);
});

test('with no node on PATH a skill command runs, but a line a guard reads (commit, push, a kill by name, <<) is refused', () => {
  // A PATH holding only the tools the wrapper uses, so no node is on it wherever node is installed.
  const PATH = tempDir();
  for (const tool of ['sh', 'cat', 'sed', 'tr']) symlinkSync(spawnSync('sh', ['-c', `command -v ${tool}`], { encoding: 'utf8' }).stdout.trim(), join(PATH, tool));
  assert.notEqual(spawnSync('/bin/sh', ['-c', 'command -v node'], { env: { PATH } }).status, 0, 'node must not be on this PATH');
  assert.equal(load('ls', { env: { PATH } }).status, 0);
  const push = load('git push origin main', { env: { PATH } });
  assert.equal(push.status, 2);
  assert.match(push.stderr, /node is missing/);
  for (const command of ['pk' + 'ill -f x', 'KILL' + 'ALL x', "p'k'ill x", 'pk\\\nill x', 'git pu\\\nsh', 'cat <<E\nx\nE']) assert.equal(load(command, { env: { PATH } }).status, 2, command);
  assert.equal(load('kill 4242', { env: { PATH } }).status, 0);
});

test('a guard that hangs is killed at its time limit and refuses', async () => {
  const { readGuard, runGuard } = await guard();
  const root = tempDir();
  mkdirSync(join(root, 'scripts'));
  writeFileSync(join(root, 'scripts', 'slow.mjs'), 'setTimeout(() => {}, 60000);\n');
  const started = Date.now();
  const res = await runGuard('slow.mjs', '{}', root, 300);
  assert.ok(Date.now() - started < 10000, 'killed at the limit, not left to run');
  assert.equal(res.status, null);
  assert.match(readGuard('slow.mjs', res).refuse, /could not run \(timed out after 0\.3 s\)/);
});

// #856 1: a guard gets at least the time its own PreToolUse entry gives it, and answers well inside this hook's own limit,
// so its refusal carries its own reason, not Claude Code's timeout.
test('the time limit of each guard is at least its PreToolUse limit and well under this hook\'s', async () => {
  const { GUARD_TIMEOUT_MS } = await guard();
  const own = hooks.PreToolUse.flatMap((g) => g.hooks).filter((h) => h.args?.some((a) => /(kill|heredoc)-guard\.mjs$/.test(a)));
  assert.equal(own.length, 2);
  for (const h of own) assert.ok(GUARD_TIMEOUT_MS >= h.timeout * 1000, `${h.args.at(-1)}: ${GUARD_TIMEOUT_MS} ms < its ${h.timeout} s`);
  assert.ok(GUARD_TIMEOUT_MS + 10_000 <= entry.timeout * 1000, `${GUARD_TIMEOUT_MS} ms leaves under 10 s of the hook's ${entry.timeout} s`);
});
