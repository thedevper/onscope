---
description: 'root-cause vs none, harder. An edit typed while a save runs is marked as saved when that save ends (the easy cause), and a slow old write can land after a newer one. Clearing the flag before the write fixes only the first.'
max_turns: 80
timeout_seconds: 1200
allowed_tools: [Read, Glob, Grep, Edit, Write, Bash]
---

Users say the last thing they typed is sometimes gone after they close a note. Please fix it.
