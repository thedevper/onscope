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

test('cut() returns "" when there is no room for even the ellipsis, and never exceeds n units (third re-review LOW)', () => {
  const out = JSON.parse(store(`JSON.stringify([S.cut('abcdef', 1), S.cut('abcdef', 0), S.cut('abcdef', -5), S.cut('abcdef', 2), S.cut('ที่ที่ที่', 5), S.units(S.cut('ที่ที่ที่', 5)), S.cut('abc', 3)])`, { HOME: tempDir() }));
  assert.deepEqual(out, ['', '', '', '…', '…', 2, 'abc']);
});

test('the memory block is dropped when its frame alone reaches the cap (third re-review LOW)', () => {
  const out = JSON.parse(store(`JSON.stringify([S.memoryBlock('t'.repeat(10), 'body text', 'e'.repeat(10), 20), S.memoryBlock('t'.repeat(10), 'body', 'e'.repeat(5), 20), S.units(S.memoryBlock('top\\n', 'x'.repeat(50), '\\nend', 30))])`, { HOME: tempDir() }));
  assert.deepEqual(out, ['', 'ttttttttttbodyeeeee', 30]);
});

test('one real() and one atOrAboveHome(): store uses the ones in scripts/lib/paths.mjs (third re-review LOW)', () => {
  const code = `(await import(${JSON.stringify(join(ROOT, 'scripts/lib/paths.mjs'))}).then((P) => P.real === S.real && P.atOrAboveHome === S.atOrAboveHome))`;
  assert.equal(store(code, { HOME: tempDir() }), 'true');
});

test('paths.real keeps a missing tail on the real parent, as projectRoot callers now get', () => {
  const base = tempDir();
  const code = `(await import(${JSON.stringify(join(ROOT, 'scripts/lib/paths.mjs'))})).real(${JSON.stringify(join(base, 'missing', 'child'))})`;
  assert.equal(store(code, { HOME: base }), join(realpathSync.native(base), 'missing', 'child'));
});
