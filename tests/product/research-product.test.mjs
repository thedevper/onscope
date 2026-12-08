// product's practices trace to its dated research: every practice bullet in the reference pages names a tag
// research.md defines (or points to formats.md for a rule of the file format itself), every defined tag is used,
// and every source line there carries a URL and the page's date (or says it shows none).
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { ROOT } from '../helpers.mjs';

const REFS = join(ROOT, 'plugins', 'product', 'skills', 'product', 'references', 'product');
const read = (n) => readFileSync(join(REFS, n), 'utf8');
const research = read('research.md');
const pages = Object.fromEntries(readdirSync(REFS).filter((n) => n.endsWith('.md') && n !== 'research.md').map((n) => [n, read(n)]));
const defined = new Set([...research.matchAll(/\*\*\[(R-[\w-]+)\]\*\*/g)].map((m) => m[1]));
const tags = (text) => [...text.matchAll(/\[(R-[\w-]+)\]/g)].map((m) => m[1]);
// Lines inside fenced blocks are templates, not practices.
const prose = (text) => text.replace(/```[\s\S]*?```/g, '');

test('the reference pages are the six the skill links to', () => {
  assert.deepEqual(Object.keys(pages).sort(), ['discovery.md', 'metrics.md', 'prd.md', 'prioritise.md', 'stories.md', 'strategy.md']);
});

for (const [name, text] of Object.entries(pages)) {
  test(`every practice in ${name} names a research tag, and every tag it names is defined in research.md`, () => {
    const bullets = prose(text).split('\n').filter((l) => /^\s*- /.test(l));
    // A list item that is one entry of a list its lead line tags ("Split by one of these … [R-story-10]:"), or a
    // rule of the requirements file format, which formats.md states.
    const lead = (l) => prose(text).split('\n').some((p) => /\[R-[\w-]+\]:\s*$/.test(p)) && /^- by |^- simple |^- deferring /.test(l);
    const untagged = bullets.filter((l) => !/\[R-[\w-]+\]/.test(l) && !/\(\[formats\.md\]/.test(l) && !lead(l));
    assert.deepEqual(untagged, []);
    assert.deepEqual([...new Set(tags(text))].filter((t) => !defined.has(t)), []);
  });
}

test('every tag research.md defines is used by a reference page, and every disagreement names defined tags', () => {
  const used = new Set(Object.values(pages).flatMap(tags));
  assert.ok(defined.size >= 40, `only ${defined.size} tags`);
  assert.deepEqual([...defined].filter((t) => !used.has(t)), []);
  const disagree = research.split(/^## Where sources disagree$/m)[1] ?? '';
  assert.ok(disagree.trim(), 'a Where sources disagree section');
  assert.deepEqual(tags(disagree).filter((t) => !defined.has(t)), []);
});

test('every source line in research.md has a URL and the page date or "no date shown", and the read date', () => {
  const lines = research.split('\n').filter((l) => /^- \*\*\[R-/.test(l));
  assert.ok(lines.length >= 40, `only ${lines.length} sources`);
  const dated = (l) => /— https:\/\/\S+ \((?:\d{4}-\d{2}-\d{2}|no date shown)\)\s*$/.test(l);
  assert.deepEqual(lines.filter((l) => !dated(l)), []);
  assert.match(research, /read 2026-\d{2}-\d{2}/);
});

test("SKILL.md's description triggers in Thai and English and names what it is not for", () => {
  const skill = readFileSync(join(ROOT, 'plugins', 'product', 'skills', 'product', 'SKILL.md'), 'utf8');
  const description = /^description: (.+)$/m.exec(skill)?.[1] ?? '';
  assert.ok(description.length <= 1024, `${description.length} characters`);
  for (const word of [/PRD/, /acceptance criteria/, /RICE/, /roadmap/, /unit economics/, /โมเดลธุรกิจ/, /A\/B test/, /แตก user story/, /จัดลำดับ/, /\bNot for\b/]) assert.match(description, word);
});
