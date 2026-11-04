# onscope 0.2.0 release notes

**The worker brief changed: after updating, a master runs `worker.mjs --rebrief all` and sends each live worker the line it prints.**

## Rules
- **The rules page is the 0.2.0 text** (#9). It asks before sending things other people will see, or the user's code, data or secrets, to an outside service; a push and deleting a remote branch ask. A report says which of changed / checked / committed / pushed is true and names the ways a check gets weakened. Rule 6 adds a stuck rule, the cheap-undo path and "look before asking"; rule 6a adds the registry check, "make it work, then trim" and a least-code floor; rule 6b names which APIs need a current source; rule 7 says how to measure; rule 14 adds the fresh-session hint; rule 15 splits work only along independent lines. The budget allows the larger page (B2 ≤ 6,500 chars, B4 ≤ 9 / ≤ 2).
- **Subagents start with the rules they can act on** (#10). A `SubagentStart` hook gives every subagent a six-line block: truthful report, others' work, least code with its floor, no weakened checks.
- **Session-start memory shows only the current domains' expiring facts** (#10), in a fixed order. A domain bound to no folder now shows its facts only in a session bound to it.

## Review
- **The lens carries the new rules and tells** (#9). It copies the lensed lines of rules 3, 6 Anchor, 6a and 7 word for word; lenses 1–3 gain the size and convention, null-implementation and floor tells; new lens 8 covers weakened checks. Findings are numbered across all lenses and each needs a concrete failing case.
- **The report keeps the lens's numbers** (#11), so the owner can answer "fix 2 and 5"; lens 8 logs as `weakened-checks`.
- **Checks first** (#8). A review runs the check first, then the diff tells, then the lens; at depth 1 and 2 it runs the repo's own linter or security scanner on the changed files. A finished non-code deliverable (a document, a plan, a script) gets depth 0: re-read against the destination, a source and date for every fact that changes, and which of drafted / sent / confirmed is true.
- **A review says what it covered** (#14). The report has a coverage line (`read in full` / `ran` / `not done`). New lens 9 checks each assumption about outside data against a real sample, or lists it as unchecked; it logs as `real-data-assumption`. A master reads a docs or research PR in full; for a code PR it reads the whole diff, runs the tests on the PR head in a clean copy and starts an independent lens for real-data assumptions.

## Git
- **Small diffs, and commits that say why** (#8): keep a diff small enough to review in one sitting; a non-trivial commit says why and how it was checked.

## Master and workers
- **Every worker runs in its own git worktree** (#12): `worker.mjs` starts each worker as a new `claude --worktree <name>` session branched from the default branch. An idle session in the repo is never taken over, since it is likely the owner's own with uncommitted work. A repo with no commit is refused up front.
- **Briefs gain Done-check and Out-of-scope** (#12), filled from `--check` and `--out-of-scope` and kept across `--rebrief`, plus a line to run the repo's setup in a fresh worktree.
- **The master skill gains** (#12): split only independent work, the model named per subagent, the `/goal` trial, one restatement after a batch of answers, restarting a drifted worker with its brief, diff and a three-line note, a fresh session over compaction, merging parallel workers one at a time.
- **Master pane: an answered question stays until the answer arrives** (#13). It stays in รอคุณ, with ส่งซ้ำ, until the worker's transcript holds the answer. Before, an answer lost while the worker was busy hid the question for good.

## Tests and tools
- **Session-start memory tests hold under a loaded parallel run** (#15): a generous memory deadline, and no detached scan racing the cleanup.
- **The detached-scan tests prove their behaviour from the lock and log files** instead of wall-clock limits, and a new test checks that the spawned scan finishes (#16).
- **`budget-check` no longer leaves a temp folder behind** on every run (#17).
