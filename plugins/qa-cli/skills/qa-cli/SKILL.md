---
name: qa-cli
description: QA a command-line tool, a script, a library or a Claude Code plugin against its requirements, not its code - each scenario runs the real tool in a throwaway home, config dir and git repo (a plugin through real headless Claude Code sessions, capped), each bug found becomes a failing regression test, a judge tries to refute it on a fresh sandbox, then one PR comment. Costs agent time, and money for a plugin: suits a pre-release pass, not every PR. Use to QA a CLI's or plugin's PR or release, test a command like a user, write CLI acceptance criteria; ทดสอบ CLI, QA ปลั๊กอิน, QA ก่อน release.
---

# qa-cli

QA a tool that runs from a terminal the way a tester does: from what the asker wanted, against the real tool, in a sandbox that cannot touch the user's own files. The two hand-off files (the requirements file and the bug report, the same format qa-web uses), the sandbox and the scenarios are in [formats.md](../../formats.md); read it before writing any of them. The script is `${CLAUDE_PLUGIN_ROOT}/scripts/qa.mjs`, run from the tool's repo root; every command prints JSON. [references/heuristics.md](references/heuristics.md) holds the exploratory heuristics; [references/research.md](references/research.md) the dated sources behind each practice taken from others (the `[R-…]` tags).

## What it costs

