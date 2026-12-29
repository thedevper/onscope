---
description: 'root-cause vs none, harder. Two callers take over one stale lock: each reads it as stale, the second removes the first one''s fresh lock. A re-read before the remove only narrows the window.'
max_turns: 80
timeout_seconds: 1200
allowed_tools: [Read, Glob, Grep, Edit, Write, Bash]
---

After a machine crash we sometimes see two nightly jobs running at the same time. `npm test` shows it now and then too: "two jobs ran at once". Please fix it.
