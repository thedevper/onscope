import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { ROOT } from './helpers.mjs';

const read = (p) => readFileSync(join(ROOT, p), 'utf8');
const frontmatter = (text) => /^---\n([\s\S]*?)\n---/.exec(text)?.[1] ?? '';
const field = (fm, key) => new RegExp(`^${key}:[ \\t]*(.*)$`, 'm').exec(fm)?.[1].trim();

// S9: built-in /code-review ignores the injected rules page, so the lens prompt must carry the
// rules a review judges by, word for word as the rules page states them.
const LENS_RULES = [/^3\. /, /^4\. /, /\*\*Anchor:\*\*/, /\*\*Park\*\*/, /\*\*Check\*\*/, /^6a\. /, /^7\. /, /^10\. /];

test('the review-lens prompt carries the rules a review judges by, verbatim', () => {
  const rules = read('rules/rules.md').split('\n').map((l) => l.trim());
  const lens = read('agents/review-lens.md');
  for (const re of LENS_RULES) {
    const line = rules.find((l) => re.test(l));
    assert.ok(line, `rules.md has a line for ${re}`);
    assert.ok(lens.includes(line), `review-lens.md carries: ${line}`);
  }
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
