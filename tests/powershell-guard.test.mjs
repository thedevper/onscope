// #1366: Claude Code's PowerShell tool on Windows. No guard reads PowerShell, so every command asks, and is refused
// where nobody can be asked. Run through the hooks.json entries, with a node that takes itself for Windows.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { ROOT, tempDir } from './helpers.mjs';
import { WINDOWS_ENV } from './lib/windows-core.mjs';

const { hooks } = JSON.parse(readFileSync(join(ROOT, 'hooks', 'hooks.json'), 'utf8'));
function run(event, permission_mode, { command = 'Get-ChildItem', env = WINDOWS_ENV } = {}) {
  const entries = hooks[event].filter((g) => new RegExp(`^(${g.matcher})$`).test('PowerShell')).flatMap((g) => g.hooks);
  assert.equal(entries.length, 1, `${event}: one hook answers for PowerShell`);
  assert.equal(entries[0].onFailure, 'block', event);
  const input = JSON.stringify({ session_id: 's1', hook_event_name: event, permission_mode, tool_name: 'PowerShell', tool_input: { command } });
  const base = { ...process.env, HOME: tempDir(), CLAUDE_CONFIG_DIR: tempDir() };
  delete base.OS;
  return spawnSync(entries[0].command, entries[0].args.map((a) => a.replace('${CLAUDE_PLUGIN_ROOT}', ROOT)), { input, encoding: 'utf8', env: { ...base, ...env } });
}

test('on Windows a PowerShell command asks, and is refused in bypassPermissions and in a skill', () => {
  for (const command of ['Get-ChildItem', 'git commit -m x', 'Remove-Item -Recurse x', 'Stop-Process -Name node', 'kill 1']) {
    for (const [event, mode, want] of [['PreToolUse', 'default', 'ask'], ['PreToolUse', 'acceptEdits', 'ask'], ['PreToolUse', undefined, 'ask'], ['PreToolUse', 'bypassPermissions', 'deny'], ['PreSkillShellCommand', 'default', 'deny']]) {
      const r = run(event, mode, { command });
      assert.equal(r.status, 0, r.stderr);
      const h = JSON.parse(r.stdout).hookSpecificOutput;
      assert.deepEqual([h.hookEventName, h.permissionDecision], [event, want], `${event} ${mode} ${command}`);
      assert.match(h.permissionDecisionReason, /Bash tool/);
    }
  }
});

test('on Windows with no node a PowerShell command is refused', () => {
  // A sh function named node stands for a missing one: Git Bash finds no sh on a PATH cut to nothing.
  for (const event of ['PreToolUse', 'PreSkillShellCommand']) {
    const h = hooks[event].filter((g) => /PowerShell/.test(g.matcher)).flatMap((g) => g.hooks)[0];
    const text = h.args[1].replaceAll('node "$1"', 'no-such-node "$1"').replaceAll('command -v node', 'command -v no-such-node');
    const input = JSON.stringify({ hook_event_name: event, tool_name: 'PowerShell', tool_input: { command: 'Get-ChildItem' } });
    const r = spawnSync('sh', ['-c', text, 'x', join(ROOT, 'package.json')], { input, encoding: 'utf8', env: { ...process.env, OS: 'Windows_NT' } });
    assert.notEqual(r.status, 0, event);
  }
});

test('with no stand-in, Windows answers and any other system says nothing', () => {
  const win = process.platform === 'win32';
  for (const event of ['PreToolUse', 'PreSkillShellCommand']) {
    // The second names a tool, so the wrapper starts node on every system.
    for (const command of ['Get-ChildItem', 'pkill x']) {
      const r = run(event, 'default', { command, env: win ? { OS: 'Windows_NT' } : {} });
      assert.equal(r.status, 0, r.stderr);
      assert.equal(r.stdout !== '', win, `${event} ${command}`);
    }
  }
});
