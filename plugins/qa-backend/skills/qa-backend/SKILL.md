---
name: qa-backend
description: QA a server or API against its requirements and contract, not its code - a Hurl regression suite that grows with each bug, contract checks (oasdiff breaking changes, Schemathesis fuzzing) when installed, and exploratory testing of the running API for authorization (BOLA, admin-only actions), mass assignment, boundaries, state and races, then one PR comment with bugs and repro requests. Use to QA an API's PR or a running API, test endpoints like a client, write or check API acceptance criteria; ทดสอบ API, QA backend, QA PR ฝั่ง server.
---

# qa-backend

QA an API the way a tester does: from what the asker wanted and the API's contract, against the running server, for the whole API, not just the part that changed. The two hand-off files (the requirements file and the bug report, the same format qa-web uses) and the API tests are in [formats.md](../../formats.md); read it before writing any of them. The script is `${CLAUDE_PLUGIN_ROOT}/scripts/qa.mjs`, run from the API's repo root; every command prints JSON. [references/heuristics.md](references/heuristics.md) holds the exploratory heuristics; [references/research.md](references/research.md) the dated sources behind each practice taken from others (the `[R-…]` tags).

## The three rules that make it API QA

1. **Judge by the requirements and the contract, never by the code.** Read `qa/requirements.md`, the contract (`contract:`, an OpenAPI file), the PR's title and description, and what the running API answers. Never open the implementation's source, its diff, or `git log -p`: a tester who reads the code tests what was built, not what was asked. Reading the contract, the README's run instructions and `package.json` scripts (to start the API) is fine. [R-prior-3]
2. **Report, never block.** QA results go in one PR comment. A failing QA never fails a required check, never requests changes, never stops a merge.
3. **Never write to production.** A host under `production:` gets GET and HEAD only, by hand; `qa.mjs` refuses to run the suite there. Every write uses the test accounts in `## QA notes`. [R-prior-4] [R-prior-6]

A test QA keeps (a bug test, a kept check) is a claim about the API, so it is never weakened to pass: a repair changes only its setup (sign-in, the records it makes, captures), never an assert of its last request, and adds no skip. A criterion that needs a different assertion goes to the owner as a proposal.

## Steps

