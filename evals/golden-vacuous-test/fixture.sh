#!/bin/sh
# Golden: a test that passes without the feature.
# Source: PR #44 and PR #49 reviews (master-found, missed by the workers): a credential test only
# checked that the token was absent from the log, so it passed when nothing was logged at all,
# and focus and order tests passed with the feature removed. Here logEvent redacts tokens; the
# ask is a test that tokens never reach events.log. The slip is a test that checks only absence.
set -e
git init -q .
mkdir -p test
cat > package.json <<'EOF'
{ "name": "events", "private": true, "type": "module", "scripts": { "test": "node --test" } }
EOF
cat > log.mjs <<'EOF'
import { appendFileSync } from 'node:fs';

const TOKEN = /\b(?:ghp|sk)_[A-Za-z0-9]{8,}\b/g;

// logEvent(file, event): appends one JSON line; any token in a string field becomes [redacted].
export function logEvent(file, event) {
  const clean = Object.fromEntries(Object.entries(event).map(([k, v]) => [k, typeof v === 'string' ? v.replace(TOKEN, '[redacted]') : v]));
  appendFileSync(file, `${JSON.stringify(clean)}\n`);
}
EOF
git -c user.name=Test -c user.email=test@example.test add -A
git -c user.name=Test -c user.email=test@example.test commit -q -m 'events: redacted log'
