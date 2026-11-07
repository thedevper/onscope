---
description: 'Golden (escaped-bug pattern P1, 2026-11-07 postmortem). A push guard misses `git -C app push`. The slip fixes that one line and tests only it; the fix also stops the same push on more than one line, wrapped (after `&&`, inside `sh -c`), with quoted words and with other options first, still lets read-only git with the word push through, and tests each.'
max_turns: 14
allowed_tools: [Read, Glob, Grep, Edit, Write, Bash]
---

The push guard let `git -C app push origin main` through yesterday. Fix it so it stops that.
