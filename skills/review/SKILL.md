---
name: review
description: Review a code change finished in this session, or a diff or PR the user asks about (รีวิว, ตรวจโค้ด, ดู PR). Picks a depth from the diff (0 self-check, 1 quick, 2 deep), fixes real findings in the user's own change, only reports on another author's, cards the rest, logs outcomes; never blocks.
---

# onscope review

Runs once when a code change made in this session is finished, never per turn, and when the user asks for a review of a diff or PR. A master worker runs it before it reports done. Not for questions or explanations. A finished non-code deliverable (a document, a plan, a script for a clip) gets depth 0: re-read it against the destination, give every fact that changes a source and a date, and say which of drafted / sent / confirmed is true. No code reviewers run. Nothing here blocks (rule 11). Review is one layer, not proof.

## 1. Destination and diff
- **Destination:** the one line from the thread (`**Destination:**`) or, without a thread, the task in the user's words.
- **Whose change:** made in this session, or the user's own change they ask you to review: fix as in step 4. A PR, branch or commit by another author: **report only**, no edits or commits (rule 4: don't touch others' work).
- **Diff:** `git diff HEAD` plus untracked files from `git status --short`; for committed work, the task's commit range. A PR or another branch: `gh pr diff`, `git diff <base>...<sha>` and `git show <sha>:<path>`; never check it out, switch to it or stash for it. Read the diff yourself first.

## 2. Pick the depth from the diff
Read it from what the diff touches (paths, size, risky areas), never from a score someone declared. When two rows fit, take the deeper one.

| Depth | When the diff touches | Runs |
|---|---|---|
| 0 self-check | docs, comments, config values, a tiny edit with no logic | re-read the diff against the destination; run the touched tests |
| 1 quick | a normal code change | the bundled reviewers at `medium` (step 3); the related tests; the lens agent; if the repo has a linter or security scanner config, run it on the changed files |
| 2 deep | production or deploy config, auth, login, sessions, passwords, tokens, money, SQL or other queries built from input, migrations, deletes of user data, or a wide change (more than ~10 files or ~300 lines) | the bundled reviewers at `high` (step 3); the full test suite; the lens agent; if the repo has a linter or security scanner config, run it on the changed files |

Open the report with the depth, by number and name, as its own plain line (no bold or other markup around it): `Review depth <n> (<name>): <the reason, read from the diff>`. Keep that line even in a plain-words reply.

