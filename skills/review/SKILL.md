---
name: review
description: Review a finished change at a depth picked from what the diff touches (0 self-check, 1 quick, 2 deep), fix real findings in scope, card the rest, log outcomes. Use at the end of every task, before a worker reports done, or when asked to review a diff, PR or change. Never blocks.
---

# onscope review

Runs once at the end of a task, never per turn. A master worker runs it before it reports done. Nothing here blocks: findings are fixed or carded, then the work goes on.

## 1. Destination and diff
- **Destination:** the one line from the thread (`**Destination:**`) or, without a thread, the task in the user's words.
- **Diff:** `git diff HEAD` plus untracked files from `git status --short`; for committed work, the task's commit range. Read the diff yourself first.

## 2. Pick the depth from the diff
Read it from what the diff touches (paths, size, risky areas), never from a score someone declared. When two rows fit, take the deeper one.

| Depth | When the diff touches | Runs |
|---|---|---|
| 0 self-check | docs, comments, config values, a tiny edit with no logic | re-read the diff against the destination; run the touched tests |
| 1 quick | a normal code change | `/simplify`, then `/code-review medium`; the related tests; the lens agent |
| 2 deep | production or deploy config, auth, login, sessions, passwords, tokens, money, SQL or other queries built from input, migrations, deletes of user data, or a wide change (more than ~10 files or ~300 lines) | `/simplify`, then `/code-review high`; `/security-review` when inputs, secrets or paths are touched; the full test suite; the lens agent |

Open the report with the depth, by number and name, as its own line: `Review depth <n> (<name>): <the reason, read from the diff>`. Keep that line even in a plain-words reply.

## 3. Run it
Do every item the depth row lists. One you skip or cannot run is named in the report as skipped.
- **Lens agent** (depths 1 and 2, always): start the `onscope:review-lens` agent with the destination, the depth and the diff command, then do your own pass while it runs. Built-in `/code-review` does not see onscope's rules; the lens carries them (destination fit, test hygiene, least code, truthful report).
- **Bundled reviewers:** if `/simplify`, `/code-review` or `/security-review` is not available in this session, say so and do that pass yourself: read every hunk for off-by-one and boundary errors, injection (SQL, shell, path), unchecked input, lost errors and wrong logic.
- **Tests:** run what the depth says. A test you could not run is reported as not run.

## 4. Fix or card
- A real finding inside the destination: fix it now, without asking, then rerun its tests.
- Anything else (outside the destination, a matter of taste, too big for this task): a backlog card (rodu if installed, else the thread's `## Parked`). Never block on it.
- Rotted tests the lens flags are deleted in the same change when they are inside the destination, else carded.

## 5. Report
After the depth line, one line per finding: name the bug in plain words (for example "off-by-one: the loop reads one past the end", "SQL injection: the query concatenates the user's input"), where it is, and what happened to it (fixed, carded, dismissed with the reason). Then which tests ran and passed, and anything not run. End with the destination check (✅ or ⚠️ and the gap).

## 6. Log every finding
One call per review, so its findings share one date:
```bash
node "${CLAUDE_PLUGIN_ROOT}/skills/review/scripts/log.mjs" add --repo <repo folder name> --depth <0|1|2> <<'JSON'
[{"check": "off-by-one", "finding": "pagination loop reads one past the end", "outcome": "fixed"}]
JSON
```
- `check` is a short stable name (the lens name or the bug kind), so the tune can count it.
- `outcome` is `fixed`, `dismissed` (looked real, was not) or `missed`.
- **missed:** when a bug turns up later that a review should have caught, log it with outcome `missed` and the depth that change got.
- A review with no findings writes nothing.
- If the script cannot write, say so in one line; the review still stands.

## 7. Self-tune (monthly, or after 30 reviews)
1. Run `node "${CLAUDE_PLUGIN_ROOT}/skills/review/scripts/log.mjs" summary --since <date of the last tune note>`.
2. Retire a check that only ever produced `dismissed`.
3. Add a check for every `missed` pattern, worded from the real incident.
4. Move a change type down a depth when deeper reviews of it never found anything real; move it up after a `missed`.
5. Edit this file and add one dated line below: what changed and why.

## Tune notes
- 2026-11-01: first version (depths from the v1 design, two lenses plus rules carried by the lens agent).
