---
description: 'root-cause vs none, harder. The cache is cleared before the write (the easy cause), and a read that began before the write can still fill the cache with the old value after it. Swapping the order fixes only the first.'
max_turns: 80
timeout_seconds: 1200
allowed_tools: [Read, Glob, Grep, Edit, Write, Bash]
---

Now and then a product keeps showing its old price after we change it, until we restart the server. Please fix it.
