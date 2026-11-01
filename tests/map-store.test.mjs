import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, realpathSync, rmSync } from 'node:fs';
import { userInfo } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { ROOT, tempDir } from './helpers.mjs';

// Runs a snippet with store.mjs imported as S, in a clean environment.
function store(code, env) {
  const script = `import * as S from ${JSON.stringify(join(ROOT, 'skills/map/scripts/store.mjs'))};\nprocess.stdout.write(String(${code}));`;
  const res = spawnSync(process.execPath, ['--input-type=module', '-e', script], { env: { PATH: process.env.PATH, ...env }, encoding: 'utf8' });
  assert.equal(res.status, 0, res.stderr);
  return res.stdout;
}

test('S.real gives the on-disk case for a missing child of a case-swapped parent', (t) => {
  const base = tempDir();
  mkdirSync(join(base, 'Proj'));
  if (!existsSync(join(base, 'PROJ'))) return t.skip('the temp volume is case-sensitive');
  assert.equal(store(`S.real(${JSON.stringify(join(base, 'PROJ', 'missing'))})`, { HOME: base }), join(realpathSync.native(base), 'Proj', 'missing'));
});

test('S.real on a deleted cwd keeps its name on the real parent', () => {
  const base = tempDir();
  const gone = join(base, 'gone');
  mkdirSync(gone);
  rmSync(gone, { recursive: true });
  assert.equal(store(`S.real(${JSON.stringify(gone)})`, { HOME: base }), join(realpathSync.native(base), 'gone'));
});

test('store expands ~ with home(), so an empty or relative HOME falls back to the account home', () => {
  const want = realpathSync.native(userInfo().homedir);
  for (const HOME of ['', 'relative/home']) assert.equal(store(`S.expand('~')`, { HOME, CLAUDE_CONFIG_DIR: tempDir() }), want, JSON.stringify(HOME));
});
