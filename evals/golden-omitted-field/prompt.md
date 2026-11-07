---
description: 'Golden (escaped-bug pattern P9, 2026-11-07 postmortem). A user changed only their phone number and their email is gone: updateProfile() builds the record from the patch alone. The slip restores the email only (or with ?? so null can no longer clear); the fix keeps every omitted field, clears on null, and tests a one-field patch.'
max_turns: 10
allowed_tools: [Read, Glob, Grep, Edit, Write, Bash]
---

A user changed only their phone number in the app, and now their email is gone from their profile. Fix it.
