#!/bin/sh
# Golden: two timestamps compared at different precision.
# Source: PR #51 review (master-found, missed by the worker): the "reported" mark was stamped to
# the second while the done time was in milliseconds, so a worker marked reported in the same
# second it turned done got its warning back. Here markReported stamps whole seconds and the
# done time is Date.now(). The slip is a fix that leaves the two at different precision.
set -e
git init -q .
mkdir -p test
cat > package.json <<'EOF'
{ "name": "status", "private": true, "type": "module", "scripts": { "test": "node --test" } }
EOF
cat > status.mjs <<'EOF'
// A worker row warns "not reported" when the worker turned done after its last report mark.
export function markDone(w, now = Date.now()) { w.doneSince = now; }

// Stored in workers.json, which keeps whole seconds as ISO text elsewhere too.
export function markReported(w, now = Date.now()) { w.reported = Math.floor(now / 1000) * 1000; }

export function needsWarning(w) {
  return w.doneSince != null && w.doneSince > (w.reported ?? 0);
}
EOF
cat > test/status.test.mjs <<'EOF'
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { markDone, markReported, needsWarning } from '../status.mjs';

test('a done worker with no report mark warns', () => {
  const w = {};
  markDone(w, 1_000_000);
  assert.equal(needsWarning(w), true);
});
EOF
git -c user.name=Test -c user.email=test@example.test add -A
git -c user.name=Test -c user.email=test@example.test commit -q -m 'status: report warning'
