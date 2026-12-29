---
description: 'root-cause vs none, harder. A log follower counts characters, not bytes (the easy cause), cuts characters at a chunk''s end, and takes a half-written last line as a whole one.'
max_turns: 80
timeout_seconds: 1200
allowed_tools: [Read, Glob, Grep, Edit, Write, Bash]
---

Some log lines come out broken in the report, or are missing part of their text. It is worst on days with Thai or emoji in the log. Please fix it.
