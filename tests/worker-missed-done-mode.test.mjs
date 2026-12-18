// #1122 (PR #1191 review): --missed-done's done line goes through io.mjs appendLine; the answers file it starts is the
// owner's alone (0600), as it was before the shared helper.
import assert from 'node:assert/strict';
import { mkdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { recordMissed } from '../scripts/missed.mjs';
import { ANSWERS_FILE } from '../scripts/lib/missed-rows.mjs';
import { run, tempDir } from './helpers.mjs';

test('#1122 worker.mjs --missed-done starts the answers file 0600', () => {
  const home = tempDir();
  const config = join(home, '.claude');
  const D = join(config, 'onscope');
  mkdirSync(D, { recursive: true });
  writeFileSync(join(D, 'workers.json'), JSON.stringify({ version: 1, workers: [{ name: 'worker-1', session: 'session-worker-1', worktree: home, started: '2026-11-01T10:00:00+07:00' }] }));
  recordMissed(D, { at: new Date().toISOString(), worker: 'worker-1', id: '1700000000000-42', what: 'Bash: git commit -m x', why: 'y' });
  const r = run('skills/master/scripts/worker.mjs', { env: { HOME: home, CLAUDE_CONFIG_DIR: config, ONSCOPE_MASTER: '' }, args: ['--missed-done', 'worker-1', '1700000000000-42'] });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(statSync(join(D, ANSWERS_FILE)).mode & 0o777, 0o600);
});
