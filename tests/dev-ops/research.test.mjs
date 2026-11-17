// dev-ops's practices trace to its dated research: every practice bullet in the reference files names a tag
// research.md defines, and every source line there carries the page's date (or says it shows none).
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { ROOT } from '../helpers.mjs';

const REFS = join(ROOT, 'plugins', 'dev-ops', 'skills', 'dev-ops', 'references');
const research = readFileSync(join(REFS, 'research.md'), 'utf8');
const defined = new Set([...research.matchAll(/\*\*\[(R-[\w-]+)\]\*\*/g)].map((m) => m[1]));
const practices = readdirSync(REFS).filter((f) => f.endsWith('.md') && f !== 'research.md');

test('every practice bullet in the reference files names a research tag, and every tag named is defined', () => {
  assert.equal(practices.length, 6, practices.join(', '));
  const untagged = [];
  const used = [];
  for (const f of practices) {
    // A fenced code block (a YAML list in an example) is code: neither practice bullets nor tags.
    const text = readFileSync(join(REFS, f), 'utf8').replace(/^\s*```[\s\S]*?^\s*```/gm, '');
    // A heading bullet whose sub-bullets carry the tags ("- **Setting an SLO:**") needs none of its own.
    for (const l of text.split('\n')) {
      if (/^\s*- /.test(l) && !/\[R-[\w-]+\]/.test(l) && !/:\*\*\s*$/.test(l)) untagged.push(`${f}: ${l}`);
    }
    used.push(...[...text.matchAll(/\[(R-[\w-]+)\]/g)].map((m) => m[1]));
  }
  assert.deepEqual(untagged, []);
  assert.ok(used.length >= 40, `only ${used.length} tags`);
  assert.deepEqual([...new Set(used)].filter((t) => !defined.has(t)), []);
});

test('every source line in research.md has a URL and the page date or "no date shown"', () => {
  const lines = research.split('\n').filter((l) => /^- \*\*\[R-/.test(l));
  assert.ok(lines.length >= 40, `only ${lines.length} sources`);
  // "same page" / "same URL" points back to the source line above it, which holds the URL and date.
  const sameAsAbove = (l) => /— (?:[\w-]+, )?same (?:page|URL)\s*$/.test(l);
  const dated = (l) => /https:\/\//.test(l) && /\((?:[^)]*\d{4}-\d{2}-\d{2}[^)]*|no dates? shown)\)/.test(l);
  assert.deepEqual(lines.filter((l) => !sameAsAbove(l) && !dated(l)), []);
  assert.equal(new Set(lines.map((l) => /\[(R-[\w-]+)\]/.exec(l)[1])).size, lines.length, 'a tag is defined twice');
  assert.match(research, /read 20\d{2}-\d{2}-\d{2}/, 'the day the sources were read');
});
