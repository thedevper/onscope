// ux-ui: the role file onscope reads, its recommend catalog, and the skill's shape.
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { readRecommend } from '../../scripts/lib/recommend-catalog.mjs';
import { readRole } from '../../skills/master/scripts/lib/role.mjs';
import { frontmatter, ROOT } from '../helpers.mjs';

const PLUGIN = join(ROOT, 'plugins', 'ux-ui');
const SKILL = join(PLUGIN, 'skills', 'ux-ui');
const role = JSON.parse(readFileSync(join(PLUGIN, 'onscope-role.json'), 'utf8'));

test('onscope reads the role file: the skill, the rules, a blocking contract check, seven review questions', () => {
  const r = readRole({ id: 'ux-ui@onscope', dir: PLUGIN, version: JSON.parse(readFileSync(join(PLUGIN, '.claude-plugin', 'plugin.json'), 'utf8')).version, file: role });
  assert.deepEqual(r.notes, []);
  assert.equal(r.role, 'ux-ui');
  assert.deepEqual(r.brief.skills, ['ux-ui:ux-ui']);
  assert.match(r.brief.rules, /\[อนุมัติ\]/);
  assert.ok(Buffer.byteLength(r.brief.rules) <= 8000);
  assert.equal(r.doneCheck.blocks, true);
  assert.match(r.doneCheck.run, /scripts\/contract\.mjs['"]? check$/);
  assert.ok(r.review.questions.length);
});

test('the recommend catalog reads cleanly, holds only open-licence repos, and reuses no name another catalog has', () => {
  const got = readRecommend(role.recommend, PLUGIN, 'ux-ui@onscope');
  assert.equal(got.note, undefined, got.note);
  const others = [join(ROOT, 'skills', 'recommend', 'catalog.json'), ...readdirSync(join(ROOT, 'plugins')).filter((p) => p !== 'ux-ui').map((p) => join(ROOT, 'plugins', p, 'recommend.json')).filter(existsSync)];
  const taken = new Set(others.flatMap((f) => JSON.parse(readFileSync(f, 'utf8')).items.map((i) => i.name)));
  for (const it of got.items) {
    assert.ok(!taken.has(it.name), `${it.name} is in another catalog`);
    assert.ok(it.for.length <= 120 && !it.for.includes('\n'), `${it.name}: one-line purpose`);
    assert.match(it.source, /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+$/);
    assert.match(it.licence, /^(MIT|Apache-2\.0)$/);
    assert.match(it.licenceVerified, /^\d{4}-\d{2}-\d{2} gh api repos\/[\w.-]+\/[\w.-]+/);
    assert.match(it.install.plugin, /^[\w.-]+@[\w.-]+$/);
  }
});

test('the skill: short, routes to every reference, each pointing to the dated research, and names what it does not own', () => {
  const skill = readFileSync(join(SKILL, 'SKILL.md'), 'utf8');
  const { fm } = frontmatter(skill);
  assert.equal(fm.name, 'ux-ui');
  assert.ok(fm.description.length <= 1024, `description is ${fm.description.length} chars`);
  assert.match(fm.description, /ออกแบบ/);
  assert.match(fm.description, /Not for writing product code/);
  assert.ok(skill.split('\n').length <= 80, 'SKILL.md stays short; depth goes in references/');
  const refs = [...skill.matchAll(/\]\((references\/[\w-]+\.md)\)/g)].map((m) => m[1]);
  assert.deepEqual([...new Set(refs)].sort(), readdirSync(join(SKILL, 'references')).map((f) => `references/${f}`).sort());
  for (const ref of refs.filter((r) => r !== 'references/research.md')) assert.match(readFileSync(join(SKILL, ref), 'utf8'), /\]\(research\.md\)/, ref);
  assert.match(skill, /po-pm/);
  assert.match(skill, /contract\.mjs check/);
  for (const f of ['LICENSE', 'CREDITS.md', 'README.md']) assert.ok(existsSync(join(PLUGIN, f)), f);
  assert.equal(JSON.parse(readFileSync(join(PLUGIN, '.claude-plugin', 'plugin.json'), 'utf8')).name, 'ux-ui');
});
