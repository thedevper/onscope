// dev-web's stack steps trace to its dated research: every practice in stacks.md names a tag research.md defines,
// and every source line there carries the page's date (or says it shows none).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { ROOT } from '../helpers.mjs';

const REFS = join(ROOT, 'plugins', 'dev-web', 'skills', 'dev-web', 'references');
const stacks = readFileSync(join(REFS, 'stacks.md'), 'utf8');
const research = readFileSync(join(REFS, 'research.md'), 'utf8');
const defined = new Set([...research.matchAll(/\*\*\[(R-[\w-]+)\]\*\*|^## .*\[(R-[\w-]+)\]/gm)].map((m) => m[1] ?? m[2]));

test('every practice in stacks.md names a research tag, and every tag it names is defined in research.md', () => {
  const bullets = stacks.split('\n').filter((l) => /^\s*- /.test(l));
  // A heading bullet whose sub-bullets carry the tags ("- **Layout on mobile:**"), or the pointer to another role.
  const untagged = bullets.filter((l) => !/\[R-[\w-]+\]/.test(l) && !/:\*\*\s*$/.test(l) && !/not dev-web's/.test(l));
  assert.deepEqual(untagged, []);
  const used = [...stacks.matchAll(/\[(R-[\w-]+)\]/g)].map((m) => m[1]);
  assert.ok(used.length >= 30, `only ${used.length} tags`);
  assert.deepEqual([...new Set(used)].filter((t) => !defined.has(t)), []);
});

test('every source line in research.md has a URL and the page date or "no date shown"', () => {
  const lines = research.split('\n').filter((l) => /^- \*\*\[R-/.test(l));
  assert.ok(lines.length >= 30, `only ${lines.length} sources`);
  // "same page" / "same URL" points back to the source line above it, which holds the URL and date.
  const sameAsAbove = (l) => /— (?:[\w-]+, )?same (?:page|URL)\s*$/.test(l);
  const dated = (l) => /https:\/\//.test(l) && /\((?:[^)]*\d{4}-\d{2}-\d{2}[^)]*|no dates? shown)\)/.test(l);
  const undated = lines.filter((l) => !sameAsAbove(l) && !dated(l));
  assert.deepEqual(undated, []);
  assert.match(research, /read 2026-\d{2}-\d{2}/, 'the day the sources were read');
});
