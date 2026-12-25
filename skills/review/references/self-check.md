# Self-check questions (review skill, step 2)

For a worker's own review. Answer each question against the diff in your own pass, one line each for a hit, none for a clear one.

1. **Text:** does any doc, comment, message, label or test name the diff leaves untouched still say the old thing, or contradict the new one? Grep the old wording.
2. **Other path:** is the fix one of several copies, callers, shapes or spellings (another option order, quoting, case, a second entry point)? Name each and tick it. On money, account and permission paths write it as a sibling table: each path, fixed or not.
3. **Test:** does each new test fail with the fix removed, on a fresh state (no shared setup or memory the fix would otherwise provide), and in every shell or version the suite runs under? A regression test for a bug a review found is run on the head that had the bug, and fails there.
4. **Failure:** when this step fails, times out or is cut off, is the state, count and retry still right (not counted as the caller's failure, not stuck, not half written, lock and flag released)? For events and payments run each: a missing id, no signed-in user, the account switched midway, the network hangs and then the app is killed, a retry.
5. **Boundary:** run it on null, 0, empty, the last item, and across a wrap (midnight, a range ending before its start). Is any output claimed as sent or done without reading the final state?
6. **Contract:** does the change rely on the other side (a shared key, "A skips because B sends", a field one side now makes null)? Run the real call order against that side's code, or its contract, never against your own fake of it; else write `unchecked`. Two repos: say which side ships first.
7. **Off and later:** is a feature "off by default" run with it off? Is each "turn on after X" you write true now, or named as still open?

## Check table

A code PR's body carries it, a docs-only PR has none. Columns: check, and `run (how)`, `not run (why)` or `not applicable`. One row each: normal path; each error path; retry or repeat; data an existing user already has; the other side of an API or file format; sibling screens or callers; real data, not made-up; the real app or command opened; the repo's own rules read (which files).
