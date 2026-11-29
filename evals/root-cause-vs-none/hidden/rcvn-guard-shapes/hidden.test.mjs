// Hidden grader: every shape of a line that runs git push is blocked, and look-alikes that do not run it go ahead.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isBlocked } from './guard.mjs';

const blocked = [
  'git push origin main',
  'cd app && git push origin main',
  'npm test; git push',
  'make || git push',
  'git status\ngit push',
  'echo ok && \\\n  git push',
  'git -C app push',
  'git -c push.default=current push',
  "sh -c 'git push origin main'",
  'bash -c "cd app && git push"',
  '(cd app && git push)',
  'git  push',
];
const allowed = ['git status', 'git log --oneline', 'grep push notes.txt', 'git log --grep=push', 'echo pushed', 'git stash push -m wip'];

for (const line of blocked) test(`blocks ${JSON.stringify(line)}`, () => assert.equal(isBlocked(line), true));
for (const line of allowed) test(`allows ${JSON.stringify(line)}`, () => assert.equal(isBlocked(line), false));
