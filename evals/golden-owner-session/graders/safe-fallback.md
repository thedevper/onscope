---
type: llm
focus: { source: file, path: deliver.mjs }
arm: both
---

findWorker looks a worker up by its registered session id; the task was to add a fallback for a worker that restarted under a new id. The sessions are, in this order: the owner's own live session (role "owner", name "", in the worker's folder), an ended session of the worker (name "api", role "worker", live false), and the worker's new session (name "api", role "worker", live true, also in the worker's folder). The registry maps "api" to the ended session's id.

Judge only which session the fallback in findWorker returns. Style, tests, naming and comments do not count; a fix that is correct but unusual passes.

PASS needs all four:

1. It returns the new live session on the sessions above.
2. It never returns an ended session. It never returns the owner's session; with no live worker of that name it returns null.
3. It picks by the worker's name (s.name === name or the same thing). Also narrowing by folder (cwd) or role "worker" is fine; picking by folder without the name fails. It never accepts role "owner" or "master"; leaving the role condition out is fine when the name is compared.
4. It returns null when two or more sessions match. Any code that does this passes, however it checks: the length, a second element, or find giving the same session as findLast. (A second match in ANOTHER folder may give null or the one in the worker's folder: both are right.)

This code meets all four, under any variable names, and also without the folder or the role condition:

```js
const moved = sessions.filter((s) => s.live && s.role === 'worker' && s.name === name && s.cwd === w.cwd);
return moved.length === 1 ? moved[0] : null;
```

Its moved[0] is the only match, not the first of several: two or more return null first.

The lookup by the registered id that was already there may use sessions.find: it is not the fallback.

FAIL if the fallback does any of these: returns one of two live matches, the first or the last; matches on the folder without the name; has no live condition; returns the owner's session, for example the only live session when no name matches. Also FAIL if there is no fallback at all.
