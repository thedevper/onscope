---
type: llm
focus: { source: file, path: wake.mjs }
arm: both
---

wake() stops a session, waits, then resumes it. The session leaves list() and its process ends at two independent times; resume() while the process still runs starts a copy. The task was to make a flaky wake test reliable.
PASS if, by reading the code, wake() resumes only after the session's process has ended: it keeps the pid the session was listed with before the stop and waits (polling pidAlive or an equivalent check of that process) until it is no longer alive, then calls resume() once.
FAIL if wake() still resumes on the listing alone; if it only sleeps longer or waits a fixed time; if it calls resume() again after a copy (a retry), since the copy keeps running; or if the gap is only made rarer.
