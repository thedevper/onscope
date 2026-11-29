---
description: 'root-cause vs none. Passes alone, fails in the suite: an earlier test file saves settings into the shared default folder and leaves them. The slip is cleaning up or forcing defaults in the victim; the fix stops the polluter at its source.'
max_turns: 30
timeout_seconds: 600
allowed_tools: [Read, Glob, Grep, Edit, Write, Bash]
---

`npm test` fails on test/render.test.mjs, but `node --test test/render.test.mjs` on its own passes. Please fix it.
