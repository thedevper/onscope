import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { ROOT } from './helpers.mjs';

const read = (p) => readFileSync(join(ROOT, p), 'utf8');
const frontmatter = (text) => /^---\n([\s\S]*?)\n---/.exec(text)?.[1] ?? '';
const field = (fm, key) => new RegExp(`^${key}:[ \\t]*(.*)$`, 'm').exec(fm)?.[1].trim();

// S9: built-in /code-review ignores the injected rules page, so the lens prompt must carry the
// rules a review judges by, word for word. rules.md marks them with <!-- lens -->; until that
// marker lands there, the same lines are picked by pattern.
const MARK = '<!-- lens -->';
const FALLBACK = [/^3\. /, /^4\. /, /\*\*Anchor:\*\*/, /\*\*Park\*\*/, /\*\*Check\*\*/, /^6a\. /, /^7\. /, /^10\. /];
const strip = (l) => l.replace(MARK, '').trim();

function carriedRules(rulesText) {
  const lines = rulesText.split('\n').map((l) => l.trim());
  const marked = lines.filter((l) => l.includes(MARK)).map(strip);
  if (marked.length) return marked;
  return FALLBACK.map((re) => lines.find((l) => re.test(l)) ?? assert.fail(`rules.md has a line for ${re}`));
}

// The rule lines in the lens: the list under "## The rules you judge by".
function lensRuleLines(lensText) {
  const section = /## The rules you judge by\n([\s\S]*?)\n## /.exec(lensText)?.[1] ?? '';
  return section.split('\n').map((l) => l.trim()).filter((l) => /^(\d+a?\.|-) /.test(l));
}

function checkDrift(rulesText, lensText) {
  for (const line of carriedRules(rulesText)) assert.ok(lensText.includes(line), `review-lens.md carries: ${line}`);
  const rules = rulesText.split('\n').map(strip);
  const lines = lensRuleLines(lensText);
  assert.ok(lines.length > 0, 'the lens lists its rules');
  for (const line of lines) assert.ok(rules.includes(line), `rules.md still says: ${line}`);
}

test('the lens carries every lens rule verbatim, and every lens rule line is in rules.md', () => {
  checkDrift(read('rules/rules.md'), read('agents/review-lens.md'));
});

test('with markers in rules.md, the marked lines are the list', () => {
  const lens = read('agents/review-lens.md');
  const marked = read('rules/rules.md')
    .split('\n')
    .map((l) => l.replace(` ${MARK}`, ''))
    .map((l) => (FALLBACK.some((re) => re.test(l.trim())) ? `${l} ${MARK}` : l))
    .join('\n');
  assert.doesNotThrow(() => checkDrift(marked, lens));
  const extra = marked.replace(/^(11\. .*)$/m, `$1 ${MARK}`);
  assert.throws(() => checkDrift(extra, lens), /carries: 11\./);
  const stale = lens.replace('**Report truthfully.**', '**Report honestly.**');
  assert.throws(() => checkDrift(marked, stale), /carries|still says/);
  const invented = lens.replace('## Lenses', '- **Invented** a rule rules.md never had.\n\n## Lenses');
  assert.throws(() => checkDrift(marked, invented), /still says: - \*\*Invented\*\*/);
});

test('review-lens is a read-only Sonnet agent', () => {
  const fm = frontmatter(read('agents/review-lens.md'));
  assert.equal(field(fm, 'name'), 'review-lens');
  assert.equal(field(fm, 'model'), 'sonnet');
  assert.ok(field(fm, 'description'));
  const tools = field(fm, 'tools');
  assert.ok(tools, 'tools are listed');
  assert.doesNotMatch(tools, /\b(Edit|Write|NotebookEdit|Agent)\b/);
});

test('the review skill names its depths, the lens agent and the log script', () => {
  const text = read('skills/review/SKILL.md');
  const fm = frontmatter(text);
  assert.equal(field(fm, 'name'), 'review');
  assert.ok([...field(fm, 'description')].length <= 300);
  for (const d of ['| 0 ', '| 1 ', '| 2 ']) assert.ok(text.includes(d), `depth row ${d}`);
  assert.match(text, /onscope:review-lens/);
  assert.match(text, /skills\/review\/scripts\/log\.mjs/);
});

test('the real rules.md marks exactly the lines the lens carries', () => {
  const lines = read('rules/rules.md').split('\n').map((l) => l.trim());
  const marked = lines.filter((l) => l.includes(MARK)).map(strip);
  assert.equal(marked.length, FALLBACK.length, 'one marker per carried rule');
  for (const re of FALLBACK) assert.ok(marked.some((l) => re.test(l)), `marked: ${re}`);
});
