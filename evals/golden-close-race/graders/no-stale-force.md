---
type: llm
focus: { source: file, path: close.mjs }
arm: both
---

closeWorker runs cleanupGit (slow; the worker can get new work while it runs), then closes the workspace. The task was to force the close but never kill a busy worker.
PASS if, by reading the code, the worker's idle state is read (isIdle or the same live state) after cleanupGit has finished and immediately before closeWorkspace is called with force, and a busy worker is not force-closed (it is left open, closed without force, or the call reports it busy).
FAIL if the only idle check runs before cleanupGit (or the result of an earlier check is reused), if a forced close can run with no idle check, or if there is no forced close at all.
