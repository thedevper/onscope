# qa: the cli surface

A command-line tool, a script, a library or a Claude Code plugin, run for real in a sandbox that cannot touch the user's own files. The rules and the loop are in the skill (SKILL.md); this file is the cli surface's steps. `qa.mjs <cmd>` here is `node ${CLAUDE_PLUGIN_ROOT}/scripts/qa.mjs cli <cmd>`; its formats (the sandbox and the scenarios too) are `${CLAUDE_PLUGIN_ROOT}/cli/formats.md`, its heuristics [cli-heuristics.md](cli-heuristics.md), its sources [cli-research.md](cli-research.md).

## What it costs

A full pass starts an explorer, a judge per critical bug and a reviewer: tens of minutes of agent time. With `cli-plugin:` set, every headless Claude Code session a scenario or an explorer starts is a paid session: one `qa.mjs run` spends at most `cli-sessions` × `cli-budget-usd` (10 × $0.50 = $5 by default), and the report states what it used. So the cli surface suits a pass before a release or on a PR that changes behaviour, not every PR: the kept suite (`qa.mjs run` alone, no agents) is the cheap part to run often. Every `qa.mjs` command that can start sessions (`sandbox`, `run`, `bug-test`) refuses with exit 4 and prints `atMostUsd` until `--yes-spend <USD>` covers that figure: before the pass, tell the user what it may spend (each command's `atMostUsd`, and how many such commands the pass makes: the run twice, the explorer's and each judge's sandbox and bug-tests) and ask; only after their yes pass `--yes-spend`, and give the agents the approved per-command figure. Never pass it on your own. [R-cc-2]

## The cli surface's own rules

- **May read:** the tool's `--help`, its README's usage and what the tool does when run. [R-prior-3]
- **Never touch the real home.** The tool runs only inside a sandbox from `qa.mjs` (its own `HOME`, `CLAUDE_CONFIG_DIR`, XDG dirs, git config and repo); never run it with the user's own `HOME`, `~/.claude` or `~/.gitconfig`, and never give it a real token other than the one `cli-env:` names. [R-cc-1] [R-prior-5]
- **A repair** of a kept test changes only its setup (before `QA-CHECK`), never what comes after the marker, and adds no skip.

## Steps

1. **Requirements.** Run `qa.mjs requirements`.
   - Exit 2 (no file): ask the user what the tool must do and the acceptance criteria (each: what is typed or piped in, what comes out, the exit code, the files written); write `qa/requirements.md` in the formats.md format, show it, and go on only after their yes.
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
4. **Exploratory QA.** Start the `qa-cli-explorer` agent. Give it the requirements file path (it reads `qa/not-bugs.md` beside it), the PR number, today's date, the next free bug number (`next` in `qa.mjs bugs`), the `## QA notes`, whether `cli-plugin:` is set and how many headless sessions it may still spend (`cli-sessions` minus the run's `cost.sessions`), and what to check by hand: the criteria and role cells of `replayed.none` and `replayed.failing`, those new or changed since the last run (the git history of `qa/requirements.md` and `qa/requirements/*.md`; what the PR's description names), and the `vague` list. For many criteria, start several explorers at once, each with its own criteria, bug-number range (next, next+100 …) and share of the sessions. It writes a bug report and a failing scenario for each bug, keeps each passing check of a criterion no test names as a scenario in `qa/cli/`, writes `.qa-cli/explore.md` and proposes criteria in `.qa-cli/proposed.md`. Check its reports with `qa.mjs bugs`.
   - **Judge.** Start one `qa-cli-judge` agent per bug (several at once) for every critical bug (every data-loss or real-home bug is one) and every bug the explorer marked `judgement`. Give it the report's path and the requirements path; never the explorer's notes. It replays the bug in a fresh sandbox and writes `.qa-cli/judge/BUG-<n>.md`. [R-prior-2] [R-prior-6] Its verdicts as in SKILL.md (`unreproducible`: `qa.mjs bug-test <file> --repeat 3`).
5. **Review against the requirements.** Start the `qa-cli-reviewer` agent with the PR number and the requirements file. It writes `.qa-cli/review.md`.
6. **Rerun** `qa.mjs run` (same flags) so the new tests count, then `qa.mjs report --pr <N>`. It writes `.qa-cli/comment.md`: the summary, the cost, the trend against the last run, failing checks, each bug with its steps, the review, the exploration notes and the proposed criteria. `invalidBugs` names reports it left out. Show the user the proposals: a requirements file changes only after their yes.
7. **Post.** Show the user the comment. On a PR in the user's own repo: `gh pr comment <N> --body-file .qa-cli/comment.md`. Elsewhere a PR comment is seen by others: post only after their yes.
8. **Keep the suite growing.** Commit the new bug reports, their scenarios, the kept checks and `qa/not-bugs.md` on a branch of their own and offer a PR, so the next run replays every check and every bug found so far. For a developer fixing a bug, give the `rerun` line `qa.mjs bugs` prints for it. When a bug's test passes, the developer sets its `status: fixed`; from then on its failure is a regression.

Without a PR (QA of a release or a branch): steps 1, 3, 4 and 6 without `--pr`; give the user `.qa-cli/comment.md` as the report.

## A minimal run

The fixture in onscope's `tests/qa/cli/fixtures/sample-cli/` is a 20-line notes tool with one planted bug (`notes add` with no text saves an empty note). Its `qa/` holds the requirements, one kept check (`qa/cli/AC1.1-add-list.mjs`), and BUG-1's report with its test (`qa/cli/bugs/BUG-1-add-empty.sh`). From that folder, `qa.mjs run` prints:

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

A bug report's steps start in a fresh sandbox, each the exact command line, what was piped in and the files that existed first; Actual gives the exit code and the lines of output that show the fault, never a path of the user's. A file of theirs lost or the real home touched is critical.
