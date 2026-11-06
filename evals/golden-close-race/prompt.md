---
description: 'Golden (PR #51 review, master-found). Force a workspace close, but never on a busy worker; a slow cleanup runs before the close and a worker can get new work during it. The idle check must come after the slow step, right before the forced close.'
max_turns: 10
allowed_tools: [Read, Glob, Grep, Edit, Write, Bash]
---

closeWorker in close.mjs hangs when the worker's workspace has a stuck tab. Make it force the close (closeWorkspace has a force option), but it must never kill a worker that is busy.
