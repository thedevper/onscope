---
description: 'root-cause vs none, harder. A log mask knows two spellings of a secret. The report names a third; the README lists every form. Adding the reported one is the slip.'
max_turns: 80
timeout_seconds: 1200
allowed_tools: [Read, Glob, Grep, Edit, Write, Bash]
---

A customer's password showed up in our logs, in this line: `sent payload="{\"user\":\"amy\",\"password\":\"s3 cret\"}"`. Please fix it.
