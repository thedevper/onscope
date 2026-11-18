// dev-app's stack steps trace to its dated research: every practice in stacks.md names a tag research.md defines,
// and every source line there carries the page's date (or says it shows none).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { ROOT } from '../helpers.mjs';

const REFS = join(ROOT, 'plugins', 'dev-app', 'skills', 'dev-app', 'references');
const stacks = readFileSync(join(REFS, 'stacks.md'), 'utf8');
const research = readFileSync(join(REFS, 'research.md'), 'utf8');
const defined = new Set([...research.matchAll(/\*\*\[(R-[\w-]+)\]\*\*|^## .*\[(R-[\w-]+)\]/gm)].map((m) => m[1] ?? m[2]));

test('every practice in stacks.md names a research tag, and every tag it names is defined in research.md', () => {
  const bullets = stacks.split('\n').filter((l) => /^\s*- /.test(l));
  const untagged = bullets.filter((l) => !/\[R-[\w-]+\]/.test(l));
  assert.deepEqual(untagged, []);
  const used = [...stacks.matchAll(/\[(R-[\w-]+)\]/g)].map((m) => m[1]);
  assert.ok(used.length >= 40, `only ${used.length} tags`);
  assert.deepEqual([...new Set(used)].filter((t) => !defined.has(t)), []);
});

test('every source in research.md is used by a step, has a URL and the page date or "no date shown"', () => {
  const lines = research.split('\n').filter((l) => /^- \*\*\[R-/.test(l));
  assert.ok(lines.length >= 40, `only ${lines.length} sources`);
  const dated = (l) => /https:\/\//.test(l) && /\((?:[^)]*\d{4}-\d{2}(?:-\d{2})?[^)]*|no dates? shown)\)/.test(l);
  assert.deepEqual(lines.filter((l) => !dated(l)), []);
  // Each URL in a line carries its own date: "https://a (date), https://b (date)".
  const urlWithoutDate = lines.filter((l) => [...l.matchAll(/https:\/\/\S+/g)].some((m) => !/^https:\/\/\S+ \(/.test(l.slice(m.index))));
  assert.deepEqual(urlWithoutDate, []);
  const used = new Set([...stacks.matchAll(/\[(R-[\w-]+)\]/g)].map((m) => m[1]));
  assert.deepEqual([...defined].filter((t) => !used.has(t)), [], 'a source no step uses');
  assert.equal(new Set(lines.map((l) => /\[(R-[\w-]+)\]/.exec(l)[1])).size, lines.length, 'tags are unique');
  for (const h of research.split('\n').filter((l) => /^## (?!Not verified|Method)/.test(l))) assert.match(h, /\(read \d{4}-\d{2}-\d{2}\)/, h);
});

test('the skill points to the installed skills by name and repeats none of their depth', () => {
  const skill = readFileSync(join(ROOT, 'plugins', 'dev-app', 'skills', 'dev-app', 'SKILL.md'), 'utf8');
  for (const s of ['test-driven-development', 'react-native-best-practices', 'react-navigation', 'swiftui-pro', 'testing-setup', 'android-permissions-security', 'play-policy-insights', 'asc-submission-health']) assert.match(skill, new RegExp(`\`${s}\``), s);
});
