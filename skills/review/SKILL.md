---
name: review
description: Review a code change finished in this session, or a diff or PR the user asks about (รีวิว, ตรวจโค้ด, ดู PR). Picks a depth from the diff (0 self-check, 1 quick, 2 deep), fixes real findings in the user's own change, only reports on another author's, cards the rest, logs outcomes; never blocks.
---

# onscope review

Runs once when a code change made in this session is finished, never per turn, and when the user asks for a review of a diff or PR. A master worker runs it before it reports done. Not for questions or explanations. A finished non-code deliverable (a document, a plan, a script for a clip) gets depth 0: re-read it against the destination, give every fact that changes a source and a date, and say which of drafted / sent / confirmed is true. No code reviewers run. Nothing here blocks (rule 11). Review is one layer, not proof.

## 1. Destination and diff
- **Destination:** the one line from the thread (`**Destination:**`) or, without a thread, the task in the user's words.
- **Whose change:** made in this session, or the user's own change they ask you to review: fix as in step 4. A PR, branch or commit by another author: **report only**, no edits or commits (rule 4: don't touch others' work).
- **Diff:** `git diff HEAD` plus untracked files from `git status --short`; for committed work, the task's commit range. A PR or another branch: `gh pr diff`, `git diff <base>...<sha>` and `git show <sha>:<path>`; never check it out, switch to it or stash for it. First check that the target resolves (`git rev-parse --verify <ref>`, after a fetch for a remote branch; `gh pr view <n>` for a PR) and the diff is not empty; a wrong ref or an empty diff is the report, never a clean review. Read the diff yourself first.

## 2. Pick the depth from the diff
Read it from what the diff touches (paths, size, risky areas), never from a score someone declared. When two rows fit, take the deeper one.

