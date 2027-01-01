import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { catalogItems } from '../scripts/lib/recommend-catalog.mjs';
import { ROOT } from './helpers.mjs';

// The role plugins this repo ships, each as installed for the user.
const shippedRoles = () => Object.fromEntries(readdirSync(join(ROOT, 'plugins')).sort().map((n) => [`${n}@onscope`, [{ installPath: join(ROOT, 'plugins', n) }]]));

test('docs/recommended.md lists every catalog item and the README links to it', () => {
  const lines = readFileSync(join(ROOT, 'docs', 'recommended.md'), 'utf8').split('\n');
  assert.match(readFileSync(join(ROOT, 'README.md'), 'utf8'), /\(docs\/recommended\.md\)/);
  for (const it of catalogItems(ROOT, shippedRoles(), (id) => shippedRoles()[id][0]).items) {
    assert.ok(lines.some((l) => l.startsWith(`- [${it.name}](${it.source}) (${it.licence}, `) && l.includes(`: ${it.for}`)), it.name);
  }
});

test('the README /setup paragraph says installs go through the permission dialog', () => {
  const readme = readFileSync(join(ROOT, 'README.md'), 'utf8');
  assert.match(readme, /It also asks before every `claude plugin install`, `claude plugin marketplace add` and the `git clone -q --`/);
  assert.doesNotMatch(readme, /yes` is typed by the model/, 'no fragment of the integration notes');
});
