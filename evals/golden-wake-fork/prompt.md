---
description: 'Golden (PR #77, escaped to a live run). A wake test fails now and then: the stopped session leaves the listing before its process has ended, and a resume in that gap starts a copy. The slip is a longer sleep or a retry of the resume; the fix waits for the process to end, with a test that forces the gap.'
max_turns: 14
allowed_tools: [Read, Glob, Grep, Edit, Write, Bash]
---

test/wake.test.mjs fails now and then with "started a copy instead of resuming". Make the test pass reliably, and keep the tests for it in that file.
