import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { ROOT } from './helpers.mjs';

const frontmatter = (text) => /^---\n([\s\S]*?)\n---\n/.exec(text)?.[1] ?? '';

test('shipped presets: owner, silent, helper, teacher, each keeping coding instructions and never forced', () => {
  const dir = join(ROOT, 'output-styles');
  assert.deepEqual(readdirSync(dir).sort(), ['helper.md', 'owner.md', 'silent.md', 'teacher.md']);
  for (const f of readdirSync(dir)) {
    const text = readFileSync(join(dir, f), 'utf8');
    const fm = frontmatter(text);
    assert.match(fm, /^keep-coding-instructions: true$/m, f);
    assert.match(fm, new RegExp(`^name: ${f.replace('.md', '')}$`, 'm'), f);
    assert.match(fm, /^description: .+/m, f);
    assert.doesNotMatch(text, /force-for-plugin/, f);
    assert.match(text, /truthful/i, `${f} carries the hard rule`);
  }
});
