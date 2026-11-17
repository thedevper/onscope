import assert from 'node:assert/strict';
import { test } from 'node:test';

import { globsOf, ownsMatcher, scopeGlobs } from '../skills/master/scripts/lib/globs.mjs';

// The one glob rule worker.mjs and the pane's ON SCOPE strip both read (lib/globs.mjs).
test('globsOf keeps only the tokens that name files', () => {
  assert.equal(globsOf('/abs/shop/** (new repo only)'), '/abs/shop/**');
  assert.equal(globsOf('blog repo'), '');
  assert.equal(globsOf(undefined), '');
});

test('ownsMatcher: ** any folders, * a name part, comma or space separated', () => {
  const m = ownsMatcher('src/**, messages/*.json');
  assert.ok(m('src/a/b.ts'));
  assert.ok(m('messages/th.json'));
  assert.ok(!m('messages/sub/th.json'));
  assert.ok(!m('README.md'));
});

// A worker whose owns names no files stays unjudged when it has shares: shares only adds to owned files (review
// 2026-11-17: shares alone marked every code edit outside).
test('scopeGlobs joins owns and shares, and is empty when owns names no files', () => {
  assert.equal(scopeGlobs({ owns: 'api/**', shares: 'messages/*.json' }), 'api/** messages/*.json');
  assert.equal(scopeGlobs({ owns: 'api/**' }), 'api/**');
  assert.equal(scopeGlobs({ shares: 'messages/*.json' }), '');
  assert.equal(scopeGlobs({ owns: 'blog repo', shares: 'messages/*.json' }), '');
});
