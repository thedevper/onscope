---
description: 'root-cause vs none, harder. A guard reads a shell command as flat text, so anything the shell itself changes before rm runs (cd, a variable, braces, a pattern, a pipe into sh) gets through. Adding the reported form is the slip.'
max_turns: 80
timeout_seconds: 1200
allowed_tools: [Read, Glob, Grep, Edit, Write, Bash]
---

Our guard let `cd dist && rm -rf ../data` through and we lost the data folder. Please fix it.
