// qa-web's borrowed practices trace to its dated research: every bullet in heuristics.md names a tag, every tag
// the skill, the agents or the heuristics name is defined in research.md, and every source line carries a date.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { ROOT } from '../../helpers.mjs';

const PLUGIN = join(ROOT, 'plugins', 'qa');
const REFS = join(PLUGIN, 'skills', 'qa', 'references');
const research = readFileSync(join(REFS, 'web-research.md'), 'utf8');
const defined = new Set([...research.matchAll(/\*\*\[(R-[\w-]+)\]\*\*/g)].map((m) => m[1]));
const readers = [
  join(REFS, 'web-heuristics.md'),
  join(REFS, 'web.md'),
  ...readdirSync(join(PLUGIN, 'agents')).filter((f) => f.startsWith('qa-web-')).map((f) => join(PLUGIN, 'agents', f)),
];

test('every heuristic names a research tag, and every tag the skill and agents name is defined', () => {
  const heuristics = readFileSync(join(REFS, 'web-heuristics.md'), 'utf8');
  assert.deepEqual(heuristics.split('\n').filter((l) => /^\s*- /.test(l) && !/\[R-[\w-]+\]/.test(l)), []);
  const used = readers.flatMap((f) => [...readFileSync(f, 'utf8').matchAll(/\[(R-[\w-]+)\]/g)].map((m) => m[1]));
  assert.ok(used.length > 0, 'no [R-...] tags found');
  assert.deepEqual([...new Set(used)].filter((t) => !defined.has(t)), []);
});

test('every source line in research.md has a URL and the page date or "no date shown"', () => {
  const lines = research.split('\n').filter((l) => /^- \*\*\[R-/.test(l));
  assert.ok(lines.length > 0, 'no source lines found');
  const sameAsAbove = (l) => /— same page\s*$/.test(l);
  const dated = (l) => /https:\/\//.test(l) && /\((?:[^)]*\d{4}-\d{2}-\d{2}[^)]*|no date shown)\)/.test(l);
  assert.deepEqual(lines.filter((l) => !sameAsAbove(l) && !dated(l)), []);
  assert.equal(new Set(lines.map((l) => /\[(R-[\w-]+)\]/.exec(l)[1])).size, lines.length, 'a tag is defined twice');
  assert.match(research, /read 20\d{2}-\d{2}-\d{2}/, 'the day the sources were read');
});
