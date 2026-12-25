// #1366: Claude Code's PowerShell tool on Windows. No guard reads PowerShell, so every command asks, and is refused
// where nobody can be asked.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { ROOT, tempDir } from './helpers.mjs';
import { AS_WINDOWS } from './lib/windows-core.mjs';

const { hooks } = JSON.parse(readFileSync(join(ROOT, 'hooks', 'hooks.json'), 'utf8'));
const script = join(ROOT, 'scripts', 'powershell-guard.mjs');
const run = (input, flags = AS_WINDOWS) => spawnSync(process.execPath, [...flags, script], { input: typeof input === 'string' ? input : JSON.stringify(input), encoding: 'utf8', env: { ...process.env, HOME: tempDir(), CLAUDE_CONFIG_DIR: tempDir() } });
const call = (event, permission_mode) => ({ session_id: 's1', hook_event_name: event, permission_mode, tool_name: 'PowerShell', tool_input: { command: 'git commit -m x' } });

test('hooks.json runs the PowerShell guard on both events, failing closed', () => {
  for (const event of ['PreToolUse', 'PreSkillShellCommand']) {
    const g = hooks[event].filter((x) => x.matcher === 'PowerShell');
    assert.equal(g.length, 1, event);
    assert.equal(g[0].hooks[0].onFailure, 'block', event);
    assert.ok(g[0].hooks[0].args[0].endsWith('/scripts/powershell-guard.mjs'), event);
  }
});

test('on Windows a PowerShell command asks, and is refused in bypassPermissions and in a skill', () => {
  for (const [event, mode, want] of [['PreToolUse', 'default', 'ask'], ['PreToolUse', 'acceptEdits', 'ask'], ['PreToolUse', undefined, 'ask'], ['PreToolUse', 'bypassPermissions', 'deny'], ['PreSkillShellCommand', 'default', 'deny']]) {
    const r = run(call(event, mode));
    assert.equal(r.status, 0, r.stderr);
    const h = JSON.parse(r.stdout).hookSpecificOutput;
    assert.deepEqual([h.hookEventName, h.permissionDecision], [event, want], `${event} ${mode}`);
    assert.match(h.permissionDecisionReason, /Bash tool/);
  }
});

test('input it cannot read ends in an error, which onFailure block refuses', () => {
  assert.notEqual(run('not json').status, 0);
});

test('elsewhere than on Windows it says nothing', { skip: process.platform === 'win32' && 'this is Windows' }, () => {
  const r = run(call('PreToolUse', 'bypassPermissions'), []);
  assert.deepEqual([r.status, r.stdout], [0, '']);
});
