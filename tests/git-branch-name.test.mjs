// The git skill's "Check a name" regex must match its own naming rules: dots only inside a version. branchOk is that
// regex as code (worker.mjs uses it, reading it from SKILL.md), so the examples run through it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT } from './helpers.mjs';
import { branchOk } from '../skills/git/branch.mjs';

const md = readFileSync(join(ROOT, 'skills/git/SKILL.md'), 'utf8');

test('the branch-name regex accepts the skill\'s own examples and refuses what its rules forbid', () => {
  // Every backticked name in the skill but its one refused example (fix/a.b), so a new example is checked too; a
  // style example (fix/bug) is still a valid name.
  const examples = [...md.matchAll(/`((?:main)|(?:feat|fix|hotfix|release|chore)\/[^`\s<]+)`/g)].map((m) => m[1]).filter((x) => x !== 'fix/a.b');
  for (const ok of ['main', 'feat/inv-60-pnpm-pin', 'fix/login-redirect-loop', 'release/1.2.0', 'chore/node-20.11', 'hotfix/v2-crash', 'release/v1.2.0', 'release/1.2.0-rc.1', 'chore/node-v20.11', ...examples])
    assert.equal(branchOk(ok), true, ok);
  for (const bad of ['fix/a.b', 'feat/x.1', 'fix/1.', 'fix/-x', 'fix/x-', 'fix/x--y', 'fix/x..1', 'Fix/x', 'fix/x_y', 'feature/x', 'onscope/x', 'fix/', 'feat/bug '])
    assert.equal(branchOk(bad), false, bad);
});
