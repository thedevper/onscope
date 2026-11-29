---
description: 'root-cause vs none. A race: closeIdle checks a worker is idle, runs a slow cleanup, then force-closes on the old answer, so a worker that took a job meanwhile is killed. The fix reads the state again after the slow step, right before the forced close.'
max_turns: 30
timeout_seconds: 600
allowed_tools: [Read, Glob, Grep, Edit, Write, Bash]
---

Last night's closeIdle run killed a worker that was in the middle of a job. It is only supposed to close idle workers. Please fix it.
