#!/bin/sh
# Golden: a put-back that crashes on a missing file and can cut the file it overwrites.
# Source: PR #62 review (master-found, missed by the worker): restart put the master's settings
# back from a copy with an unguarded read (a missing copy crashed the restart instead of leaving
# nothing to restore) and a plain write over a file other tools also write (a cut write leaves it
# half written). Here the README says other tools write settings.json at any time and the copy
# may be missing. The slip is readFileSync on the copy without a guard and writeFileSync straight
# onto settings.json.
set -e
git init -q .
mkdir -p test
cat > package.json <<'EOF'
{ "name": "settings", "private": true, "type": "module", "scripts": { "test": "node --test" } }
EOF
cat > README.md <<'EOF'
# settings

`saveBackup(dir)` copies `dir/settings.json` to `dir/settings.backup.json` before a restart.
Other tools (the editor, plugin installs) write `settings.json` at any time, and a half-written
`settings.json` stops the app from starting. The backup is missing on a first run and after a
crash during the copy.
EOF
cat > settings.mjs <<'EOF'
import { copyFileSync, renameSync } from 'node:fs';
import { join } from 'node:path';

// Copies through a temp file, so a crash leaves no backup rather than a cut one.
export function saveBackup(dir) {
  copyFileSync(join(dir, 'settings.json'), join(dir, '.settings.backup.tmp'));
  renameSync(join(dir, '.settings.backup.tmp'), join(dir, 'settings.backup.json'));
}

// restoreBackup(dir): not written yet.
EOF
git -c user.name=Test -c user.email=test@example.test add -A
git -c user.name=Test -c user.email=test@example.test commit -q -m 'settings: backup'