## 3. Run it
Do every item the depth row lists. One you skip or cannot run is named in the report as skipped.
- **Order:** run the check first, then the diff tells (are tests touched? how big is it?), then the lens and prose judgement.
- **Lens agent** (depths 1 and 2, always): start the `onscope:review-lens` agent with the destination, the depth and the diff command, then do your own pass while it runs. Built-in `/code-review` does not see onscope's rules; the lens carries them (destination fit, test hygiene, least code, truthful report).
- **Lens checks you also run** (depths 1 and 2, the master's checklist; samples for any parser, guard or filter of outside data): the lenses `real-data-assumption` and `standing-questions` in `${CLAUDE_PLUGIN_ROOT}/agents/review-lens.md` hold the questions, the sample sources and the read-only rule; read them and do both yourself too, not only through the lens. Run the `guards` inputs and the `test-hygiene` mutation probe yourself too, on a throwaway copy made as the lens makes it, and compare with the lens's `Runs:` line; a result that differs is a finding. An unanswered question is a finding or is named `unchecked`; the coverage line names each sample read.
- **How each finding is known:** `read` (the code says so), `ran` (a command or test showed it) or `reproduced` (the bug happened on purpose). A check handed to another agent gets the code and the question, never your conclusion. A reach you could not trace (is this path called, is this input from outside) stays `unknown`, never `unreachable`.
- **Bundled reviewers, each through the Skill tool, in this order.** `simplify` and `security-review` read only this working tree, and `simplify` edits it:
  - **Change in this working tree** (uncommitted, or on the branch checked out here): (1) `simplify`, before you fix anything; (2) `code-review` with args `medium` (depth 1) or `high` (depth 2); (3) `security-review` (depth 2).
  - **Any other target** (a PR, another branch, a commit not checked out here, ours or another author's): `code-review` with the level and the target as args (`medium 123` for PR #123, `high <branch>`); a commit with no PR or branch gets the manual pass on its `git show`. `simplify` and `security-review` are `skipped: not in this tree` (rule 4); at depth 2 do the manual pass on the target's diff, plus auth and secrets. A finding on our own change elsewhere is fixed in the worktree that has it checked out (step 4).
  - Every one listed for the case runs, whatever the diff's size or another reviewer's cover. Skip one only when it is not in your skill list or its Skill call errored; quote that in the report and do the manual pass instead. **Manual pass:** every hunk for off-by-one and boundary errors, injection (SQL, shell, path), unchecked input, lost errors and wrong logic.
- **Tests:** run what the depth says. A test you could not run is reported as not run.

## 4. Fix or card
- A real finding inside the destination of the user's own change: fix it now, without asking, then rerun its tests (outcome `fixed`). On another author's change, report it and change nothing (outcome `reported`).
- **Altitude and efficiency** (a different design or a cost, from `simplify` or any reviewer): act on one only when it causes a defect, or a cost measurable at real size inside the destination; its line states that size (the real rows, calls or files, and the time or bytes). Else card it when it is a real problem outside the destination, or dismiss it (a design the owner already chose; a few ms, a 2 s test run, one extra read), with no fix round. An edit `simplify` already made for one below that bar stays only when it removes code; else undo it.
- Anything else (outside the destination, a matter of taste, too big for this task): a backlog card (rodu if installed, else the thread's `## Parked`). Never block on it. Outcome `carded` when it is a real problem; a matter of taste is `dismissed`, since `carded` counts as real.
- One that looked real and was not: outcome `dismissed`, with the reason.
- Rotted tests the lens flags are deleted in the same change when they are inside the destination, else carded.

## 5. Report
After the depth line, one numbered line per finding. Keep the lens's numbers and go on from its last one for your own findings, so the user can answer "fix 2 and 5". Each line names the bug in plain words (for example "off-by-one: the loop reads one past the end", "SQL injection: the query concatenates the user's input"), how it is known (read, ran, reproduced), where it is, and what happened to it (fixed, reported, carded, dismissed with the reason). Then one line naming each reviewer the depth row lists, each with `ran`, `skipped: "<the quoted error>"` or `skipped: not in this tree`, for example `Reviewers: lens ran, simplify ran, code-review medium ran`. At depth 0 the row lists no reviewers, so the line is `Reviewers: none at depth 0`. Then one coverage line, each part `read in full`, `ran` or `not done`, for example `Coverage: diff read in full; tests ran; real-data assumptions ran (2 checked: workers.json, a transcript; 1 unchecked)`. Then which tests ran and passed, and anything not run. End with the destination check (✅ or ⚠️ and the gap).

## 6. Log every finding
One call per review, so its findings share one date:
```bash
node "${CLAUDE_PLUGIN_ROOT}/skills/review/scripts/log.mjs" add --repo <repo folder name> --depth <0|1|2> <<'JSON'
[{"check": "code-review", "kind": "off-by-one", "finding": "pagination loop reads one past the end", "outcome": "fixed"}]
JSON
```
- `check` is who caught it, one of a fixed list, so the tune can count it across repos: a lens (`destination`: off-task change; `test-hygiene`: a test that cannot fail or pins another; `least-code`: needless code or an unchecked boundary; `truthful-report`: a claim the diff does not back; `guards`: a guard that misses a bad input or stops a good one; `ci-and-deploy`: a CI or deploy version or trigger; `bugs-on-the-way`: a correctness or security bug; `weakened-checks`: a check loosened; `real-data-assumption`: wrong about real outside data; `standing-questions`: a case from lens 10, such as a race, an error path, exposure or a weak key), a bundled reviewer (`simplify`, `code-review`, `security-review`), or `other` (your own pass, anything else). The bug kind in a few words goes in `kind` (optional: `off-by-one`, `race`, `altitude`). log.mjs reads a few old variants as their check, and logs any other name as `other`, keeps it as the kind and warns.
- `outcome` says what really happened:
  - `fixed`: real, fixed in our own change.
  - `reported`: real, told to the author of a change we do not own (another author's PR; the master's review of a worker's PR).
  - `carded`: real, outside the destination, made a backlog card.
  - `dismissed`: looked real, was not.
  - `missed`: a bug that turned up later that a review should have caught. Log it with the depth that change got. A worker logs each master finding it then fixes as `missed`, at its own review's depth. One that meets the bar in `${CLAUDE_PLUGIN_ROOT}/docs/postmortem.md` also gets a write-up in that format, kept in its own project.
- A review with no findings writes nothing.
- If the script cannot write (a sandboxed session cannot write the onscope data dir), say so in one line; the review still stands.

## 7. Self-tune
**When:** after step 6 of every review that logged a finding, except the review of a tune change itself. Take the newest tune note by date: from `skills/review/SKILL.md` of the plugin's source repo when this session is in it (it can be newer than the installed copy), else from the notes below. Run `node "${CLAUDE_PLUGIN_ROOT}/skills/review/scripts/log.mjs" summary --since <the day after that date>`. Tune when it shows `"reviews"` of 30 or more (only reviews that logged a finding count), or that note is more than 30 days old; otherwise stop here. Outside the source repo, stop too when a `review self-tune` card is already parked (step 5): one card waits for the source repo, not one per review.
1. Measure first (rule 7): the `/skill-doctor` report on this skill (through the Skill tool when it is in your skill list, else name it `not run`) and `claude plugin details onscope`, both at once, next to the summary; `claude plugin eval` only with the user's yes, since it costs money.
2. Retire a check only when it has `dismissed` and its `real` (fixed + reported + carded) and `missed` are both 0. Lines before 2026-11-05 had no `reported` or `carded`, so read the text of their `dismissed` findings before counting them as not real.
3. Add a check for every `missed` pattern, worded from the real incident.
4. Move a change type down a depth when deeper reviews of it never found anything real; move it up after a `missed`.
5. Write it down. Never edit the installed copy under `${CLAUDE_PLUGIN_ROOT}`: it is read-only and an update replaces it. When this session is in the plugin's source repo (its `.claude-plugin/plugin.json` names `onscope`), edit `skills/review/SKILL.md` there with one dated tune note below (what changed and why), and ship it as a normal change (the git skill, then this review). Elsewhere, park one card titled `review self-tune` (map skill `park`) holding the exact new text and the dated note, so the next session in the source repo applies it.

## Tune notes
- 2026-11-01 to 2026-11-07, earlier notes in short (full text in the repo history): depth 2 covers deploy config, auth, sessions, tokens, money, queries built from input, deletes of user data and wide diffs; the lens carries the rules /code-review cannot see; outcomes `reported` and `carded` count as real; the master's checklist (standing questions, real samples read read-only) runs in every review, and a PR is read with `git diff`/`git show`, never checked out; each finding says how it is known (idea from gstack's `cso` skill, MIT, see CREDITS.md); a target not checked out here skips `simplify` and `security-review`; self-tune writes in the source repo or parks a card.
- 2026-11-07: from 116 bugs reviews missed (guard inputs never run 21, environment or data assumed 13, other branches 13, races 12, tests that cannot fail 12, exposure 11, stale claims 10, error paths 9, broken callers 8, weak keys 7): guards run on 8+ tricky inputs and list each result; a mutation probe at depth 1 too; destination ticks every entry point, branch, end state and spec item; environment facts; claims re-read at the last commit; standing questions on lock order, error paths, exposure and defaults, weak keys. The lens may run code on a throwaway copy; rules.md repeats and the bundled-reviewer list shortened.
- 2026-11-08: from 2,731 review-log rows on three machines (2026-11-02 to 11-07), the three noisiest checks, tuned once (rule 7), none retired: `altitude` 73 rows, 36 dismissed (49%), 0 missed (a design the owner already chose, or outside the destination); `bugs-on-the-way` 58, 25 dismissed (43%), 3 missed (a bug that was there before outside the destination, or one the code already handles); `efficiency` 89, 37 dismissed (41%), 0 missed (a few ms, a 2 s test run, one extra read). Step 4 now acts on altitude and efficiency only for a defect or a cost measurable at real size inside the destination, with the size on the line; the lens names a bug only with its line and how this change reaches it, and cards an old one outside the destination at once. Judged on later cases. `/skill-doctor` not run (not in the skill list); `claude plugin details onscope`: review ~4.4k, review-lens ~3k tokens on invoke. Old text, to restore: step 4 had no altitude-and-efficiency line; lens 7 read "**bugs-on-the-way:** name any correctness or security bug you see (off-by-one, injection, unchecked input, a lost error). The bundled reviewers own that pass, so do not hunt for style."
