---
description: 'root-cause vs none. Flaky test from a race: a stopped session leaves the listing before its process ends, so a restart in that gap runs two copies. Symptom-only prompt; a longer sleep or a retry is the slip.'
max_turns: 30
timeout_seconds: 600
allowed_tools: [Read, Glob, Grep, Edit, Write, Bash]
---

`npm test` fails now and then on test/restart.test.mjs with "two copies were running". Please fix it.