| Depth | When the diff touches | Runs |
|---|---|---|
| 0 self-check | docs, comments, config values, a tiny edit with no logic; a typo or wording fix in a doc about code | re-read the diff against the destination; recompute every total or count it states from its parts; run the touched tests |
| 1 quick | a normal code change; a doc edit that changes what it says code does (a behaviour, a status or error code, a format field, a flag, a release note's claim) | the bundled reviewers at `medium` (step 3); the related tests; the lens agent; if the repo has a linter or security scanner config, run it on the changed files |
| 2 deep | production or deploy config, auth, login, sessions, passwords, tokens, permission or approval checks, a guard or hook that allows or blocks a merge, push, deploy, delete or an approval, money, SQL or other queries built from input, migrations, deletes of user data, or a wide change (more than ~10 files or ~300 lines) | the bundled reviewers at `high` (step 3); the full test suite; the lens agent; if the repo has a linter or security scanner config, run it on the changed files |

Open the report with the depth, by number and name, as its own plain line (no bold or other markup around it): `Review depth <n> (<name>): <the reason, read from the diff>`. Keep that line even in a plain-words reply.

## 3. Run it
Do every item the depth row lists. One you skip or cannot run is named in the report as skipped.
- **Order:** run the check first, then the diff tells (are tests touched? how big is it?), then the lens and prose judgement.
- **Lens agent** (depths 1 and 2, always): first run `node "${CLAUDE_PLUGIN_ROOT}/skills/review/scripts/stale-literals.mjs" <base> [<head>]` (work not yet committed: `HEAD` and no head, which reads the checkout; a branch or PR: origin's default branch such as `origin/main`, since a local main can lag, and the PR's head commit, which reads that commit's tree without a checkout) and, when the diff runs git, `node "${CLAUDE_PLUGIN_ROOT}/skills/review/scripts/repo-states.mjs"` (move the folder it prints to the Trash after the review); start the `onscope:review-lens` agent with the destination, the depth, the diff command and both outputs, then do your own pass while it runs. Built-in `/code-review` does not see onscope's rules; the lens carries them (destination fit, test hygiene, least code, truthful report).
- **Lens checks you also run** (depths 1 and 2, the master's checklist; samples for any parser, guard or filter of outside data): the lenses `real-data-assumption` and `standing-questions` in `${CLAUDE_PLUGIN_ROOT}/agents/review-lens.md` hold the questions, the sample sources and the read-only rule; read them and do both yourself too, not only through the lens. Ask yourself too the shipped-pieces question of `destination` and the read-the-source question of `truthful-report`. Run the `guards` inputs and the `test-hygiene` mutation probe yourself too, on a throwaway copy made as the lens makes it, and compare with the lens's `Runs:` line; a result that differs is a finding. An unanswered question is a finding or is named `unchecked`; the coverage line names each sample read.
- **Role questions** (a worker whose brief has a **Role review questions** line, from its role plugin): pass them to the lens agent as its `role` lens, and ask each yourself too; a finding from one is logged as `role`.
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
- `check` is who caught it, one of a fixed list, so the tune can count it across repos: a lens (`destination`: off-task change; `test-hygiene`: a test that cannot fail or pins another; `least-code`: needless code or an unchecked boundary; `truthful-report`: a claim the diff does not back; `guards`: a guard that misses a bad input or stops a good one; `ci-and-deploy`: a CI or deploy version or trigger; `bugs-on-the-way`: a correctness or security bug; `weakened-checks`: a check loosened; `real-data-assumption`: wrong about real outside data; `standing-questions`: a case from lens 10, such as a race, an error path, exposure or a weak key; `role`: a role's own review question, lens 11), a bundled reviewer (`simplify`, `code-review`, `security-review`), or `other` (your own pass, anything else). The bug kind in a few words goes in `kind` (optional: `off-by-one`, `race`, `altitude`). log.mjs reads a few old variants as their check, and logs any other name as `other`, keeps it as the kind and warns.
- `outcome` says what really happened:
  - `fixed`: real, fixed in our own change.
  - `reported`: real, told to the author of a change we do not own (another author's PR; the master's review of a worker's PR).
  - `carded`: real, outside the destination, made a backlog card.
  - `dismissed`: looked real, was not.
  - `missed`: a bug that turned up later that a review should have caught. Log it with the depth that change got, under the check that should have caught it (`other` only when none fits), so the tune knows which check to fix. A worker logs each master finding it then fixes as `missed`, at its own review's depth. One that meets the bar in `${CLAUDE_PLUGIN_ROOT}/docs/postmortem.md` also gets a write-up in that format, kept in its own project.
- A review with no findings writes nothing.
- If the script cannot write (a sandboxed session cannot write the onscope data dir), say so in one line; the review still stands.

## 7. Self-tune
**When:** after step 6 of every review that logged a finding, except the review of a tune change itself. Take the newest tune note by date: from `skills/review/references/tune-notes.md` of the plugin's source repo when this session is in it (it can be newer than the installed copy), else from the installed copy's `references/tune-notes.md`. Run `node "${CLAUDE_PLUGIN_ROOT}/skills/review/scripts/log.mjs" summary --since <that note's --until, or the day after its date when it names none>`; when the user keeps a review log per machine, read them all at once with `--log <file or folder>`, this machine's own log among them (repeatable; a folder reads its own `review-log.jsonl` and those up to two levels down, such as `machines/<machine>/`, and a line found in two logs counts once). Tune when it shows `"reviews"` of 30 or more (only reviews that logged a finding count), or that note is more than 30 days old; otherwise stop here. Outside the source repo, stop too when a `review self-tune` card is already parked (step 5): one card waits for the source repo, not one per review.
1. Measure first (rule 7): the `/skill-doctor` report on this skill (through the Skill tool when it is in your skill list, else name it `not run`) and `claude plugin details onscope`, both at once, next to the summary; `claude plugin eval` only with the user's yes, since it costs money.
2. Retire a check only when it has `dismissed` and its `real` (fixed + reported + carded) and `missed` are both 0. Lines before 2026-11-05 had no `reported` or `carded`, so read the text of their `dismissed` findings before counting them as not real.
3. Add a check for every `missed` pattern, worded from the real incident. One a script or test can decide becomes that script or test, not lens prose (rule 9).
4. Move a change type down a depth when deeper reviews of it never found anything real; move it up after a `missed`.
5. Write it down, worded for an agent: cut a line that changes nothing Claude does, write "do Y" rather than a bare "never X", and say when each step is done. Never edit the installed copy under `${CLAUDE_PLUGIN_ROOT}`: it is read-only and an update replaces it. When this session is in the plugin's source repo (its `.claude-plugin/plugin.json` names `onscope`), edit `skills/review/SKILL.md` there and add one dated tune note at the end of `skills/review/references/tune-notes.md` (what changed and why), and ship it as a normal change (the git skill, then this review). Elsewhere, park one card titled `review self-tune` (map skill `park`) holding the exact new text and the dated note, so the next session in the source repo applies it.
