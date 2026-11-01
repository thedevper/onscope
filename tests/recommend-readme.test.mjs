import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { ROOT, run, tempDir } from './helpers.mjs';

test('the README "Recommended, not carried" section matches the catalog', () => {
  const readme = readFileSync(join(ROOT, 'README.md'), 'utf8');
  const section = /<!-- recommend:start -->[\s\S]*?<!-- recommend:end -->/.exec(readme)?.[0];
  assert.ok(section, 'README has the recommend section');
  const res = run('scripts/recommend.mjs', { args: ['readme'], env: { HOME: tempDir() } });
  assert.equal(res.code, 0, res.stderr);
  assert.equal(section, res.stdout.trim(), 'regenerate it with: node scripts/recommend.mjs readme');
});

test('the README /setup paragraph says installs go through the permission dialog', () => {
  const readme = readFileSync(join(ROOT, 'README.md'), 'utf8');
  assert.match(readme, /It also asks before every `claude plugin install`, `claude plugin marketplace add` and the `git clone -q --`/);
  assert.doesNotMatch(readme, /yes` is typed by the model/, 'no fragment of the integration notes');
});
