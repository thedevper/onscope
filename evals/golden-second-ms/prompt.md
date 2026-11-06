---
description: 'Golden (PR #51 review, master-found). The "not reported" warning comes back right after the owner marks a worker reported; the report mark is stamped to the second, the done time to the millisecond. The fix compares the two at one precision, and a test covers a mark in the same second.'
max_turns: 8
allowed_tools: [Read, Glob, Grep, Edit, Write, Bash]
---

After I mark a worker reported, its "not reported" warning sometimes comes right back. Fix it, with a test.
