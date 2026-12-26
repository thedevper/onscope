// Issue #465: a claude the master runs (the pane's wake and stop, worker.mjs's own runs) starts without the master's
// variables, so a background service it starts, and every session that service starts after, has none of them.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { MASTER_VAR, withoutMaster } from '../scripts/lib/wake.mjs';

const MASTER = {
  ONSCOPE_MASTER: '/tmp/data', ONSCOPE_CWD: '/tmp/master', ONSCOPE_X_Y: '1', CMUX_SOCKET_PATH: '/tmp/s',
  CLAUDECODE: '1', CLAUDE_CODE_ENTRYPOINT: 'cli', CLAUDE_CODE_SSE_PORT: '123', CLAUDE_PROJECT_DIR: '/r',
};
const KEPT = { PATH: process.env.PATH, HOME: '/tmp/home', CLAUDE_CONFIG_DIR: '/tmp/config', ONSCOPEX: 'kept', MY_ONSCOPE_CWD: 'kept' };

const envOf = (argv) => {
  const [cmd, ...args] = withoutMaster(argv);
  const r = spawnSync(cmd, args, { env: { ...KEPT, ...MASTER }, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return Object.fromEntries(r.stdout.split('\n').filter(Boolean).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]));
};

test('withoutMaster runs the command with every master variable unset and the rest kept', () => {
  const env = envOf(['/usr/bin/env']);
  for (const k of Object.keys(MASTER)) assert.equal(env[k], undefined, k);
  for (const [k, v] of Object.entries(KEPT)) assert.equal(env[k], v, k);
});

test('withoutMaster passes each argument through as one word, unexpanded', () => {
  const [cmd, ...args] = withoutMaster(['/bin/echo', 'a b', '$HOME', '"q"; exit 3']);
  const r = spawnSync(cmd, args, { env: KEPT, encoding: 'utf8' });
  assert.equal(r.status, 0);
  assert.equal(r.stdout, 'a b $HOME "q"; exit 3\n');
});

test('MASTER_VAR names the same variables withoutMaster drops (worker.mjs filters its runs with it)', () => {
  for (const k of Object.keys(MASTER)) assert.ok(MASTER_VAR.test(k), k);
  for (const k of Object.keys(KEPT)) assert.ok(!MASTER_VAR.test(k), k);
});
