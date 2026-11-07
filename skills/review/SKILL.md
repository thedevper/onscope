---
name: review
description: Review a code change once it is finished in this session, or a diff or PR the user asks about. Picks a depth from the diff (0 self-check, 1 quick, 2 deep), fixes real findings in the user's own change, only reports on another author's, cards the rest, logs outcomes. Never blocks.
---

# onscope review

Runs once when a code change made in this session is finished, never per turn, and when the user asks for a review of a diff or PR. A master worker runs it before it reports done. Not for questions or explanations. A finished non-code deliverable (a document, a plan, a script for a clip) gets depth 0: re-read it against the destination, give every fact that changes a source and a date, and say which of drafted / sent / confirmed is true. No code reviewers run. Nothing here blocks: findings are fixed or carded, then the work goes on. Review is one layer, not proof.

## 1. Destination and diff
- **Destination:** the one line from the thread (`**Destination:**`) or, without a thread, the task in the user's words.
- **Whose change:** made in this session, or the user's own change they ask you to review: fix as in step 4. A PR, branch or commit by another author: **report only**, no edits or commits (rule 4: don't touch others' work).
- **Diff:** `git diff HEAD` plus untracked files from `git status --short`; for committed work, the task's commit range. A PR or another branch: `gh pr diff`, `git diff <base>...<sha>` and `git show <sha>:<path>`; never check it out, switch to it or stash for it. Read the diff yourself first.

## 2. Pick the depth from the diff
Read it from what the diff touches (paths, size, risky areas), never from a score someone declared. When two rows fit, take the deeper one.

| Depth | When the diff touches | Runs |
|---|---|---|
| 0 self-check | docs, comments, config values, a tiny edit with no logic | re-read the diff against the destination; run the touched tests |
| 1 quick | a normal code change | `/simplify`, then `/code-review medium`; the related tests; the lens agent; if the repo has a linter or security scanner config, run it on the changed files |
| 2 deep | production or deploy config, auth, login, sessions, passwords, tokens, money, SQL or other queries built from input, migrations, deletes of user data, or a wide change (more than ~10 files or ~300 lines) | `/simplify`, then `/code-review high`; `/security-review`; the full test suite; the lens agent; if the repo has a linter or security scanner config, run it on the changed files |

Open the report with the depth, by number and name, as its own plain line (no bold or other markup around it): `Review depth <n> (<name>): <the reason, read from the diff>`. Keep that line even in a plain-words reply.

