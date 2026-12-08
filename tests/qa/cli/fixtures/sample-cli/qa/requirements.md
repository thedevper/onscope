---
qa-web: 1
app: notes, a small notes command-line tool
cli: node "$QA_ROOT/bin/notes.mjs"
---

# Requirements

## R1 Add and list notes
> "I jot a note from the terminal and see it later." (the owner, 2026-11-28)

- AC1.1 `notes add <text>` saves the note and prints its number; `notes list` shows the number and the text after.
- AC1.2 With no text, `notes add` prints a usage line to stderr, exits 2 and saves nothing.
- AC1.3 `notes list` with no notes saved prints nothing and exits 0.

## QA notes
Notes live in $XDG_DATA_HOME/notes/notes.txt.
