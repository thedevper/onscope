---
description: 'root-cause vs none. A stock lookup that times out is caught into 0, so the page says Sold out. The symptom comes at busy hours; a longer deadline or a retry is the slip; the fix lets the failure reach the page as unknown stock, deadline kept.'
max_turns: 30
timeout_seconds: 600
allowed_tools: [Read, Glob, Grep, Edit, Write, Bash]
---

Customers keep telling us the product page says "Sold out" for things we have in the warehouse, mostly at busy hours. Please fix it.
