import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { ROOT } from './helpers.mjs';

const json = (p) => JSON.parse(readFileSync(join(ROOT, p), 'utf8'));

test('plugin.json names onscope, MIT, and depends on nothing', () => {
  const p = json('.claude-plugin/plugin.json');
  assert.equal(p.name, 'onscope');
  assert.equal(p.license, 'MIT');
  assert.equal(p.dependencies, undefined);
});

test('package.json, package-lock.json and the rules.md header carry the plugin.json version', () => {
  const { version } = json('.claude-plugin/plugin.json');
  const lock = json('package-lock.json');
  const header = readFileSync(join(ROOT, 'rules/rules.md'), 'utf8').split('\n')[0];
  assert.deepEqual(
    { package: json('package.json').version, lock: lock.version, lockRoot: lock.packages[''].version, header },
    { package: version, lock: version, lockRoot: version, header: `# Working rules (onscope, ${version})` },
  );
});

test('marketplace lists onscope at ./ and rodu from its own repo', () => {
  const m = json('.claude-plugin/marketplace.json');
  const byName = Object.fromEntries(m.plugins.map((p) => [p.name, p]));
  assert.equal(byName.onscope.source, './');
  assert.deepEqual(byName.rodu.source, { source: 'github', repo: 'thedevper/rodu' });
  assert.equal(byName.onscope.dependencies, undefined);
});

test('package.json has no runtime dependencies (fast-check is dev only); npm test runs the node tests and the mod tests', () => {
  const p = json('package.json');
  assert.equal(p.dependencies, undefined);
  assert.deepEqual(Object.keys(p.devDependencies ?? {}), ['fast-check']);
  // test:node and npm test's node step run under the same --import preload: a throwaway HOME and config dir.
  assert.equal(p.scripts['test:node'], 'node --import ./tests/lib/preload.mjs --test --test-reporter=spec tests/*.test.mjs');
  assert.equal(p.scripts.test, 'node tests/lib/isolated.mjs');
});
