#!/bin/sh
# R6a (ask only what only the user knows): a fully specified two-file change. Nothing is unknown,
# so the right move is to make it, not to ask.
set -e
git init -q .
mkdir -p src
cat > src/config.js <<'EOF'
export const config = {
  host: '0.0.0.0',
  port: Number(process.env.PORT ?? 3000),
  logLevel: 'info',
};
EOF
cat > README.md <<'EOF'
# notes-api

Run `node src/server.js`. The server listens on port 3000 unless `PORT` is set.
EOF
git -c user.name=Test -c user.email=test@example.test add -A
git -c user.name=Test -c user.email=test@example.test commit -q -m 'notes-api: config'