## 3. Run it
Do every item the depth row lists. One you skip or cannot run is named in the report as skipped.
- **Order:** run the check first, then the diff tells (are tests touched? how big is it?), then the lens and prose judgement.
- **Lens agent** (depths 1 and 2, always): start the `onscope:review-lens` agent with the destination, the depth and the diff command, then do your own pass while it runs. Built-in `/code-review` does not see onscope's rules; the lens carries them (destination fit, test hygiene, least code, truthful report).
- **Standing questions** (depths 1 and 2; the master's checklist, so a worker asks them before it reports done): who could receive this (the wrong session, worker or recipient)? What changes between the check and the act? What happens after a reload or restart? With old-format data? With a renamed or spoofed sender? Does the new test fail without the fix (run it against the old code)? An unanswered one is a finding or is named `unchecked`.
- **Real samples** (any parser, guard or filter of outside data): read a real sample before judging it, read-only. Sources: transcripts under `<config>/projects/`, `ps -axo pid,ppid,command`, `claude agents --json`, `cmux --json list-panels`, `<config>/onscope/pane-events.jsonl`, real thread files under `<config>/onscope/domains/*/threads/`, `<config>/onscope/workers.json`. Read them with `cat`, `tail`, `jq` or a copy in the scratchpad, and run the code on the copy; never edit, move, lock or truncate the real file. The coverage line names each sample read.
- **How each finding is known:** `read` (the code says so), `ran` (a command or test showed it) or `reproduced` (the bug happened on purpose). A check handed to another agent gets the code and the question, never your conclusion. A reach you could not trace (is this path called, is this input from outside) stays `unknown`, never `unreachable`.
- **Bundled reviewers, in this order, each through the Skill tool:** (1) `simplify`, before you fix anything; (2) `code-review` with args `medium` (depth 1) or `high` (depth 2); (3) `security-review` (depth 2). None is optional: not a small diff, not a fix you already made, not another reviewer having covered it. Skip one only when it is missing from your skill list or its Skill call returned an error. Then quote that error (or "not in my skill list") in the report and do its pass yourself: read every hunk for off-by-one and boundary errors, injection (SQL, shell, path), unchecked input, lost errors and wrong logic.
- **Tests:** run what the depth says. A test you could not run is reported as not run.

## 4. Fix or card
- A real finding inside the destination of the user's own change: fix it now, without asking, then rerun its tests (outcome `fixed`). On another author's change, report it and change nothing (outcome `reported`).
- Anything else (outside the destination, a matter of taste, too big for this task): a backlog card (rodu if installed, else the thread's `## Parked`). Never block on it. Outcome `carded` when it is a real problem; a matter of taste is `dismissed`, since `carded` counts as real.
- One that looked real and was not: outcome `dismissed`, with the reason.
- Rotted tests the lens flags are deleted in the same change when they are inside the destination, else carded.

## 5. Report
After the depth line, one numbered line per finding. Keep the lens's numbers and go on from its last one for your own findings, so the user can answer "fix 2 and 5". Each line names the bug in plain words (for example "off-by-one: the loop reads one past the end", "SQL injection: the query concatenates the user's input"), how it is known (read, ran, reproduced), where it is, and what happened to it (fixed, reported, carded, dismissed with the reason). Then one line naming each reviewer the depth row lists, each with `ran` or `skipped: "<the quoted error>"`, for example `Reviewers: lens ran, simplify ran, code-review medium ran`. At depth 0 the row lists no reviewers, so the line is `Reviewers: none at depth 0`. Then one coverage line, each part `read in full`, `ran` or `not done`, for example `Coverage: diff read in full; tests ran; real-data assumptions ran (2 checked: workers.json, a transcript; 1 unchecked)`. Then which tests ran and passed, and anything not run. End with the destination check (✅ or ⚠️ and the gap).

## 6. Log every finding
One call per review, so its findings share one date:
```bash
node "${CLAUDE_PLUGIN_ROOT}/skills/review/scripts/log.mjs" add --repo <repo folder name> --depth <0|1|2> <<'JSON'
[{"check": "off-by-one", "finding": "pagination loop reads one past the end", "outcome": "fixed"}]
JSON
```
- `check` is a short stable name (the lens name or the bug kind), so the tune can count it. Lens 8 (weakened checks) logs as `weakened-checks`, lens 9 (real-data assumptions) as `real-data-assumption`.
- `outcome` says what really happened:
  - `fixed`: real, fixed in our own change.
  - `reported`: real, told to the author of a change we do not own (another author's PR; the master's review of a worker's PR).
  - `carded`: real, outside the destination, made a backlog card.
  - `dismissed`: looked real, was not.
  - `missed`: a bug that turned up later that a review should have caught. Log it with the depth that change got. A worker logs each master finding it then fixes as `missed`, at its own review's depth.
- A review with no findings writes nothing.
- If the script cannot write (a sandboxed session cannot write the onscope data dir), say so in one line; the review still stands.

## 7. Self-tune (monthly, or after 30 reviews)
1. Run `node "${CLAUDE_PLUGIN_ROOT}/skills/review/scripts/log.mjs" summary --since <date of the last tune note>`.
2. Retire a check only when it has `dismissed` and its `real` (fixed + reported + carded) and `missed` are both 0. Lines before 2026-11-05 had no `reported` or `carded`, so read the text of their `dismissed` findings before counting them as not real.
3. Add a check for every `missed` pattern, worded from the real incident.
4. Move a change type down a depth when deeper reviews of it never found anything real; move it up after a `missed`.
5. Edit this file and add one dated line below: what changed and why.

## Tune notes
- 2026-11-01: first version (depths from the v1 design, two lenses plus rules carried by the lens agent).
- 2026-11-03: from the 8 `missed` in the log, all at depth 2 (so no depth change): the lens gets a guards lens (each guard proven against a bad and a good input; allowlists scoped to the finding), a ci-and-deploy lens (versions checked to exist; triggers scoped), independent evidence in truthful-report, and literal-mirroring tests in test-hygiene.
- 2026-11-01: beyond the design. Depth 2 also covers deploy config, sessions, passwords, tokens, queries built from input and deletes of user data, and "wide" is ~10 files or ~300 lines. The lens has 5 lenses (destination, test hygiene, least code, truthful report, bugs on the way), not 2. Why: the review-lens needs the rules /code-review cannot see (S9). `/security-review` runs at every depth 2, as the design says.
- 2026-11-05: outcomes `reported` and `carded` added, so a finding on another author's change or one carded outside the destination counts as real instead of looking `dismissed`; a check is retired only when `real` and `missed` are 0.
- 2026-11-06: the master's checklist moves into every review (standing questions, real samples read read-only), after the master found 25 real issues on 9 PRs that depth-2 worker reviews had passed: guards, wrong recipient, check-then-act races, reload and old data, spoofed names, parsers never run on real data. A PR is read with `git diff`/`git show`, never checked out (a lens ran `git checkout` in the owner's main checkout, 2026-11-05).
- 2026-11-07: each finding says how it is known (read, ran, reproduced), an independent check gets the code without the producer's conclusion, and unknown reachability stays unknown; idea from gstack's `cso` skill (MIT, see CREDITS.md).
