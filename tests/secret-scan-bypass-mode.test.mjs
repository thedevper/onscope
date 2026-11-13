// Owner decision (2026-11-02): in bypassPermissions the secret scan never asks; what it would ask
// becomes a warning, except a credential hit, which is denied (F2). Other modes ask as before.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import { tempDir } from './helpers.mjs';
import { runEntry, sandbox } from './secret-scan-helpers.mjs';

const run = (s, command, cwd, mode) => {
  const res = runEntry({ env: s.env, input: JSON.stringify({ hook_event_name: 'PreToolUse', cwd, tool_name: 'Bash', permission_mode: mode, tool_input: { command } }) });
  return { ...res, out: res.code === 0 && res.stdout.trim() ? JSON.parse(res.stdout) : {} };
};

test('bypassPermissions: a read-only git loop outside a repo warns instead of asking; default mode still asks', () => {
  const s = sandbox();
  const outside = tempDir();
  const loop = `for d in ${join(s.home, '*')}/; do git -C "$d" branch --show-current; done`;
  const asked = run(s, loop, outside, 'default');
  assert.equal(asked.out.hookSpecificOutput?.permissionDecision, 'ask', asked.stdout);
  const bypass = run(s, loop, outside, 'bypassPermissions');
  assert.equal(bypass.code, 0, bypass.stderr);
  assert.equal(bypass.out.hookSpecificOutput, undefined, 'no ask in bypassPermissions');
  assert.match(bypass.out.systemMessage ?? '', /bypassPermissions: not asked/);
});

// Except a credential hit (F2 of docs/spikes/security-pass.md): nobody sees a warning in a
// background worker, so it is denied with the reason; tests/secret-scan.test.mjs covers it.
test('bypassPermissions: a credential in a commit is denied, not asked', () => {
  const s = sandbox();
  s.stage('config.js', `const key = "AKIA${'Z'.repeat(16)}";\n`);
  const bypass = run(s, 'git commit -m x', s.repo, 'bypassPermissions');
  assert.equal(bypass.out.hookSpecificOutput?.permissionDecision, 'deny', bypass.stdout);
  assert.match(bypass.out.hookSpecificOutput.permissionDecisionReason, /credential/);
});

// Incident 2026-11-13: a worker's map.mjs call whose quoted note named the upload commands was
// read as "a git command it could not read with certainty", the whole repo was scanned and an old
// fake key made it a deny. Only a commit or push read with certainty is denied.
test('bypassPermissions: a line that only mentions git warns even when the repo holds a credential; default mode still asks', () => {
  const s = sandbox();
  s.stage('config.js', `const key = "AKIA${'Z'.repeat(16)}";\n`);
  const note = 'node map.mjs thread onscope t --check "squash, git push origin fix/x, then gh pr create"';
  const bypass = run(s, note, s.repo, 'bypassPermissions');
  assert.equal(bypass.code, 0, bypass.stderr);
  assert.equal(bypass.out.hookSpecificOutput, undefined, bypass.stdout);
  assert.match(bypass.out.systemMessage ?? '', /could not be read with certainty.*credential[\s\S]*bypassPermissions: not asked/);
  assert.equal(run(s, note, s.repo, 'default').out.hookSpecificOutput?.permissionDecision, 'ask');
  // The same credential under a commit read with certainty is still denied.
  assert.equal(run(s, 'git commit -m x', s.repo, 'bypassPermissions').out.hookSpecificOutput?.permissionDecision, 'deny');
});