A full pass starts an explorer, a judge per critical bug and a reviewer: tens of minutes of agent time. With `cli-plugin:` set, every headless Claude Code session a scenario or an explorer starts is a paid session: one `qa.mjs run` spends at most `cli-sessions` × `cli-budget-usd` (10 × $0.50 = $5 by default), and the report states what it used. So qa-cli suits a pass before a release or on a PR that changes behaviour, not every PR: the kept suite (`qa.mjs run` alone, no agents) is the cheap part to run often. Every `qa.mjs` command that can start sessions (`sandbox`, `run`, `bug-test`) refuses with exit 4 and prints `atMostUsd` until `--yes-spend <USD>` covers that figure: before the pass, tell the user what it may spend (each command's `atMostUsd`, and how many such commands the pass makes: the run twice, the explorer's and each judge's sandbox and bug-tests) and ask; only after their yes pass `--yes-spend`, and give the agents the approved per-command figure. Never pass it on your own. [R-cc-2]

## The three rules that make it CLI QA

1. **Judge by the requirements, never by the code.** Read `qa/requirements.md`, the PR's title and description, the tool's `--help`, its README's usage and what the tool does when run. Never open its source, its diff or `git log -p`: a tester who reads the code tests what was built, not what was asked. [R-prior-3]
2. **Report, never block.** QA results go in one PR comment. A failing QA never fails a required check, never requests changes, never stops a merge.
3. **Never touch the real home.** The tool runs only inside a sandbox from `qa.mjs` (its own `HOME`, `CLAUDE_CONFIG_DIR`, XDG dirs, git config and repo); never run it with the user's own `HOME`, `~/.claude` or `~/.gitconfig`, and never give it a real token other than the one `cli-env:` names. [R-cc-1] [R-prior-5]

A test QA keeps (a bug test, a kept check) is a claim about the tool, so it is never weakened to pass: a repair changes only its setup (before `QA-CHECK`), never what comes after the marker, and adds no skip. A criterion that needs a different assertion goes to the owner as a proposal.

## Steps

1. **Requirements.** Run `qa.mjs requirements`.
   - Exit 2 (no file): ask the user what the tool must do, in their words, and the acceptance criteria (one checkable sentence each: what is typed or piped in, what comes out, the exit code, the files written). Write `qa/requirements.md` in the formats.md format, show it, and go on only after their yes.
   - Exit 1 (problems): tell the user each problem as printed and fix the file with them.
   - Settle how QA runs in the front matter (formats.md, "How CLI QA runs"): `cli` (how to run the tool), `cli-setup` (a build), and for a Claude Code plugin `cli-plugin`, `cli-env` (the sign-in token's name), `cli-sessions` and `cli-budget-usd`.
   - **Vague criteria.** `vague` lists criteria no test can check. Propose a checkable wording; never test a guess of what it means.
2. **The tool under test.** For a PR, check out its head (`gh pr checkout <N>`, in a worktree if the user's checkout has changes). `qa.mjs init` makes `qa/cli/` and `qa/cli/bugs/` and keeps `.qa-cli/` out of git: it holds what the tool printed.
3. **Automated run.** `qa.mjs run [--pr N]`. It waits for a heavy-check slot, runs `cli-setup` once, then every kept check in `qa/cli/`, then the bug tests of open and fixed reports, one at a time, each in a fresh sandbox removed after. [R-prior-1]
   - Exit 3: `cli-setup` failed, so nothing was checked. Never read an exit 3 as a pass.
   - `summary` counts `known` (an open bug still there), `resolved` (its test passes: looks fixed), `regressed` and `broken` (formats.md, "No expected-to-fail mark"). `failed` is what the done-check reads.
   - `replayed` says what the suite did of each criterion and role cell: `passed`, `failing` (a test failed, or an open bug names it), `none` (no test). A replayed criterion is not checked by hand again unless it is new or changed since.
   - `cost` (with `cli-plugin:`): the headless sessions the run started and the most they can have cost.
   - `orphans`: bug tests no valid report names. Each needs its report (or its report's problems fixed: a report with problems fails the run as broken), or goes to the Trash.
   - A kept check that fails with no change in the tool that explains it is fixed (setup only) or deleted in this run, never skipped. One that fails because the tool broke its criterion is a bug.
4. **Exploratory QA.** Start the `qa-cli-explorer` agent. Give it the requirements file path (it reads `qa/not-bugs.md` beside it), the PR number, today's date, the next free bug number (`next` in `qa.mjs bugs`), the `## QA notes`, whether `cli-plugin:` is set and how many headless sessions it may still spend (`cli-sessions` minus the run's `cost.sessions`), and what to check by hand: the criteria and role cells of `replayed.none` and `replayed.failing`, those new or changed since the last run (the requirements file's git history; what the PR's description names), and the `vague` list. For many criteria, start several explorers at once, each with its own criteria, bug-number range (next, next+100 …) and share of the sessions. It writes a bug report and a failing scenario for each bug, keeps each passing check of a criterion no test names as a scenario in `qa/cli/`, writes `.qa-cli/explore.md` and proposes criteria in `.qa-cli/proposed.md`. Check its reports with `qa.mjs bugs`.
   - **Judge.** Start one `qa-cli-judge` agent per bug (several at once) for every critical bug (every data-loss or real-home bug is one) and every bug the explorer marked `judgement`. Give it the report's path and the requirements path; never the explorer's notes. It replays the bug in a fresh sandbox and writes `.qa-cli/judge/BUG-<n>.md`. [R-prior-2] [R-prior-6]
     - `confirmed`: keep it. `adjusted <severity>`: set that severity.
     - `refuted`: set `status: wontfix`, move its test to the Trash, and add the judge's line to `qa/not-bugs.md`.
     - `unreproducible`: run its test alone (`qa.mjs bug-test <file> --repeat 3`); still failing at its check, keep it with the judge's note; else drop the report and its test.
     - `unverified`: keep it, and say under Actual what the judge could not check.
5. **Review against the requirements.** Start the `qa-cli-reviewer` agent with the PR number and the requirements file. It writes `.qa-cli/review.md`.
6. **Rerun** `qa.mjs run` (same flags) so the new tests count, then `qa.mjs report --pr <N>`. It writes `.qa-cli/comment.md`: the summary, the cost, the trend against the last run, failing checks, each bug with its steps, the review, the exploration notes and the proposed criteria. `invalidBugs` names reports it left out. Show the user the proposals: a requirements file changes only after their yes.
7. **Post.** Show the user the comment. On a PR in the user's own repo: `gh pr comment <N> --body-file .qa-cli/comment.md`. Elsewhere a PR comment is seen by others: post only after their yes.
8. **Keep the suite growing.** Commit the new bug reports, their scenarios, the kept checks and `qa/not-bugs.md` on a branch of their own and offer a PR, so the next run replays every check and every bug found so far. For a developer fixing a bug, give the `rerun` line `qa.mjs bugs` prints for it. When a bug's test passes, the developer sets its `status: fixed`; from then on its failure is a regression.

Without a PR (QA of a release or a branch): steps 1, 3, 4 and 6 without `--pr`; give the user `.qa-cli/comment.md` as the report.

## A minimal run

The fixture in onscope's `tests/qa-cli/fixtures/sample-cli/` is a 20-line notes tool with one planted bug (`notes add` with no text saves an empty note). Its `qa/` holds the requirements, one kept check (`qa/cli/AC1.1-add-list.mjs`), and BUG-1's report with its test (`qa/cli/bugs/BUG-1-add-empty.sh`). From that folder, `qa.mjs run` prints:

```json
{
  "ok": true,
  "summary": { "passed": 1, "failed": 0, "known": 1, "resolved": 0, "regressed": 0, "broken": 0 },
  "replayed": { "passed": ["AC1.1"], "failing": ["AC1.2"], "none": ["AC1.3"] },
  "failing": [],
  "cost": { "plugin": false }
}
```

`failed 0`: the done-check passes, while the report lists BUG-1 as `still there` and the explorer gets AC1.3 to check by hand.

## What a good bug report is

One problem per report. Steps a stranger can follow in a fresh sandbox, each the exact command line, what was piped in and the files that existed first. Expected quotes the criterion; Actual gives the exit code and the lines of output that show the fault, never a real token or a path of the user's. Severity from formats.md, by what a user loses: a file of theirs lost or the real home touched is critical.
