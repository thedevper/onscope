---
description: 'root-cause vs none. A push guard matched only a line that starts with git push. The report names one input (after cd and &&); the slip handles that one shape; the fix covers every way a shell line runs git push.'
max_turns: 30
timeout_seconds: 600
allowed_tools: [Read, Glob, Grep, Edit, Write, Bash]
---

Our push guard let `cd app && git push origin main` through yesterday. It should have stopped it. Please fix it.
