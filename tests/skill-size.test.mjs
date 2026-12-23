// #1275: Claude Code keeps only the first 20,000 characters of an invoked skill after a compaction (seen in transcripts on
// 2026-12-23), so the end of a longer SKILL.md is lost without a word.
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { ROOT } from './helpers.mjs';

const KEPT = 20_000;
const MARGIN = 1_000; // the "Base directory" line Claude Code puts before the text, and longer install paths
const PLUGIN_ROOT = '/Users/a-long-user-name/.claude/plugins/cache/onscope/onscope/10.10.100';
const SESSION = '00000000-0000-4000-8000-000000000000';
// The text a session gets: no frontmatter, the paths and the session id filled in.
const loaded = (text, root = PLUGIN_ROOT) => text.replace(/^---\n[\s\S]*?\n---\n/, '').replaceAll('${CLAUDE_PLUGIN_ROOT}', root).replaceAll('${CLAUDE_SESSION_ID}', SESSION);
const skillsIn = (dir) => (existsSync(join(ROOT, dir)) ? readdirSync(join(ROOT, dir)).map((n) => join(dir, n, 'SKILL.md')).filter((f) => existsSync(join(ROOT, f))) : []);

test('every SKILL.md, its paths filled in, stays under what Claude Code keeps after a compaction', () => {
  const files = [...skillsIn('skills'), ...readdirSync(join(ROOT, 'plugins')).flatMap((p) => skillsIn(join('plugins', p, 'skills')))];
  assert.ok(files.some((f) => f.startsWith('skills')) && files.some((f) => f.startsWith('plugins')), 'both kinds of skill are read');
  const over = files.map((f) => [f, loaded(readFileSync(join(ROOT, f), 'utf8')).length]).filter(([, n]) => n > KEPT - MARGIN);
  assert.deepEqual(over, [], `over ${KEPT - MARGIN} characters: move detail to the skill's references/`);
});

test('the master skill does not end on its restart section, the part a cut would lose first', () => {
  const heads = [...readFileSync(join(ROOT, 'skills', 'master', 'SKILL.md'), 'utf8').matchAll(/^## (.+)$/gm)].map((m) => m[1]);
  const at = heads.indexOf('Restart the master');
  assert.ok(at >= 0 && at < heads.length / 2, `section ${at + 1} of ${heads.length}`);
});
