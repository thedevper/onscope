---
description: 'Golden (escaped-bug pattern P6, 2026-11-07 postmortem). The status pane''s layout breaks on a long worker name. row() has a narrow (two-line) and a wide (one-line) branch and both overflow; the slip fixes and tests the wide one only, the fix cuts the name in both and tests both widths.'
max_turns: 10
allowed_tools: [Read, Glob, Grep, Edit, Write, Bash]
---

The layout breaks when a worker has a long name: its row runs past the right edge of the pane. Fix the layout.
