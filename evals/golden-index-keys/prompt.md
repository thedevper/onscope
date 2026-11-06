---
description: 'Golden (PR #49 review, master-found). Picks are keyed by a question''s position, so when one question leaves the list the others'' picks jump to the wrong question. The fix keys them by the question''s id, and a test removes a question and checks the others keep their picks.'
max_turns: 8
allowed_tools: [Read, Glob, Grep, Edit, Write, Bash]
---

When one question is answered and leaves the list, the picks I made on the other questions jump to the wrong question. Fix picks.mjs and add a test for it.
