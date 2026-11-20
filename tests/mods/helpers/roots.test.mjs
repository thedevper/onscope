// The mod test runner (roots.mjs, #383): each mod's test files run in a plugin root that loads that mod alone, every
// test file runs exactly once, and a file no root claims runs against the plugin as it ships.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { tempDir } from '../../helpers.mjs';
import { build, plan, testFiles } from './roots.mjs';

test('every mod test file in the repo lands in exactly one root, and each mod file in the root of its own mod', () => {
  const files = testFiles();
  const roots = plan(files);
  assert.deepEqual(roots.flatMap((r) => r.files).sort(), files);
  const rootOf = (f) => roots.find((r) => r.files.includes(f));
  assert.equal(rootOf('tests/mods/band.test.tsx').module, '../mods/band.tsx');
  assert.equal(rootOf('tests/mods/rm-trash.test.tsx').module, '../mods/rm-trash.tsx');
  for (const f of files.filter((x) => /master-pane-\d+\.test\.tsx$/.test(x))) assert.equal(rootOf(f).module, '../mods/master-pane.tsx');
  assert.equal(rootOf('tests/mods/plugin.test.ts').module, null);
  assert.equal(rootOf('tests/mods/status-line.test.tsx').module, null, 'the shared status line needs band and master-pane both');
});

test('a test file of a new mod, or of no mod, runs against the plugin as it ships', () => {
  const roots = plan(['tests/mods/new-mod.test.tsx', 'tests/mods/band.test.tsx']);
  assert.deepEqual(roots.map((r) => [r.name, r.files]), [['band', ['tests/mods/band.test.tsx']], ['plugin', ['tests/mods/new-mod.test.tsx']]]);
});

test('a built root names only its mod in hooks.json, keeps the other hooks, and holds only its own test files', () => {
  const dir = join(tempDir('onscope-roots-test-'), 'band');
  build(dir, { module: '../mods/band.tsx', files: ['tests/mods/band.test.tsx'] });
  const hooks = JSON.parse(readFileSync(join(dir, 'hooks', 'hooks.json'), 'utf8'));
  const shipped = JSON.parse(readFileSync(new URL('../../../hooks/hooks.json', import.meta.url), 'utf8'));
  assert.deepEqual(hooks, { ...shipped, modules: ['../mods/band.tsx'] });
  assert.deepEqual(testFiles(dir), ['tests/mods/band.test.tsx']);
  assert.ok(existsSync(join(dir, 'mods', 'master-pane.tsx')), 'the rest of the repo is copied');
  assert.ok(!existsSync(join(dir, '.git')));
});
