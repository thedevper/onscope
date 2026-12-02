// The mod test runner (roots.mjs, #383): each mod's test files run in a plugin root that loads that mod alone, every
// test file runs exactly once, and a file no root claims runs against the plugin as it ships.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { tempDir } from '../../helpers.mjs';
import { build, plan, repoFiles, testFiles } from './roots.mjs';

test('every mod test file in the repo lands in exactly one root, and each mod file in the root of its own mod', () => {
  const files = testFiles();
  const roots = plan(files);
  assert.deepEqual(roots.flatMap((r) => r.files).sort(), files);
  const rootOf = (f) => roots.find((r) => r.files.includes(f));
  assert.equal(rootOf('tests/mods/band.test.tsx').module, '../mods/band.tsx');
  assert.equal(rootOf('tests/mods/safety-guard.test.tsx').module, '../mods/safety-guard.tsx');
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

// #761: a worker's copy of the plugin in a gitignored tmp/ made the copy's master-pane test file land in no root, and the
// repo-wide lints (broker-writers, core-imports, which read repoFiles()) read its files. A throwaway checkout, not this one.
test('in a git checkout, an ignored copy and a nested repo are not repo files; a new untracked file is', () => {
  const dir = tempDir('onscope-roots-git-');
  const git = (...a) => assert.equal(spawnSync('git', a, { cwd: dir }).status, 0, a.join(' '));
  git('init', '-q');
  writeFileSync(join(dir, '.gitignore'), 'tmp/\n');
  for (const f of ['tests/mods/band.test.tsx', 'tmp/copy/tests/mods/master-pane-1.test.tsx', 'tmp/copy/mods/x.decision', 'new.mjs', 'nested/a.mjs']) {
    mkdirSync(join(dir, dirname(f)), { recursive: true });
    writeFileSync(join(dir, f), '');
  }
  git('add', 'tests');
  git('init', '-q', 'nested');
  assert.deepEqual(repoFiles(dir).sort(), ['.gitignore', 'new.mjs', 'tests/mods/band.test.tsx']);
  assert.deepEqual(testFiles(dir), ['tests/mods/band.test.tsx']);
});

test('a folder that is not its own git checkout, such as a git archive copy, is walked on disk', () => {
  const dir = tempDir('onscope-roots-archive-');
  mkdirSync(join(dir, 'tests', 'mods'), { recursive: true });
  writeFileSync(join(dir, 'tests', 'mods', 'band.test.tsx'), '');
  mkdirSync(join(dir, 'sub', '.claude'), { recursive: true });
  writeFileSync(join(dir, 'sub', '.claude', 'x.test.ts'), '');
  assert.deepEqual(testFiles(dir), ['tests/mods/band.test.tsx']);
});
