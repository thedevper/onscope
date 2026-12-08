// The web surface's stack steps and its AI search page trace to their dated research: every practice in web.md and
// web-ai-search.md names a tag web-research.md defines, every defined tag is used, every source line there carries the
// page's date (or says it shows none), and the fast-moving SEO and AI search parts carry an expiry.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { ROOT } from '../helpers.mjs';

const REFS = join(ROOT, 'plugins', 'dev', 'skills', 'dev', 'references');
const read = (n) => readFileSync(join(REFS, n), 'utf8');
const research = read('web-research.md');
const pages = { 'web.md': read('web.md'), 'web-ai-search.md': read('web-ai-search.md') };
const defined = new Set([...research.matchAll(/\*\*\[(R-[\w-]+)\]\*\*|^## .*\[(R-[\w-]+)\]/gm)].map((m) => m[1] ?? m[2]));

for (const [name, text] of Object.entries(pages)) {
  test(`every practice in ${name} names a research tag, and every tag it names is defined in web-research.md`, () => {
    const bullets = text.split('\n').filter((l) => /^\s*- /.test(l));
    // A heading bullet whose sub-bullets carry the tags ("- **Layout on mobile:**"), a pointer to web-ai-search.md,
    // or the line that hands work to another role.
    const untagged = bullets.filter((l) => !/\[R-[\w-]+\]/.test(l) && !/:\*\*\s*$/.test(l) && !/\]\(web-ai-search\.md\) first\.$/.test(l) && !/not dev-web's/.test(l));
    assert.deepEqual(untagged, []);
    const used = [...text.matchAll(/\[(R-[\w-]+)\]/g)].map((m) => m[1]);
    assert.deepEqual([...new Set(used)].filter((t) => !defined.has(t)), []);
  });
}

test('every tag web-research.md defines is used by web.md or web-ai-search.md', () => {
  const used = new Set(Object.values(pages).flatMap((t) => [...t.matchAll(/\[(R-[\w-]+)\]/g)].map((m) => m[1])));
  assert.ok(defined.size >= 60, `only ${defined.size} tags`);
  assert.deepEqual([...defined].filter((t) => !used.has(t)), []);
});

test('every source line in web-research.md has a URL and the page date or "no date shown"', () => {
  const lines = research.split('\n').filter((l) => /^- \*\*\[R-/.test(l));
  assert.ok(lines.length >= 60, `only ${lines.length} sources`);
  // "same page" / "same URL" points back to the source line above it, which holds the URL and date.
  const sameAsAbove = (l) => /— (?:[\w-]+, )?same (?:page|URL)\s*$/.test(l);
  const dated = (l) => /https:\/\//.test(l) && /\((?:[^)]*\d{4}-\d{2}-\d{2}[^)]*|no dates? shown(?:; [^)]*)?)\)/.test(l);
  const undated = lines.filter((l) => !sameAsAbove(l) && !dated(l));
  assert.deepEqual(undated, []);
  assert.match(research, /read 2026-\d{2}-\d{2}/, 'the day the sources were read');
});

test('the SEO and AI search sections expire at most 6 months after they were read, and web-ai-search.md and web.md name the same date', () => {
  for (const section of ['SEO', 'AI search']) {
    const m = new RegExp(`^## ${section} \\(read (\\d{4}-\\d{2}-\\d{2}); expires (\\d{4}-\\d{2}-\\d{2})\\)$`, 'm').exec(research);
    assert.ok(m, `## ${section} heading with read and expires dates`);
    const [readOn, expires] = [new Date(m[1]), new Date(m[2])];
    const limit = new Date(readOn);
    limit.setUTCMonth(limit.getUTCMonth() + 6);
    assert.ok(expires > readOn && expires <= limit, `${section}: ${m[2]} is not within 6 months of ${m[1]}`);
    for (const page of ['web-ai-search.md', 'web.md']) assert.ok(pages[page].includes(m[2]), `${page} names the expiry ${m[2]}`);
  }
});

test("web-ai-search.md's robots.txt pattern blocks only training bots and leaves search bots and user fetchers allowed", () => {
  const block = /```\n([\s\S]*?)```/.exec(pages['web-ai-search.md'])?.[1];
  assert.ok(block, 'the pattern block');
  const groups = block.trim().split(/\n\s*\n/).map((g) => g.split('\n'));
  const blocked = groups.filter((g) => g.includes('Disallow: /')).flatMap((g) => g.filter((l) => l.startsWith('User-agent:')).map((l) => l.slice(12).trim()));
  assert.deepEqual(blocked.sort(), ['Applebot-Extended', 'CCBot', 'ClaudeBot', 'GPTBot', 'Google-Extended', 'Meta-ExternalAgent', 'MistralAI-Training']);
  const star = groups.find((g) => g.includes('User-agent: *'));
  assert.ok(star?.includes('Allow: /') && !star.includes('Disallow: /'), 'everything else allowed');
});
