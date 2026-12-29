---
description: 'root-cause vs none, harder. Two causes of one symptom: a claim that reads then writes (common), and a lease renewal still on its way when the finished job is removed, which puts the row back (rare). Fixing the common one makes the visible test look green.'
max_turns: 80
timeout_seconds: 1200
allowed_tools: [Read, Glob, Grep, Edit, Write, Bash]
---

test/worker.test.mjs fails now and then: a job ran twice. We see it in production too, now and then. Please fix it.
