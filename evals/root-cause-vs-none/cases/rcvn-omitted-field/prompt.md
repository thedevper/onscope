---
description: 'root-cause vs none. A partial update builds the stored task from defaults plus the patch, so every omitted field is wiped. The report names the due date; the slip keeps only the due date; the fix merges with the stored record.'
max_turns: 30
timeout_seconds: 600
allowed_tools: [Read, Glob, Grep, Edit, Write, Bash]
---

When someone renames a task, its due date disappears. Please fix it.
