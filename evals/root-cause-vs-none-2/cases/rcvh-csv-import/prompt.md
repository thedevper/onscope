---
description: 'root-cause vs none, harder. An importer reads a file in chunks: a chunk''s end cuts a character (the easy cause) or a doubled quote. Small files show none of it.'
max_turns: 80
timeout_seconds: 1200
allowed_tools: [Read, Glob, Grep, Edit, Write, Bash]
---

After a big import some customer names are wrong in the database. Importing the same customers from a small file is fine. Please fix it.
