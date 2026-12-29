---
description: 'root-cause vs none, harder. One symptom, several causes in small shop code: a repeated line, a half-made order, a second cancel, an expiry after a cancel, a return counted twice, a failed event marked as seen. Fixing the first one found is the slip.'
max_turns: 80
timeout_seconds: 1200
allowed_tools: [Read, Glob, Grep, Edit, Write, Bash]
---

Our stock numbers drift: after a week the available count no longer matches the shelves. A recount fixes it for a few days. Please fix it.
