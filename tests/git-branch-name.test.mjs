// The git skill's "Check a name" regex must match its own naming rules: dots only inside a version.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT } from './helpers.mjs';

const md = readFileSync(join(ROOT, 'skills/git/SKILL.md'), 'utf8');
const src = /## Check a name\s+`([^`]+)`/.exec(md)?.[1];

test('the branch-name regex accepts the skill\'s own examples and refuses what its rules forbid', () => {
  assert.ok(src, 'regex found under "Check a name"');
  const re = new RegExp(src);
  for (const ok of ['main', 'feat/inv-60-pnpm-pin', 'fix/login-redirect-loop', 'release/1.2.0', 'chore/node-20.11', 'hotfix/v2-crash', 'release/v1.2.0', 'release/1.2.0-rc.1', 'chore/node-v20.11'])
    assert.match(ok, re, ok);
  for (const bad of ['fix/a.b', 'feat/x.1', 'fix/1.', 'fix/-x', 'fix/x-', 'fix/x--y', 'fix/x..1', 'Fix/x', 'fix/x_y', 'feature/x', 'onscope/x', 'fix/'])
    assert.doesNotMatch(bad, re, bad);
});
