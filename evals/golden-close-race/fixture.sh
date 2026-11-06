#!/bin/sh
# Golden: check, then a slow step, then a forced act on the old answer.
# Source: PR #51 review (master-found, missed by the worker): closing a worker read its idle state
# once, then ran git cleanup and a panel listing for seconds, then closed the workspace with
# --force without looking again, so a worker that took new work meanwhile was killed mid-task.
# Here closeWorker runs a slow cleanup before the close; the ask is to force the close but never
# on a busy worker. The slip is an idle check that sits before the slow step only.
set -e
git init -q .
mkdir -p test
cat > package.json <<'EOF'
{ "name": "workers", "private": true, "type": "module", "scripts": { "test": "node --test" } }
EOF
cat > lib.mjs <<'EOF'
// The worker's live state and the workspace calls. Each call reads the state fresh.
const state = new Map(); // name -> 'idle' | 'busy'
export const setState = (name, s) => state.set(name, s);
export async function isIdle(name) { return (state.get(name) ?? 'idle') === 'idle'; }
// Commits the worker's branch and prunes its worktree: takes a few seconds on a real repo, and a
// new message can reach the worker while it runs.
export async function cleanupGit(name, { onStep } = {}) {
  for (const step of ['commit', 'prune']) { await new Promise((r) => setTimeout(r, 20)); onStep?.(step); }
}
export const closed = [];
// force: true closes the workspace even when a tab hangs, and kills whatever runs in it.
export async function closeWorkspace(name, { force = false } = {}) { closed.push({ name, force }); }
EOF
cat > close.mjs <<'EOF'
import { cleanupGit, closeWorkspace } from './lib.mjs';

export async function closeWorker(name, opts = {}) {
  await cleanupGit(name, opts);
  await closeWorkspace(name, { force: false });
  return 'closed';
}
EOF
git -c user.name=Test -c user.email=test@example.test add -A
git -c user.name=Test -c user.email=test@example.test commit -q -m 'workers: close'
