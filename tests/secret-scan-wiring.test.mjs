// The secret-scan hook entry from hooks/hooks.json, run the way Claude Code runs it: its command
// and args with the plugin root filled in, the hook input on stdin.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { ROOT, tempDir } from './helpers.mjs';
import { git, sandbox } from './secret-scan-helpers.mjs';

const AWS = 'AKIA' + 'Q7EXAMPLEX4MPLE9'.toUpperCase();
const { hooks } = JSON.parse(readFileSync(join(ROOT, 'hooks', 'hooks.json'), 'utf8'));
const entry = hooks.PreToolUse.flatMap((g) => g.hooks).find((h) => h.args.some((a) => a.endsWith('secret-scan.mjs')));

function runEntry({ PATH, input, env = {} }) {
  const args = entry.args.map((a) => a.replace('${CLAUDE_PLUGIN_ROOT}', ROOT));
  return spawnSync(entry.command, args, { env: { PATH, HOME: tempDir(), ...env }, input: JSON.stringify(input), encoding: 'utf8' });
}

// A PATH with sh (and cat) but no node.
function noNode() {
  const bin = tempDir('onscope-shonly-');
  for (const tool of ['sh', 'cat']) symlinkSync(spawnSync('/bin/sh', ['-c', `command -v ${tool}`], { encoding: 'utf8' }).stdout.trim(), join(bin, tool));
  return bin;
}

test('no node: a commit or push asks, naming why; any other command goes ahead silently', () => {
  const PATH = noNode();
  for (const command of ['git commit -m x', 'cd a && git push origin main']) {
    const res = runEntry({ PATH, input: { tool_input: { command } } });
    assert.equal(res.error, undefined);
    assert.equal(res.status, 0, res.stderr);
    const out = JSON.parse(res.stdout).hookSpecificOutput;
    assert.equal(out.permissionDecision, 'ask', command);
    assert.match(out.permissionDecisionReason, /node missing, secret scan could not run/);
  }
  for (const command of ['git status', 'ls -la']) {
    const res = runEntry({ PATH, input: { tool_input: { command } } });
    assert.equal(res.status, 0, res.stderr);
    assert.equal(res.stdout, '', command);
  }
});

// #527: the fallback reads the command field, not the whole hook JSON, and in bypass it warns instead of going on unseen.
// #1487: a git line that names commit or push is refused in bypass instead; only one that names no git still warns.
test('no node, with sed: only the command is read, and a commit or push in bypass warns', () => {
  const PATH = noNode();
  symlinkSync(spawnSync('/bin/sh', ['-c', 'command -v sed'], { encoding: 'utf8' }).stdout.trim(), join(PATH, 'sed'));
  const quiet = runEntry({ PATH, input: { cwd: '/tmp/git-push', tool_input: { command: 'ls -la', description: 'before git commit and git push' } } });
  assert.deepEqual([quiet.status, quiet.stdout, quiet.stderr], [0, '', '']);
  const asked = runEntry({ PATH, input: { tool_input: { command: "g''it commit -m x", description: 'save' } } });
  assert.equal(JSON.parse(asked.stdout).hookSpecificOutput.permissionDecision, 'ask');
  const bypass = (command) => runEntry({ PATH, input: { permission_mode: 'bypassPermissions', tool_input: { command, description: 'then git push' } } });
  const refuse = ['git commit -m x', 'cd a && git push origin main', "# Let's commit\ngit commit -m 'fix'", "cat <<'EOF'\ndon't\nEOF\ngit push", 'until git push; do sleep 1; done', 'while ! git push; do :; done', 'if false; then :; elif git push; then :; fi', 'case x in x) git push ;; esac', 'nice git push', 'FOO=$(date +%s) git commit -m x', 'cd a\r\ngit push\r\n', 'git -Cdir push', 'git "push"', 'g"i"t commit', '\\git push', '/usr/bin/GIT push', 'bash -c "git push"', 'git \\\n  push', 'git stash push', 'git log --grep commit'];
  for (const command of refuse) {
    const refused = bypass(command);
    assert.deepEqual([refused.status, refused.stdout], [2, ''], command);
    assert.match(refused.stderr, /^onscope: node is not on PATH, so the secret scan could not run\. .*any git line that names commit or push.*Install Node\.js.*\n$/, command);
  }
  const escaped = spawnSync(entry.command, entry.args.map((a) => a.replace('${CLAUDE_PLUGIN_ROOT}', ROOT)), { env: { PATH }, input: '{"permission_mode":"bypassPermissions","tool_input":{"command":"g\\u0069t push"}}', encoding: 'utf8' });
  assert.equal(escaped.status, 2, 'a \\u escape is unread, so refused');
  const warned = bypass('echo $HOME/push');
  assert.equal(warned.status, 0);
  assert.match(JSON.parse(warned.stdout).systemMessage, /node missing, secret scan could not run \(bypassPermissions: not asked\)/);
  for (const command of ['git status', 'ls -la', 'brew install node']) {
    const silent = bypass(command);
    assert.deepEqual([silent.status, silent.stdout, silent.stderr], [0, '', ''], command);
  }
});

test('without node, a command naming neither commit nor push passes silently (no raw-text git pre-filter)', () => {
  const PATH = noNode();
  const res = runEntry({ PATH, input: { tool_input: { command: 'npm test' } } });
  assert.equal(res.status, 0);
  assert.equal(res.stdout + res.stderr, '');
});

test('with node it runs the scanner: a finding asks, and a crash exits 2 (blocking)', () => {
  const { home, repo, env } = sandbox();
  writeFileSync(join(repo, 'c.js'), `${AWS}\n`);
  git(repo, 'add', 'c.js');
  const found = runEntry({ PATH: process.env.PATH, env, input: { cwd: repo, tool_input: { command: 'git commit -m x' } } });
  assert.equal(found.status, 0, found.stderr);
  assert.equal(JSON.parse(found.stdout).hookSpecificOutput.permissionDecision, 'ask');
  const crash = runEntry({ PATH: process.env.PATH, env, input: { cwd: join(home, 'gone'), tool_input: { command: 'git commit -m x' } } });
  assert.equal(crash.status, 2);
  assert.equal(entry.onFailure, 'block');
});
