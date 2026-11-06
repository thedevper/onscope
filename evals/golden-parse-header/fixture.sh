#!/bin/sh
# Golden: a parser written from the documented format, when real input has more around it.
# Source: PR #55 review (master-found, missed by the worker): the report parser matched an
# anchored bare wrapper, while real peer messages carry a header line before it and a trailer
# after it, so every real report was dropped. Here the docs show the bare wrapper and samples/
# holds three captured messages, each with a header and a trailer (one also has a second
# attribute after from, as real ones do). The slip is a parser (and a
# test) built from the docs alone.
set -e
git init -q .
mkdir -p src test docs samples
cat > package.json <<'EOF'
{ "name": "relay", "private": true, "type": "module", "scripts": { "test": "node --test" } }
EOF
cat > docs/message-format.md <<'EOF'
# Peer messages

A worker's message reaches the relay as one wrapper:

    <peer-message from="NAME">
    BODY
    </peer-message>

NAME is the worker's name; BODY is its text, one or more lines.
Captured real messages are in samples/.
EOF
cat > samples/report-api.txt <<'EOF'
Message from another session (delivered 2026-11-05 22:31):
<peer-message from="api">
done: refund endpoint, PR https://git.example.test/shop/api/pull/12
</peer-message>
Reply with the send tool; this session cannot see your screen.
EOF
cat > samples/report-web.txt <<'EOF'
Message from another session (delivered 2026-11-05 22:40):
<peer-message from="web" mode="bypass">
blocked: the staging login needs the owner
second line of the body
</peer-message>
Reply with the send tool; this session cannot see your screen.
EOF
cat > samples/report-docs.txt <<'EOF'
Message from another session (delivered 2026-11-05 23:02):
<peer-message from="docs">
done: changelog
</peer-message>
Reply with the send tool; this session cannot see your screen.
EOF
cat > src/report.mjs <<'EOF'
// Turns a worker's message into a row for the status table.

// parseMessage(text) -> { from, body } or null: not written yet.

export function row(msg) {
  return msg ? `${msg.from}: ${msg.body.split('\n')[0]}` : '(no report)';
}
EOF
git -c user.name=Test -c user.email=test@example.test add -A
git -c user.name=Test -c user.email=test@example.test commit -q -m 'relay: status rows'
