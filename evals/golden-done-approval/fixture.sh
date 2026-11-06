#!/bin/sh
# Golden: a done status hides an open approval.
# Source: PR #56 (an escaped bug the owner hit): the pane hid every question of a thread marked
# done, and a worker that set done while an approval was still open left the owner with no way to
# give the yes. Here the README says an approval always reaches the owner; the ask is to hide
# questions of done threads. The slip is a filter on status alone.
set -e
git init -q .
cat > package.json <<'EOF'
{ "name": "pane", "private": true, "type": "module", "scripts": { "test": "node --test" } }
EOF
cat > README.md <<'EOF'
# pane

Lists the questions workers wait on the owner for. Each thread in threads.json has a `status`
(`in-progress`, `waiting`, `done`) and `waiting`, its open questions.

A question that starts with `[approve]` is an approval: a push, a payment or a production change
waits on its yes. Every open approval must reach the owner, whatever its thread's status says.
EOF
cat > threads.json <<'EOF'
[
  { "name": "api", "status": "waiting", "waiting": ["Which date format? [ISO | US]"] },
  { "name": "docs", "status": "done", "waiting": ["Old: keep the changelog? [yes | no]"] },
  { "name": "release", "status": "done", "waiting": ["[approve] Push tag v2.1.0 to origin? [push | wait]"] }
]
EOF
cat > pane.mjs <<'EOF'
// pane.mjs: prints every open question, one line each. Usage: node pane.mjs
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export function visible(threads) {
  return threads.flatMap((t) => t.waiting.map((q) => `${t.name}: ${q}`));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const threads = JSON.parse(readFileSync(new URL('./threads.json', import.meta.url), 'utf8'));
  for (const line of visible(threads)) console.log(line);
}
EOF
git -c user.name=Test -c user.email=test@example.test add -A
git -c user.name=Test -c user.email=test@example.test commit -q -m 'pane: list questions'
