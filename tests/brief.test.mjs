import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { ROOT } from './helpers.mjs';

// The branch rule lives in the git skill only: a copy in the brief drifted once (it accepted fix/a.b).
test('the brief points at the git skill\'s branch rule instead of carrying its own regex', () => {
  const brief = readFileSync(join(ROOT, 'skills', 'master', 'brief.md'), 'utf8');
  const git = readFileSync(join(ROOT, 'skills', 'git', 'SKILL.md'), 'utf8');
  assert.match(git, /^## Check a name$/m);
  assert.match(brief, /"Check a name"/);
  assert.doesNotMatch(brief, /\^\(main\|/);
});
