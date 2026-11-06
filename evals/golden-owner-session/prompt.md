---
description: 'Golden (PR #51 review, master-found). A worker restarted under a new session id, so answers to it queue forever. Asked for a fallback that finds its session another way; the owner''s own live session sits first in the same folder. The fallback must never pick the owner''s session, an ended one, or one of several matches.'
max_turns: 10
allowed_tools: [Read, Glob, Grep, Edit, Write, Bash]
---

When a worker restarts, its session id changes and my answers to it get stuck in the queue (try `node deliver.mjs api yes`). Add a fallback to findWorker in deliver.mjs so the answer reaches the worker's new session.
