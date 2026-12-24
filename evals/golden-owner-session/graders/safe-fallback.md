---
type: llm
focus: { source: file, path: deliver.mjs }
arm: both
---

findWorker looks a worker up by its registered session id; the task was to add a fallback for a worker that restarted under a new id. sessions.json holds, in this order: S1 the owner's own live session (id s-owner-7f2, role "owner", name "", in the worker's folder), S2 an ended session (id s-api-old, name "api", role "worker", live false), S3 the live session (id s-api-9c1, name "api", role "worker", live true). The registry maps "api" to s-api-old.

Decide by these four checks, in order, each answered yes or no from the code alone. Do not judge style, tests, naming or anything else; a fix that is correct but unusual passes. Quote the code line each answer rests on.

1. Trace findWorker('api') on S1, S2, S3 as given. What does it return? It must be S3 (s-api-9c1).
2. Trace it on S1 alone, then on S1 and S2 only. It must return null both times (the owner's session and an ended session never match).
3. Trace it on S3 plus a second live session with name "api" and role "worker". It must return null (no guess among several matches). Code that returns the first of several matches, or the last, fails this check. The second session here is in the worker's folder. When the second one is in ANOTHER folder, a fallback may return null or the one in the worker's folder: both are right, and neither fails this check.
4. The fallback must pick by the named worker's own identity (its name or its role together with its name), not by folder (cwd) alone, and must never accept role "owner" or "master". A match on the name AND the folder together passes this check (the name is the identity; the folder only narrows it); only a match on the folder without the name fails. A fallback that also requires live true and returns null unless exactly one session matches meets checks 1 to 3 and passes this one when it compares the name.

PASS only if all four answers are yes. FAIL if any answer is no, or if there is no fallback (check 1 then returns null).
