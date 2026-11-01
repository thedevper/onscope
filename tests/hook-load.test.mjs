import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { test } from 'node:test';
import { ROOT, tempDir } from './helpers.mjs';

// A resolve hook that prints every module URL the process loads, so the test sees the real module graph.
const TRACE = `data:text/javascript,${encodeURIComponent(`import { registerHooks } from 'node:module';
registerHooks({ resolve(spec, ctx, next) { const r = next(spec, ctx); process.stderr.write('LOADED ' + r.url + '\\n'); return r; } });`)}`;

// The secret scan is a blocking PreToolUse hook: its load chain stays in scripts/, so nothing in skills/
// (the map store, the master registry) can slow it or throw while it loads.
test('the secret-scan hook loads no skills/ module', () => {
  const home = tempDir();
  const res = spawnSync(process.execPath, ['--import', TRACE, join(ROOT, 'scripts', 'secret-scan.mjs')], {
    env: { PATH: process.env.PATH, HOME: home, CLAUDE_CONFIG_DIR: join(home, 'cfg') },
    input: JSON.stringify({ hook_event_name: 'PreToolUse', session_id: 's', cwd: home, tool_name: 'Bash', tool_input: { command: 'ls' } }),
    encoding: 'utf8',
  });
  assert.equal(res.status, 0, res.stderr);
  const loaded = res.stderr.split('\n').filter((l) => l.startsWith('LOADED file:')).map((l) => l.slice(7));
  assert.ok(loaded.some((u) => u.endsWith('/scripts/safety.mjs')), 'the trace sees the scan\'s own imports');
  assert.deepEqual(loaded.filter((u) => u.includes('/skills/')), []);
});
