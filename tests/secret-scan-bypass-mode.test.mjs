// Owner decision (2026-11-02): in bypassPermissions the secret scan never asks; what it would ask
// becomes a warning, except a credential hit, which is denied (F2). Other modes ask as before.
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { tempDir } from './helpers.mjs';
import { git, runEntry, sandbox } from './secret-scan-helpers.mjs';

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

// Card 2026-11-14 (NOW): real upload shapes the scan cannot read in full are still sure uploads.
// A segment that is literally git with commit or push, and a commit or push inside sh -c or
// bash -c, deny on a credential in bypassPermissions; read-only lines keep warning.
test('bypassPermissions: a sure commit or push with arguments it cannot read in full is denied', () => {
  const s = sandbox();
  s.stage('config.js', `const key = "AKIA${'Z'.repeat(16)}";\n`);
  const sure = ["sh -c 'git commit -m x'", 'bash -lc "git commit -m x"', 'git commit -m x -- "$F"', 'git commit -m x "$F"', 'GIT_X=1; git commit -m x', 'git --frob commit -m x', 'git -c core.pager=cat --frob commit -m x', 'export PATH="$PATH:/x"; git commit -m x', `bash -c "git commit -m \\"$MSG\\""`];
  for (const cmd of sure) assert.equal(run(s, cmd, s.repo, 'bypassPermissions').out.hookSpecificOutput?.permissionDecision, 'deny', cmd);
  // A push sends commits, so its credential is committed (not yet on any remote).
  const p = sandbox();
  p.stage('config.js', `const key = "AKIA${'Z'.repeat(16)}";\n`);
  git(p.repo, 'commit', '-q', '-m', 'key');
  for (const cmd of ['bash -c "git push origin main"', 'git --frob push origin main', 'git push origin "$B"']) assert.equal(run(p, cmd, p.repo, 'bypassPermissions').out.hookSpecificOutput?.permissionDecision, 'deny', cmd);
  // A flag from an expansion may be -a: the key only in an unstaged tracked change still counts.
  const a = sandbox();
  a.stage('config.js', 'const key = "";\n');
  git(a.repo, 'commit', '-q', '-m', 'clean');
  writeFileSync(join(a.repo, 'config.js'), `const key = "AKIA${'Z'.repeat(16)}";\n`);
  assert.equal(run(a, "sh -c 'git commit -$1 -m x' _ a", a.repo, 'bypassPermissions').out.hookSpecificOutput?.permissionDecision, 'deny');
  // Only mentions, read-only steps, or a repo it cannot know: a warning, not a deny.
  const unsure = ["sh -c 'git log'", 'git --frob log', 'git --frob value commit', 'git log --grep push', 'git -C "$D" commit -m x', 'git -c "$X" commit -m x', 'git "$O" commit -m x', 'cd "$D" && git --frob commit -m x', 'echo x | xargs git commit -m', 'eval "git commit -m x"', 'export GIT_DIR=/x; git commit -m x', 'GIT_WORK_TREE=/x; git commit -m x', 'bash -c "git commit $(echo -a)"'];
  for (const cmd of unsure) {
    const r = run(s, cmd, s.repo, 'bypassPermissions');
    assert.equal(r.out.hookSpecificOutput, undefined, `${cmd}: ${r.stdout}`);
  }
});

// Master review of 95fba88: a sure upload denies only on what it could send. A credential on another
// local-only branch, or in an untracked file no add on the line takes, is found by the scan of
// everything and warns, as kind any did before.
test('bypassPermissions: a sure commit or push does not deny on a credential it would not send', () => {
  const s = sandbox();
  git(s.repo, 'switch', '-q', '-c', 'old');
  s.stage('fixture.js', `const key = "AKIA${'Z'.repeat(16)}";\n`);
  git(s.repo, 'commit', '-q', '-m', 'fixture');
  git(s.repo, 'switch', '-q', 'main');
  writeFileSync(join(s.repo, 'notes.txt'), `AKIA${'Y'.repeat(16)}\n`);
  for (const cmd of ['git --frob commit -m x', 'git --frob push origin main', 'GIT_X=1; git push', "sh -c 'git commit -m x \"$F\"'"]) {
    const r = run(s, cmd, s.repo, 'bypassPermissions');
    assert.equal(r.out.hookSpecificOutput, undefined, `${cmd}: ${r.stdout}`);
    assert.match(r.out.systemMessage ?? '', /credential/, cmd);
  }
  // The untracked file counts once an add on the line takes it, and so does a key in the line itself.
  assert.equal(run(s, 'git add notes.txt && git --frob commit -m x', s.repo, 'bypassPermissions').out.hookSpecificOutput?.permissionDecision, 'deny');
  assert.equal(run(s, `git --frob commit -m AKIA${'X'.repeat(16)}`, s.repo, 'bypassPermissions').out.hookSpecificOutput?.permissionDecision, 'deny');
});

// A push inside bash -c is read as a push: the push switch applies to it, and the native ask on
// git push * does not stand in for it, since Claude Code's rule does not match the wrapped form.
test('a push inside bash -c asks under push = ask even when git push * is a native ask', () => {
  const s = sandbox({ settings: { permissions: { ask: ['Bash(git push *)'] } } });
  const r = run(s, 'bash -c "git push origin main"', s.repo, 'default');
  assert.match(r.out.hookSpecificOutput?.permissionDecisionReason ?? '', /git push asks first/, r.stdout);
});
