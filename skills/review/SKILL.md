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
- **Standing questions and real samples** (depths 1 and 2, the master's checklist; samples for any parser, guard or filter of outside data): the lenses `real-data-assumption` and `standing-questions` in `${CLAUDE_PLUGIN_ROOT}/agents/review-lens.md` hold the questions, the sample sources and the read-only rule; read them and do both yourself too, not only through the lens. Run "does the new test fail without the fix" against the old code, and run code on a copy of a sample in the scratchpad. An unanswered question is a finding or is named `unchecked`; the coverage line names each sample read.
- **How each finding is known:** `read` (the code says so), `ran` (a command or test showed it) or `reproduced` (the bug happened on purpose). A check handed to another agent gets the code and the question, never your conclusion. A reach you could not trace (is this path called, is this input from outside) stays `unknown`, never `unreachable`.
- **Bundled reviewers, in this order, each through the Skill tool.** `simplify` and `security-review` see only this working tree and its checked-out branch, and `simplify` applies its fixes, so where the change is decides which run:
  - **The change is in this working tree** (uncommitted, or on the branch checked out here): (1) `simplify`, before you fix anything; (2) `code-review` with args `medium` (depth 1) or `high` (depth 2); (3) `security-review` (depth 2).
  - **Any other target** (a PR, another branch, a commit not checked out here, ours or another author's): `code-review` with the level and the target as args (`medium 123` for PR #123, `high <branch>`); a commit with no PR or branch to name gets the manual pass on its `git show`. Skip `simplify`: it would edit this tree, not the target (rule 4), and it hunts quality, not bugs. At depth 2 skip `security-review` and do the manual pass on the target's diff, plus auth and secrets. The Reviewers line names each with `skipped: not in this tree`. A finding on our own change elsewhere is fixed in the worktree that has it checked out (step 4), never by checking it out here.
  - None of the ones listed for the case is optional: not a small diff, not a fix you already made, not another reviewer having covered it. Skip one only when it is missing from your skill list or its Skill call returned an error. Then quote that error (or "not in my skill list") in the report and do the manual pass in its place. **Manual pass:** read every hunk for off-by-one and boundary errors, injection (SQL, shell, path), unchecked input, lost errors and wrong logic.
- **Tests:** run what the depth says. A test you could not run is reported as not run.

## 4. Fix or card
- A real finding inside the destination of the user's own change: fix it now, without asking, then rerun its tests (outcome `fixed`). On another author's change, report it and change nothing (outcome `reported`).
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
- `check` is who caught it, one of a fixed list, so the tune can count it across repos: a lens (`destination`: off-task change; `test-hygiene`: a test that cannot fail or pins another; `least-code`: needless code or an unchecked boundary; `truthful-report`: a claim the diff does not back; `guards`: a guard that misses a bad input or stops a good one; `ci-and-deploy`: a CI or deploy version or trigger; `bugs-on-the-way`: a correctness or security bug; `weakened-checks`: a check loosened; `real-data-assumption`: wrong about real outside data; `standing-questions`: wrong recipient, race, reload, spoofing), a bundled reviewer (`simplify`, `code-review`, `security-review`), or `other` (your own pass, anything else). The bug kind in a few words goes in `kind` (optional: `off-by-one`, `race`, `altitude`). log.mjs reads a few old variants as their check, and logs any other name as `other`, keeps it as the kind and warns.
- `outcome` says what really happened:
  - `fixed`: real, fixed in our own change.
  - `reported`: real, told to the author of a change we do not own (another author's PR; the master's review of a worker's PR).
  - `carded`: real, outside the destination, made a backlog card.
  - `dismissed`: looked real, was not.
  - `missed`: a bug that turned up later that a review should have caught. Log it with the depth that change got. A worker logs each master finding it then fixes as `missed`, at its own review's depth.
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
- 2026-11-01: first version (depths from the v1 design, two lenses plus rules carried by the lens agent).
- 2026-11-03: from the 8 `missed` in the log, all at depth 2 (so no depth change): the lens gets a guards lens (each guard proven against a bad and a good input; allowlists scoped to the finding), a ci-and-deploy lens (versions checked to exist; triggers scoped), independent evidence in truthful-report, and literal-mirroring tests in test-hygiene.
- 2026-11-01: beyond the design. Depth 2 also covers deploy config, sessions, passwords, tokens, queries built from input and deletes of user data, and "wide" is ~10 files or ~300 lines. The lens had 5 lenses then (destination, test hygiene, least code, truthful report, bugs on the way), not 2; 10 by 2026-11-07. Why: the review-lens needs the rules /code-review cannot see (S9). `/security-review` runs at every depth 2, as the design says.
- 2026-11-05: outcomes `reported` and `carded` added, so a finding on another author's change or one carded outside the destination counts as real instead of looking `dismissed`; a check is retired only when `real` and `missed` are 0.
- 2026-11-06: the master's checklist moves into every review (standing questions, real samples read read-only), after the master found 25 real issues on 9 PRs that depth-2 worker reviews had passed: guards, wrong recipient, check-then-act races, reload and old data, spoofed names, parsers never run on real data. A PR is read with `git diff`/`git show`, never checked out (a lens ran `git checkout` in the owner's main checkout, 2026-11-05).
- 2026-11-07: each finding says how it is known (read, ran, reproduced), an independent check gets the code without the producer's conclusion, and unknown reachability stays unknown; idea from gstack's `cso` skill (MIT, see CREDITS.md).
- 2026-11-07: from the master's review of this skill: on a PR, branch or commit not checked out here, `code-review` gets the target and `simplify` and `security-review` are skipped (they read the local tree, and `simplify` edits it); self-tune fires from a check after every review that logs a finding, measures with `/skill-doctor` first, and writes in the source repo or parks a card, never in the installed copy; the standing questions and sample sources live once, in the lens.
