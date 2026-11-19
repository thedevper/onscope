// qa-backend's role file against this onscope (skills/master/scripts/lib/role.mjs), its hand-off formats against
// qa-web's, and qa-backend without onscope.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { test } from 'node:test';
import { ROOT } from '../helpers.mjs';
import { POINTS, readRole, ROLE_FILE } from '../../skills/master/scripts/lib/role.mjs';

const PLUGIN = join(ROOT, 'plugins', 'qa-backend');
const QA_WEB = join(ROOT, 'plugins', 'qa-web');
const file = JSON.parse(readFileSync(join(PLUGIN, ROLE_FILE), 'utf8'));
const plugin = JSON.parse(readFileSync(join(PLUGIN, '.claude-plugin', 'plugin.json'), 'utf8'));

test('qa-backend declares its points at versions this onscope reads, and they read with no note', () => {
  for (const k of ['brief', 'doneCheck', 'review']) assert.ok(file[k]?.v <= POINTS[k], `${k} v${file[k]?.v}`);
  const r = readRole({ id: 'qa-backend@onscope', dir: PLUGIN, version: plugin.version, file });
  assert.deepEqual(r.notes, []);
  assert.deepEqual(r.brief.skills, ['qa-backend:qa-backend']);
  // Report only: a failing QA comments on the PR and never blocks the merge.
  assert.equal(r.doneCheck.blocks, false);
  assert.match(file.doneCheck.run, /^node \{\{plugin\}\}\/scripts\/qa\.mjs run --pr <PR>$/);
  assert.match(file.doneCheck.pass, /failed 0/);
  assert.ok(statSync(join(PLUGIN, 'scripts', 'qa.mjs')).isFile());
  // The markers name an API repo: its QA folder, a contract, or a server framework among its dependencies.
  assert.ok(file.doneCheck.appliesWhen.some((m) => m.includes('openapi')));
  assert.ok(file.doneCheck.appliesWhen.some((m) => m.startsWith('dep:')));
});

test('qa-backend works alone: none of its files reads the role file or imports from outside the plugin', () => {
  const walk = (d) => readdirSync(d).flatMap((n) => (statSync(join(d, n)).isDirectory() ? walk(join(d, n)) : [join(d, n)]));
  const code = walk(PLUGIN).filter((f) => /\.m?js$/.test(f));
  assert.ok(code.length >= 3);
  for (const f of code) {
    const text = readFileSync(f, 'utf8');
    assert.doesNotMatch(text, /onscope-role/, relative(ROOT, f));
    for (const [, spec] of text.matchAll(/(?:from|import\()\s*['"](\.[^'"]+)['"]/g)) {
      assert.ok(!relative(PLUGIN, resolve(dirname(f), spec)).startsWith('..'), `${relative(ROOT, f)} imports ${spec}`);
    }
  }
  // Every file the skill and the agents link to is in the plugin.
  const skillDir = join(PLUGIN, 'skills', 'qa-backend');
  for (const [, p] of readFileSync(join(skillDir, 'SKILL.md'), 'utf8').matchAll(/\]\(([^)#:]+)(?:#[^)]*)?\)/g)) assert.ok(statSync(join(skillDir, p)), p);
  // Every [R-…] tag the plugin cites has its source line in research.md.
  const research = readFileSync(join(skillDir, 'references', 'research.md'), 'utf8');
  const docs = walk(PLUGIN).filter((f) => f.endsWith('.md') && !f.endsWith('research.md'));
  for (const f of docs) for (const [tag] of readFileSync(f, 'utf8').matchAll(/\[R-[\w-]+\]/g)) assert.ok(research.includes(`**${tag}**`), `${relative(ROOT, f)} cites ${tag}`);
});

test("the hand-off formats are qa-web's: formats.mjs byte for byte, the same version keys", () => {
  assert.equal(readFileSync(join(PLUGIN, 'scripts', 'lib', 'formats.mjs'), 'utf8'), readFileSync(join(QA_WEB, 'scripts', 'lib', 'formats.mjs'), 'utf8'), 'copy plugins/qa-web/scripts/lib/formats.mjs over it');
  const ours = readFileSync(join(PLUGIN, 'formats.md'), 'utf8');
  for (const key of ['qa-web: 1', 'qa-web-bug: 1', 'status: open', '## Roles', '## QA notes', 'qa/not-bugs.md']) assert.ok(ours.includes(key), key);
});

test('the name is in one place per file: plugin.json, the role file and the marketplace agree', () => {
  assert.equal(plugin.name, 'qa-backend');
  assert.equal(file.role, plugin.name);
  assert.ok(file.brief.skills.includes(plugin.name));
  const market = JSON.parse(readFileSync(join(ROOT, '.claude-plugin', 'marketplace.json'), 'utf8'));
  const entry = market.plugins.find((p) => p.source === './plugins/qa-backend');
  assert.ok(entry, 'marketplace.json has an entry with source ./plugins/qa-backend');
  assert.equal(entry.name, plugin.name);
  assert.match(market.metadata?.description ?? market.description ?? '', /qa-backend/);
  assert.match(readFileSync(join(ROOT, 'README.md'), 'utf8'), /qa-backend/);
});