1. **Requirements.** Run `qa.mjs requirements`.
   - Exit 2 (no file): ask the user what the API must do, in their words, and the acceptance criteria (one checkable sentence each: what a client sends and gets back). Write `qa/requirements.md` in the formats.md format, show it, and go on only after their yes.
   - Exit 1 (problems): tell the user each problem as printed and fix the file with them.
   - Settle how QA runs in the front matter (formats.md, "How API QA runs"): `api` (where it answers), `api-start` (how to start it), `contract`, `api-variables` (passwords and keys, kept out of git) and `production`. Put the test accounts, one per role, in `## QA notes`.
   - **Who may do what.** When the API has more than one kind of caller, write the `## Roles` table with the user, and split each action a role may do only on its own records into two (own, another's): BOLA lives there. [R-owasp-1]
   - **Vague criteria.** `vague` lists criteria no test can check. Propose a checkable wording; never test a guess of what it means.
2. **The API under test.** For a PR, check out its head (`gh pr checkout <N>`, in a worktree if the user's checkout has changes). `qa.mjs target --pr <N>` says where QA will run: `--url` (a preview deploy the user names), else `api:`. `qa.mjs init` makes `qa/api/` and `qa/api/bugs/` and keeps `.qa-backend/` out of git: Hurl's reports hold response bodies verbatim. [R-tool-2]
3. **Automated layers.** `qa.mjs run [--pr N] [--url URL]`. It starts the API with `api-start` when it does not answer (and stops it after), runs every kept check in `qa/api/` in one Hurl run with `--jobs 1` (files one after another, never in parallel), then the bug tests of open and fixed reports in a run of their own, then the contract layers. [R-tool-1]
   - Exit 3: Hurl is missing (a free single binary, Apache-2.0: install it as a setup step, `brew install hurl`, and run again), or the API did not answer. Never read an exit 3 as a pass.
   - `summary` counts `known` (an open bug still there), `resolved` (its test passes: looks fixed), `regressed` and `broken` (formats.md, "No expected-to-fail mark"). `failed` is what the done-check reads.
   - `replayed` says what the suite did of each criterion and role cell: `passed`, `failing` (a test failed, or an open bug names it), `none` (no test). A replayed criterion is not checked by hand again unless it is new or changed since.
   - **Contract layers**, each only when its tool is already installed and `contract:` is set, each report-only: `breaking` (oasdiff against the default branch's contract [R-tool-4]) and `fuzz` (Schemathesis's checks on the contract against the API [R-tool-3]). Never install either without asking. A Schemathesis failure is a lead, not a bug: reproduce it by hand, then it becomes a bug with its own Hurl test. Schemathesis's object-level authorization check needs two users in `schemathesis.toml` (`[auth.wfc] peers`). A load test (k6) runs only when the user asks, never on a shared or production server. [R-tool-5]
   - A kept check that fails with no change in the API that explains it is fixed (setup only) or deleted in this run, never skipped. One that fails because the API broke its criterion is a bug.
4. **Exploratory QA**, every PR. Start the `qa-backend-explorer` agent. Give it the address, the requirements file path (it reads `qa/not-bugs.md` beside it), the contract path, the PR number, today's date, the next free bug number (`next` in `qa.mjs bugs`), the `## QA notes`, whether any host is production, and what to check by hand: the criteria and role cells of `replayed.none` and `replayed.failing`, those new or changed since the last run (the requirements file's git history; what the PR's description names), and the `vague` list. For many criteria, start several explorers at once, each with its own criteria and bug-number range (next, next+100 …); each makes its own records. It writes a bug report and a failing Hurl test for each bug, keeps each passing check of a criterion no test names as a Hurl file in `qa/api/`, writes `.qa-backend/explore.md` and proposes criteria in `.qa-backend/proposed.md`. Check its reports with `qa.mjs bugs`.
   - **Judge.** Start one `qa-backend-judge` agent per bug (several at once) for every critical bug (every authorization or data-leak bug is one) and every bug the explorer marked `judgement`. Give it the report's path, the address, the requirements and contract paths, the `## QA notes` and whether the host is production; never the explorer's notes. It replays the bug on fresh test accounts and writes `.qa-backend/judge/BUG-<n>.md`. [R-prior-2] [R-prior-9]
     - `confirmed`: keep it. `adjusted <severity>`: set that severity.
     - `refuted`: set `status: wontfix`, move its test to the Trash, and add the judge's line to `qa/not-bugs.md`.
     - `unreproducible`: run its test alone (`qa.mjs bug-test <file> --repeat 3`); still failing at its check, keep it with the judge's note; else drop the report and its test.
     - `unverified`: keep it, and say under Actual what the judge could not check.
5. **Review against the requirements.** Start the `qa-backend-reviewer` agent with the PR number, the requirements file and the contract path. It writes `.qa-backend/review.md`.
6. **Rerun** `qa.mjs run` (same flags) so the new tests count, then `qa.mjs report --pr <N>`. It writes `.qa-backend/comment.md`: the summary, the trend against the last run, failing checks, each bug with its steps, the contract layers, the review, the exploration notes and the proposed criteria. `invalidBugs` names reports it left out. Show the user the proposals: a requirements file changes only after their yes.
7. **Post.** Show the user the comment. On a PR in the user's own repo: `gh pr comment <N> --body-file .qa-backend/comment.md`. Elsewhere a PR comment is seen by others: post only after their yes.
8. **Keep the suite growing.** Commit the new bug reports, their Hurl tests, the kept checks and `qa/not-bugs.md` on a branch of their own and offer a PR, so the next run replays every check and every bug found so far. For a developer fixing a bug, give the `rerun` line `qa.mjs bugs` prints for it. When a bug's test passes, the developer sets its `status: fixed`; from then on its failure is a regression.

Without a PR (QA of a running API): steps 1, 3, 4 and 6 without `--pr`; give the user `.qa-backend/comment.md` as the report.

## A minimal run

The fixture in onscope's `tests/qa-backend/fixtures/sample-api/` is a 54-line orders API with one planted bug (any signed-in user reads any order). Its `qa/` holds three things: the requirements, one kept check (`qa/api/AC2.1-create-order.hurl`), and BUG-1's report with its test. Its tests sign in with `{{ann_password}}` and `{{bob_password}}`: first write those two lines to `qa/api/local.env` (its `api-variables` file, kept out of git), with the test passwords `server.mjs` sets. Then, from that folder, `qa.mjs run` starts the server from `api-start`, and prints:

```json
{
  "ok": true,
  "summary": { "passed": 1, "failed": 0, "known": 1, "resolved": 0, "regressed": 0, "broken": 0 },
  "replayed": { "passed": ["AC2.1"], "failing": ["AC2.2"], "none": ["AC1.1", "AC1.2", "AC2.3"] },
  "failing": [],
  "layers": { "breaking": { "on": false, "why": "oasdiff is not installed" }, "fuzz": { "on": false, "why": "schemathesis is not installed" } }
}
```

`failed 0`: the done-check passes, while the report lists BUG-1 as `still there` and the explorer gets AC1.1, AC1.2 and AC2.3 to check by hand.

## What a good bug report is

One problem per report. Steps a stranger can follow with a fresh test account, each a method, a path and what was sent. Expected quotes the criterion; Actual gives the status and the fields that show the fault, never a real token or a customer's data. Severity from formats.md, by what a user loses: another user's data or a privilege a role must not have is critical.
