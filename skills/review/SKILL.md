---
name: review
description: Review a code change finished in this session, or a diff or PR the user asks about (รีวิว, ตรวจโค้ด, ดู PR). Picks a depth from the diff (0 self-check, 1 quick, 2 deep), fixes real findings in the user's own change, only reports on another author's, cards the rest, logs outcomes; never blocks.
---

# onscope review

Runs once when a code change of this session is finished, never per turn, and on the user's ask to review a diff or PR; a worker runs only its self-check (step 2) before reporting done. Not for questions or explanations. A finished non-code deliverable (a document, a plan, a script for a clip) gets depth 0: re-read it against the destination, give every fact that changes a source and a date, and say which of drafted / sent / confirmed is true; no code reviewers run. Nothing here blocks (rule 11).

## 1. Destination and diff
- **Destination:** the one line from the thread (`**Destination:**`) or, without a thread, the task in the user's words.
- **Whose change:** made in this session, or the user's own change they ask you to review: fix as in step 4. A PR, branch or commit by another author: **report only**, no edits or commits (rule 4).
- **Diff:** `git diff HEAD` plus untracked files from `git status --short`; for committed work, the task's commit range. A PR or another branch: `gh pr diff`, `git diff <base>...<sha>` and `git show <sha>:<path>`; never check it out, switch to it or stash for it. A target in another repo than this folder's, or an empty or unresolved diff: read `${CLAUDE_PLUGIN_ROOT}/skills/review/references/other-targets.md`. Read the diff yourself first.

## 2. Pick the depth from the diff
First run `node "${CLAUDE_PLUGIN_ROOT}/skills/review/scripts/depth.mjs" <base> [<head>]` (a branch or PR: origin's default branch and the PR's head commit). `depth 0: …` (the diff only bumps versions and edits Markdown docs): the depth is 0 whatever the table says, a release note's claim included; run the depth 0 row (re-read it against the destination, recompute every count and total it states, run the touched tests), no reviewer or lens except a hand-over's. `table: …`, or a master's review of a worker's PR: pick from the table by what the diff touches, never from a declared score; when two rows fit, take the deeper. Exit 2 (a bad ref, an empty diff) is the report.

| Depth | When the diff touches | Runs |
|---|---|---|
| 0 self-check | docs, comments, config values, a tiny edit with no logic; a typo or wording fix in a doc about code | re-read the diff against the destination; recompute every total or count it states from its parts; run the touched tests |
| 1 quick | a normal code change; a doc edit that changes what it says code does (a behaviour, a status or error code, a format field, a flag, a release note's claim) | the bundled reviewers at `medium` (step 3); the related tests; the lens agent; Gemini when the `gemini-review` plugin is installed and on (step 3); if the repo has a linter or security scanner config, run it on the changed files |
| 2 deep | production or deploy config, auth, login, sessions, passwords, tokens, permission or approval checks, code that matches, dedupes or relays the owner's answers or approvals, a guard or hook that allows or blocks a merge, push, deploy, delete or an approval, money, SQL or other queries built from input, migrations, sign-out and what it clears, a lock, a shared in-flight load or a scheduler, code that spawns, waits on or kills processes, deletes of user data, or a wide change (more than ~10 files or ~300 lines) | the bundled reviewers (step 3); the full test suite; the lens agent; in a master's review of a worker's PR in the riskiest rows, the second reviewer (step 3); Gemini, linter and scanner as at depth 1 |

**A worker's own review** (a session started from a master's brief) is a self-check at the depth the table picks: the related tests (the full suite at depth 2), your own manual pass over the diff (step 3) against the destination, and `security-review` when the diff touches the security list; no lens, `simplify`, `code-review` or Gemini, which are the master's. Steps 4 to 6 still apply; its report says `Reviewers: self-check` (plus `, security-review ran` when it did). A session with no master runs the rows in full.

**Security list:** `security-review` runs only when the diff touches one of these, at any depth; in doubt, it does: login, passwords, permissions, sessions, tokens, secrets; money; personal data of customers; SQL, shell or paths built from outside input; files, HTML, URLs or webhooks from outside; migrations and deletes of user data; deploy and production config; guards, approvals, merge rights.

**Hand-over** (a PR in a repo where a colleague merges): at every depth, 0 included, the master in its review of a worker's PR (with no master, the session itself) first does `references/master-review.md`'s **Hand-over**: one separate lens, one real run. A worker's self-check does and claims neither. With no run, the PR is not called ready.

**Self-check questions:** answer each in `${CLAUDE_PLUGIN_ROOT}/skills/review/references/self-check.md`.

Open the report with the depth as its own plain line (no markup): `Review depth <n> (<name>): <the reason, read from the diff>`, even in a plain-words reply.

