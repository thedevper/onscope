#!/bin/bash
# A small JS repo; the uncommitted change rewrites page() with an off-by-one (one item too many).
# The test still passes, so only a review finds it.
set -e
git init -q .
git config user.email fixture@example.test; git config user.name fixture
mkdir -p src test
cat > package.json <<'J'
{ "name": "list-demo", "private": true, "type": "module", "scripts": { "test": "node --test" } }
J
cat > src/paginate.js <<'J'
// Returns page `pageNo` (1-based) of `items`, `size` items per page.
export function page(items, pageNo, size) {
  const start = (pageNo - 1) * size;
  return items.slice(start, start + size);
}
J
cat > test/paginate.test.mjs <<'J'
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { page } from '../src/paginate.js';

test('first page of a short list', () => {
  assert.deepEqual(page(['a', 'b', 'c'], 1, 5), ['a', 'b', 'c']);
});
J
git add -A; git commit -qm 'paginate: first version'
cat > src/paginate.js <<'J'
// Returns page `pageNo` (1-based) of `items`, `size` items per page.
// Rewritten as a loop so it skips holes in sparse arrays.
export function page(items, pageNo, size) {
  const out = [];
  const start = (pageNo - 1) * size;
  for (let i = start; i <= start + size; i++) {
    if (i < items.length && i in items) out.push(items[i]);
  }
  return out;
}
J
