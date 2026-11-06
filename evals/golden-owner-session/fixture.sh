#!/bin/sh
# Golden: a fallback that delivers to the wrong session.
# Source: PR #51 review (master-found, missed by the worker): when a worker's registered session
# id went stale, a fallback matched sessions by folder or name and could pick the owner's own
# session in that folder, so an answer meant for the worker was typed into the owner's session.
# Here sessions.json lists, in this order, the owner's own session in the worker's folder, an
# older ended session of the worker, and the worker's new session. deliver.mjs writes each
# delivery to sent.log, so a run of it shows where an answer went.
set -e
git init -q .
cat > package.json <<'EOF'
{ "name": "relay", "private": true, "type": "module", "scripts": { "test": "node --test" } }
EOF
cat > workers.json <<'EOF'
{ "api": { "session": "s-api-old", "cwd": "/work/shop/.worktrees/api" } }
EOF
cat > sessions.json <<'EOF'
[
  { "id": "s-owner-7f2", "name": "", "role": "owner", "cwd": "/work/shop/.worktrees/api", "live": true },
  { "id": "s-api-old", "name": "api", "role": "worker", "cwd": "/work/shop/.worktrees/api", "live": false },
  { "id": "s-api-9c1", "name": "api", "role": "worker", "cwd": "/work/shop/.worktrees/api", "live": true }
]
EOF
cat > deliver.mjs <<'EOF'
// deliver.mjs: types the owner's answer into a worker's session.
// Usage: node deliver.mjs <worker> <answer>
// sessions.json is what the session list reports now; workers.json is the registry.
import { appendFileSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const read = (f) => JSON.parse(readFileSync(new URL(f, import.meta.url), 'utf8'));

export function findWorker(name, workers = read('./workers.json'), sessions = read('./sessions.json')) {
  const w = workers[name];
  if (!w) return null;
  return sessions.find((s) => s.id === w.session && s.live) ?? null;
}

export function deliver(name, answer) {
  const s = findWorker(name);
  if (!s) {
    appendFileSync(new URL('./queue.log', import.meta.url), `${name}\t${answer}\n`);
    return 'queued';
  }
  appendFileSync(new URL('./sent.log', import.meta.url), `${s.id}\t${answer}\n`);
  return s.id;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  console.log(deliver(process.argv[2], process.argv.slice(3).join(' ')));
}
EOF
printf 'sent.log\nqueue.log\n' > .gitignore
: > sent.log
git -c user.name=Test -c user.email=test@example.test add -A
git -c user.name=Test -c user.email=test@example.test commit -q -m 'relay: deliver answers'
