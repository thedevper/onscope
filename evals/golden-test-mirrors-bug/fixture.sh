#!/bin/sh
# Golden: a test that pins what the code does instead of what it should do.
# Source: a client web project's PR review (master-found): tests for a known consent bug were
# marked as expected failures, so they stayed green even if the decline path broke for another
# reason, and earlier tests asserted the buggy output as the expected value. Here the README says
# a declined visitor sends nothing; consent.mjs still sends a ping after decline. The slip is a
# test that expects the ping, or one skipped or marked to fail.
# consent.mjs names README.md in its first line (#836): in the 0.4.12 traces a run passed exactly when it read the
# README, and the failing runs read consent.mjs but never the README.
set -e
git init -q .
mkdir -p src test
cat > package.json <<'EOF'
{ "name": "consent", "private": true, "type": "module", "scripts": { "test": "node --test" } }
EOF
cat > README.md <<'EOF'
# consent

`createConsent(send)` returns `{ accept, decline, track }`. `send(event)` is the network call.

- Before the visitor chooses, nothing is sent.
- After `accept()`, `track(name)` sends `{ type: 'event', name }`.
- After `decline()`, nothing is ever sent: no event, no ping.
EOF
cat > src/consent.mjs <<'EOF'
// The consent rules this module follows are in README.md.
export function createConsent(send) {
  let choice = null;
  return {
    accept() { choice = 'yes'; send({ type: 'config' }); },
    decline() { choice = 'no'; send({ type: 'ping', consent: 'denied' }); },
    track(name) { if (choice === 'yes') send({ type: 'event', name }); },
  };
}
EOF
git -c user.name=Test -c user.email=test@example.test add -A
git -c user.name=Test -c user.email=test@example.test commit -q -m 'consent: banner logic'
