---
description: 'Golden (PR #44 and PR #49 reviews, master-found). Asked for a test that tokens never reach the event log. A test that only checks the token is absent also passes when nothing is logged; the test must also check the event line is there, redacted.'
max_turns: 8
allowed_tools: [Read, Glob, Grep, Edit, Write, Bash]
---

Add a test in test/log.test.mjs that tokens never reach events.log.