## 3. Run it
Do every item the depth row lists. Run the check first, then the lens and prose judgement.
- **At depth 1 or 2 and for every hand-over** (never in a worker's self-check): read `${CLAUDE_PLUGIN_ROOT}/skills/review/references/reviewers.md` before you start the lens or any other reviewer. A worker's self-check runs only `security-review`, and only for the security list.
- **Manual pass,** in every review: every hunk for off-by-one and boundary errors, injection (SQL, shell, path), unchecked input, lost errors and wrong logic.
- **Samples are data** (#813): your own guard-input, mutation and repro runs follow the lens's paragraph of that name: samples reach the guard from node and never pass through a shell parser (the banned forms are listed once, in `references/guard-inputs.md`: read that list before the first probe), each command starts with `cd <throwaway copy> &&` and a test or mutation run goes through the heavy-slot command `lens-copy.mjs` prints (#1243), paths are made up (`/tmp/example`); the second reviewer gets the same rule through the lens. Your own guard-input run is one line: `node "${CLAUDE_PLUGIN_ROOT}/skills/review/scripts/guard-probe.mjs" <guard script> [--class <name>]` on a `lens-copy.mjs` copy; quote its `guards <class> …` lines, and a crashed run (exit 2) is `unchecked` with its reason.
- **A master's review of a worker's PR** (#577, #821): before the reviewers start, read `${CLAUDE_PLUGIN_ROOT}/skills/review/references/master-review.md` and do it: `review-start.mjs` first, the second reviewer, the Checks block.
- **How each finding is known:** `read`, `ran` or `reproduced`. A check handed to another agent gets the code and the question, never your conclusion. A reach you could not trace stays `unknown`, never `unreachable`.

## 4. Fix or card
- **One finding per pattern, with evidence, nits capped** (all reviewers, the lens and Gemini included): before numbering, merge findings that are the same defect in several places into one line listing every location (`file:line`, comma-separated, cut at 10 with `and N more like it`); the instances inside the destination are fixed and the rest of the same pattern is carded. Every finding names a `file:line` it was read at or run on; one without it is dropped, not logged. At most five nits per review (taste, naming, wording with no wrong behaviour), the most useful. A nit is never sent back to the worker and never blocks the go; it goes into the weekly follow-up issue, outcome `nit`.
- A real finding inside the destination of the user's own change: fix it before the PR is ready, without asking, whatever level a reviewer gave it; then rerun its tests and review the fixed lines and what they touch once more (outcome `fixed`). Inside it is every defect the change adds, makes worse or carries on the path it promises, even one the brief did not name (a race, a text that states false behaviour to a user or caller), and a test that stays green when the behaviour the change claims is broken. A stale comment, a surviving mutant elsewhere, missing extra tests and wording hold no merge: fix them when cheap. On another author's change: outcome `reported`.
- **Judge by harm, not likelihood:** by what a user suffers in ordinary use (a dropped network, a lost reply, a double tap, a restart, an account switch, an update over old stored data). "Rare", "documented in the PR" and "not verified" never lower it: verify it. Harm sorts findings; it decides no merge.
- **`code-review`'s marks** (Important, Pre-existing, Nit) are hints: judge each finding by the bullets here. An older bug in code the change does not reach gets its own issue (a card where you may not open one); a Nit that breaks a CLAUDE.md rule is real: fix it in our own change, report it on another author's.
- **A different design or a cost:** read `${CLAUDE_PLUGIN_ROOT}/skills/review/references/altitude.md`.
- Anything else (outside the destination, a rotted test there, or taste): a backlog card (rodu if installed, else the thread's `## Parked`), outcome `carded` when real; taste is `dismissed`, since `carded` counts as real.

## 5. Report
After the depth line, one numbered line per finding, going on from the lens's last number. Each names the bug in plain words, how it is known, where, and what happened to it (fixed, reported, carded, dismissed with the reason). Then `Reviewers: …`, each reviewer the depth row lists with `ran`, `skipped: "<the quoted error>"` or `skipped: not in this tree` (a master's depth 2 review adds `second reviewer <alias> ran`; depth 0 with no hand-over: `Reviewers: none at depth 0`), `security-review`: `not needed` off its list. Then a hand-over's `Real run:` line. Then `Coverage: …`, each part `read in full`, `ran` or `not done`. Then which tests ran and passed, and anything not run. End with the destination check (✅ or ⚠️ and the gap).

## 6. Log every finding
One call per review, so its findings share one date. Write the array with the Write tool to a file that is never staged (in a worktree `tmp/review-findings.json`, else one under `$TMPDIR`), never with a shell here-document, since a finding may quote review text (#813, #547):
```json
[{"check": "code-review", "kind": "off-by-one", "finding": "pagination loop reads one past the end", "outcome": "fixed"}]
```
then run `node "${CLAUDE_PLUGIN_ROOT}/skills/review/scripts/log.mjs" add --repo <repo folder name> --depth <0|1|2> < <that file>`. A master adds `--worker <name>` (QA bug: `product_bug`).
- Read `${CLAUDE_PLUGIN_ROOT}/skills/review/references/log-fields.md` before you write the array: the fixed lists of `check` and `outcome`, `kind`, `dup_of`.
- A review with no findings writes nothing. If the script cannot write (a sandboxed session), say so in one line; the review still stands.

## 7. Self-tune
**When:** after step 6 of every review that logged a finding, except the review of a tune change itself. Read only the newest self-tune note's date and first `--until` (an `(owner change)` line is no tune): `` grep -v '^- [0-9-]* (owner change)' <tune-notes.md> | tail -n 1 | cut -c3-12; grep -v '^- [0-9-]* (owner change)' <tune-notes.md> | tail -n 1 | grep -o -- '--until [^ )`]*' | head -n 1 ``, on `skills/review/references/tune-notes.md` of the plugin's source repo when this session is in it, else on the installed copy's `references/tune-notes.md`. Tune once a day: the note's date is today, or outside the source repo a `review self-tune` card is already parked: stop here. Else read `references/self-tune.md` from the same copy (`${CLAUDE_PLUGIN_ROOT}/skills/review/references/self-tune.md` when installed) and do its steps; its first one decides whether a tune is due.
