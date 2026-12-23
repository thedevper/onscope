// #1280: two scans that run out of time still end, with a deny, before the hook's own timeout. A file of its own: it takes
// the whole time a hook has, and test files run side by side.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { runEntry, sandbox } from './secret-scan-helpers.mjs';

test('#1280: with a budget past the hook timeout, the second scan gets only what the hook has left', () => {
  const s = sandbox();
  const bin = join(s.home, 'bin');
  mkdirSync(bin);
  const real = spawnSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).stdout.trim();
  // Each held call ends at the scan's own 15 s limit for one git call, so two of them would pass the hook's 30 s.
  writeFileSync(join(bin, 'git'), `#!/bin/sh\ncase "$*" in *core.attributesFile=/dev/null*' diff '*) exec sleep 120 ;; esac\nexec ${real} "$@"\n`);
  chmodSync(join(bin, 'git'), 0o755);
  const input = JSON.stringify({ hook_event_name: 'PreToolUse', cwd: s.repo, tool_name: 'Bash', permission_mode: 'bypassPermissions', tool_input: { command: 'git commit -m x' } });
  const res = runEntry({ env: { ...s.env, ONSCOPE_SCAN_BUDGET_MS: '60000' }, PATH: `${bin}:${process.env.PATH}`, input }); // killed at the hook's timeout
  assert.equal(res.code, 0, String(res.error));
  const out = JSON.parse(res.stdout).hookSpecificOutput;
  assert.equal(out.permissionDecision, 'deny');
  assert.match(out.permissionDecisionReason, /ran out of time twice/);
});
