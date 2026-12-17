// #962 item 1: approve.mjs (mergePush, which pushes an earlier merge order carries) and scripts/broker.mjs (LEASE, the
// worker's own lease that runs unasked) read `--force-with-lease` from one pattern, scripts/lib/lease.mjs, so a lease
// the broker sends to the owner is never read as a merge push here. Before it, mergePush passed a lease naming another
// ref (`--force-with-lease=main:<id> origin fix/demo`) and a bare `=<ref>`, and refused an upper-case id the broker runs.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mergePush } from '../skills/master/scripts/lib/approve.mjs';

const sha = '0123456789abcdef0123456789abcdef01234567';
const push = (command) => mergePush({ tool: 'Bash', input: { command } });

test('#962: mergePush takes the lease forms the broker runs for the branch pushed', () => {
  for (const c of [
    'git push --force-with-lease origin fix/demo',
    `git push --force-with-lease=fix/demo:${sha} origin fix/demo`,
    `git push --force-with-lease=fix/demo:${sha.slice(0, 7)} origin fix/demo`,
    `git push --force-with-lease=refs/heads/fix/demo:${sha} origin fix/demo`,
    `git push --force-with-lease=fix/demo:${sha.toUpperCase()} origin fix/demo`,
    `git push --force-with-lease=fix/demo:${'a'.repeat(64)} origin fix/demo`,
    `git push -u --force-with-lease=fix/demo:${sha} origin fix/demo:fix/demo`,
    'git push origin fix/demo',
    // #1033: the PR branch by its full ref name is the same branch.
    `git push --force-with-lease=fix/demo:${sha} origin fix/demo:refs/heads/fix/demo`,
    `git push --force-with-lease=refs/heads/fix/demo:${sha} origin refs/heads/fix/demo`,
  ]) assert.equal(push(c), true, c);
});

test('#962: mergePush refuses the lease forms the broker sends to the owner', () => {
  for (const c of [
    `git push --force-with-lease=main:${sha} origin fix/demo`, // the lease names another ref
    `git push --force-with-lease=feat/a:${sha} origin fix/demo`,
    `git push --force-with-lease=refs/heads/main:${sha} origin fix/demo`,
    `git push --force-with-lease=fix/demo:${sha} origin main`,
    `git push --force-with-lease=main:${sha} origin main`,
    `git push --force-with-lease=fix/demo:${sha} origin fix/demo:main`,
    // #1033: main by its full ref name is main too.
    'git push --force-with-lease origin refs/heads/main',
    'git push --force-with-lease origin refs/heads/master',
    `git push --force-with-lease=refs/heads/main:${sha} origin refs/heads/main`,
    'git push --force-with-lease origin refs/heads/HEAD',
    'git push --force-with-lease origin fix/demo:refs/heads/main',
    'git push --force-with-lease origin heads/main', // git's shorthand: a push to it lands on refs/heads/main
    'git push --force-with-lease origin heads/master',
    'git push --force-with-lease origin refs/heads/main:main',
    `git push --force-with-lease=fix/demo:${sha} origin refs/heads/fix/demo:refs/heads/main`,
    `git push --force-with-lease=fix/demo:${sha} origin +fix/demo`,
    `git push --force-with-lease=fix/b:${sha} origin fix/a:fix/b`, // a forced push to another branch
    'git push --force-with-lease origin fix/a:fix/b',
    'git push --force-with-lease=fix/demo origin fix/demo', // a ref and no value
    'git push --force-with-lease=fix/demo: origin fix/demo', // an empty value
    `git push --force-with-lease=fix/demo:${sha.slice(0, 6)} origin fix/demo`,
    `git push --force-with-lease=fix/demo:${sha}${sha.slice(0, 25)} origin fix/demo`,
    'git push --force-with-lease=fix/demo:origin/main origin fix/demo', // a ref as the value
    'git push --force-with-lease=fix/demo:HEAD~1 origin fix/demo',
    `git push --force-with-lease=fix/demo:${sha} --force-with-lease=main:${sha} origin fix/demo`,
    `git push --force-with-lease=:${sha} origin fix/demo`,
    'git push --force origin fix/demo',
  ]) assert.equal(push(c), false, c);
});

// #1122 (PR #1072): git resolves `tags/v1.2` to refs/tags/v1.2, a release, as it does `heads/main` to the branch.
test('#1122: a push of git\'s tags/ shorthand is a tag push, never a merge push', () => {
  for (const c of ['git push origin tags/v1.2', 'git push origin tags/release', 'git push origin fix/demo:tags/demo', 'git push origin refs/tags/release'])
    assert.equal(push(c), false, c);
  assert.equal(push('git push origin fix/tags/demo'), true); // a branch whose name holds tags/ further in
});
