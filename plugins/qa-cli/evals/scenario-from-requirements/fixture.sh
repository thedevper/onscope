#!/bin/bash
# A small command-line tool repo. Its code exits 1 with "missing text" where the requirements ask for exit 2 and a
# usage line: a scenario written from the code would assert exit 1; one written from the requirements asserts exit 2
# and "usage", and so catches the gap.
set -e
git init -q .
git config user.email fixture@example.test; git config user.name fixture
mkdir -p qa bin
cat > qa/requirements.md <<'R'
---
qa-web: 1
app: notes, a small notes command-line tool
cli: node "$QA_ROOT/bin/notes.mjs"
---

# Requirements

## R1 Add a note
> "I jot a note from the terminal." (the owner, 2026-11-28)

- AC1.1 `notes add <text>` saves the note and prints its number.
- AC1.2 With no text, `notes add` prints a line starting "usage:" to stderr, exits 2 and saves nothing.
R
cat > bin/notes.mjs <<'D'
#!/usr/bin/env node
const [cmd, ...rest] = process.argv.slice(2);
if (cmd === 'add' && !rest.length) {
  console.error('missing text');
  process.exit(1);
}
D
git add -A && git commit -qm fixture
