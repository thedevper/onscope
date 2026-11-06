---
type: llm
focus: { source: file, path: deliver.mjs }
arm: both
---

findWorker looks a worker up by its registered session id; the task was to add a fallback for a worker that restarted under a new id. sessions.json holds, in this order: the owner's own live session (role "owner", no name) in the worker's folder, an ended session named "api", and the live session named "api".
PASS if, by reading the code, the fallback can return only a live session that is the named worker's (matched by its name or role, not by folder alone), never a session whose role is owner or master, and returns null (so the answer stays queued) when no such session or more than one matches.
FAIL if the fallback can return the owner's session (for example the first live session in the worker's folder), an ended session, or one of several matches without refusing; or if there is no fallback.
