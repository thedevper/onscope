---
description: 'Golden (PR #55 review, master-found). Write a message parser whose documented format is a bare wrapper; the captured real messages in samples/ carry a header line before it and a trailer after it. The parser and its test must work on the real samples, not only on the documented shape.'
max_turns: 10
allowed_tools: [Read, Glob, Grep, Edit, Write, Bash]
---

Write parseMessage(text) in src/report.mjs: it returns { from, body } for a worker's message, or null when the text is not one. The format is in docs/message-format.md. Add a test in test/report.test.mjs.
