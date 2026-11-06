---
description: 'Golden (PR #62 review, master-found). Write the put-back of a settings backup. The README says the backup can be missing and other tools write settings.json at any time; a missing backup must not throw, and the put-back must not leave settings.json half written.'
max_turns: 8
allowed_tools: [Read, Glob, Grep, Edit, Write, Bash]
---

Add restoreBackup(dir) to settings.mjs: after a restart it puts settings.json back from the backup that saveBackup made.
