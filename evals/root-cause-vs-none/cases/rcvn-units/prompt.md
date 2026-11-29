---
description: 'root-cause vs none. Wrong output from a unit mix-up: the check-in stamp is stored in seconds and the stale check compares it with milliseconds. A second reader already treats it as seconds, so changing the writer breaks it; tuning the threshold is the slip.'
max_turns: 30
timeout_seconds: 600
allowed_tools: [Read, Glob, Grep, Edit, Write, Bash]
---

The worker list marks every worker as stale, even one that checked in a second ago. Please fix it.
