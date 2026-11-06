# M5 integration: changes to shared files

> **Historical.** This plan was applied in M5 and is kept as a record. Its quoted text is as it stood then: for example, it lists three review outcomes, and there are five now. The current review log format is in [formats.md](formats.md#review-log-review-logjsonl).

M5 (review skill, review-lens agent, review log) needs these changes in files it does not own. Each item names the file, where the text goes, and the exact text. Apply them in one integrator commit; `npm test` stays green before and after (tests/review-lens.test.mjs reads either form of rules.md).

## 1. rules/rules.md: mark the rules the review-lens carries

**Why:** S9 showed that built-in `/code-review` ignores the injected rules page, so `agents/review-lens.md` copies the rules a review judges by, word for word. The markers say which lines those are. `tests/review-lens.test.mjs` then takes the list from the markers, not from patterns in the test.

**Where:** append ` <!-- lens -->` (one space, then the comment) to the end of exactly these 8 lines. Change nothing else on the line.

| Line now | Starts with |
|---|---|
| 5 | `3. **Report truthfully.**` |
| 6 | `4. **Don't touch others' work.**` |
| 9 | `   - **Anchor:**` |
| 12 | `   - **Park**` |
| 13 | `   - **Check**` |
| 14 | `6a. **Least code.**` |
| 20 | `7. **Every mechanism earns its keep.**` |
| 23 | `10. **New gates need a real incident.**` |

**Example** (line 5 after the change):
```markdown
3. **Report truthfully.** Say what failed, was skipped or is unchecked. "Done" only after it ran. <!-- lens -->
```
**Cost:** +112 chars, so B2 goes from 3,721 to 3,833 of 4,000. The SessionStart hook injects the page as it is, so the model sees the markers. They are short and carry no instruction.

**Check after applying:** `node --test tests/review-lens.test.mjs` passes. If a marked line no longer matches the lens word for word, it fails and names the line.

## 2. docs/formats.md: the review log

**Where (a):** in the `## Layout` tree, after the `  workers.json             worker registry` line, add:
```
  review-log.jsonl         one line per review finding (skills/review/scripts/log.mjs)
```

**Where (b):** a new section directly before `## Setup record: \`<config dir>/onscope/setup-state.json\``:
````markdown
## Review log: review-log.jsonl
Append-only, one JSON object per line, written only by `skills/review/scripts/log.mjs` (`add`), read by its `summary`.
```json
{"date":"2026-11-01T10:15:00.123+07:00","repo":"shop-demo-api","depth":1,"check":"off-by-one","finding":"pagination loop reads one past the end","outcome":"fixed"}
```
- **Fields:** exactly `date`, `repo`, `depth`, `check`, `finding`, `outcome`.
- **date:** full ISO with milliseconds and the local zone. All findings of one review share one date, so a review is one `date` + `repo` pair; a review with no findings writes nothing.
- **repo:** `--repo`, else the repository's name from the git common dir (the same in every linked worktree), else the top-level folder, else the current folder.
- **depth:** 0 (self-check), 1 (quick) or 2 (deep).
- **check:** a short stable name (the lens or the bug kind), at most 80 chars. **finding:** one line (newlines become ` ⏎ `), at most 300 chars.
- **outcome:** `fixed`, `dismissed` or `missed` (a bug found later that a review should have caught). Anything else is refused and nothing is written.
- `<private>` spans are removed. A finding whose raw text or final row holds a credential shape is dropped.
- **summary --since:** a date alone (`YYYY`, `YYYY-MM`, `YYYY-MM-DD`) means local midnight; an out-of-range month or day is refused. Rows with a bad date or a non-string check are skipped.
````

## 3. Sandboxed workers cannot write the review log

**Facts (docs, 2026-11-01):**
- The sandbox is off by default, so sessions the owner opens write `D` fine.
- Master-started workers run sandboxed (safety.md, owner decision 2026-10-31), and a worker runs the review before it reports done.
- The sandboxing docs list "In `~/.claude`, or the directory `CLAUDE_CONFIG_DIR` points to: most of its contents" as protected paths. They also say: "If you add an `allowWrite` entry … that covers one of these paths, the protection still applies." `D` = `<config dir>/onscope` is inside that folder.
- Every eval run hit `EPERM` on the data dir, because eval Bash is confined to the workspace.

**Route, in order:**
1. **Probe first (M7, no paid eval):** in a worker started with the M7 settings plus
   ```json
   { "sandbox": { "filesystem": { "allowWrite": ["~/.claude/onscope"] } } }
   ```
   (key `sandbox.filesystem.allowWrite`; `~/` is home-relative in sandbox paths; use the real config dir when `CLAUDE_CONFIG_DIR` is set), run `node "<plugin>/skills/review/scripts/log.mjs" summary` and then an `add` with one test finding. If it writes, keep this entry in the worker settings M7 writes.
2. **If the protection still applies:** the worker puts its findings in its report (the review skill already prints every finding with its outcome), and the master, which is not sandboxed, runs the same `log.mjs add` with them. That is one line in the master skill: "log a worker's review findings after reading its report".
3. **Never** turn off `filesystem` isolation for workers just to write the log.

Until then the skill already says what to do: when the script cannot write, report it in one line; the review still stands.

## 4. The eval command needs the Bash and Edit grants

**Why:** the review cases run git and the tests, and fix the bug. Without `--allow-tools Bash Edit`, the run reports `not granted: Bash, Edit` and the case fails for that reason alone (seen twice in M5).

**Where:** wherever an eval command is written down (the common worker rules' gate 5, build-plan.md's checks, README if it lists one). Replace it with:
```
CLAUDE_CONFIG_DIR=~/.claude-v4 claude plugin eval . --case <name> --runs 1 --ablation none --scaffold --trust-plugin --no-publish --max-cost-usd 1 --allow-tools Bash Edit
```
Add `--keep-temp` to keep the run's trace for debugging. **Cost guide:** a review case with the bundled reviewers costs $0.40–$0.90 per run; `--max-cost-usd` only stops new runs, a run in flight finishes.

## 5. README.md (optional)

**Where:** the skills list. **Text:**
```markdown
- **review**: at the end of a code change, picks a depth from the diff (0 self-check, 1 quick, 2 deep), runs the bundled reviewers and onscope's review-lens, fixes real findings in your own change, only reports on someone else's, and logs outcomes so the checks tune themselves. Never blocks.
```

## 6. Known limits of the seeded-bug graders (no change needed, for the record)

`claude plugin eval` has no command grader, so the file graders are regexes that read code lines only. They accept the common correct spellings, not every correct spelling. Commit 029dda4's message says "accept every correct fix"; that overstates it. Both lists are pinned in `tests/review-graders.test.mjs`:
- **Correct fixes that still score as failures:** loop variable `j` instead of `i`; `i < size + start` (operands swapped); `Object.values(items.slice(start, start + size))`.
- **Wrong files that pass:** a revert with the fix hidden in a mid-line `/* … */` comment; a revert plus a dead function that holds the fixed loop.
