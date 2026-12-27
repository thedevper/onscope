# qa-backend

A Claude Code plugin that does QA on a server or API the way a tester does. It judges the API against what was asked for: the owner's words, the requirements, the acceptance criteria and the API contract. It never reads the code. It tests the whole API on every pull request and reports in one PR comment. That comment never blocks the merge.

It works alone. It needs no other plugin. It shares its two hand-off files (the requirements and the bug reports) with qa-web, so one `qa/requirements.md` serves a web app's front and its API.

## What it checks

| Layer | How |
|---|---|
| Kept checks | Each hand check that passed for a criterion no test named yet, kept as a [Hurl](https://hurl.dev) file in `qa/api/` (`AC2.1-create-order.hurl`), so the next run replays it and checks by hand only what is new or changed. Hurl is plain HTTP plus asserts, so the suite works the same for a server in Go, Python, PHP, Rust or Node. |
| Bug tests | One Hurl file per bug found (`qa/api/bugs/`), asserting the right behaviour, so it fails until the bug is fixed. The bug report's `status` decides what a failure means: an open bug still there is `known`, a fixed one that fails again at its check is `regressed` (before its check: `broken`). |
| Roles | Each cell of the requirements' role table (`P1/user`), allowed and refused alike, is a check of its own. |
| Breaking changes (optional) | [oasdiff](https://github.com/oasdiff/oasdiff) compares the contract with the default branch's copy, when it is installed. |
| Contract fuzzing (optional) | [Schemathesis](https://schemathesis.readthedocs.io) sends generated requests from the contract and checks the answers, when it is installed; each real failure becomes a bug with its own Hurl test. |
| Trend | The report compares the pass rate, known bugs and checks with no test with the last run (`.qa-backend/history.jsonl`). |
| Exploratory QA | An agent uses the running API like a client: another user's records (BOLA), admin-only actions, fields a client must not set, boundaries, state transitions, replays and races. |
| Bug judge | Critical bugs, and bugs no single test can show, go to a second agent that sees only the report, replays it on fresh test accounts and tries to refute it. |
| Review | The PR's title, description and commits, and its contract change, read against the requirements. |

It never writes to a host listed under `production:`: the suite refuses to run there, and the agents send only GET and HEAD.

## Install

```
/plugin marketplace add thedevper/onscope
/plugin install qa@onscope
```

It needs [Hurl](https://hurl.dev) (a free single binary, Apache-2.0) on PATH. oasdiff and Schemathesis are used when installed; qa-backend never installs them.

## Use

Say to Claude:
- "QA the API in PR 12"
- "QA the orders API against the requirements"
- "Write acceptance criteria for the refund endpoint"
- "Check BUG-3 is fixed"

On the first run, qa-backend asks for the requirements if neither `qa/requirements.md` nor a file in `qa/requirements/` exists and writes it with you, with `api:` (where the API answers) and `api-start:` (how to start it). It adds `qa/api/` and `qa/api/bugs/`; commit them. Run output goes to `.qa-backend/`, which is git-ignored: it holds response bodies.

## A minimal run

onscope's `tests/qa/backend/fixtures/sample-api/` is a tiny orders API with one planted bug: any signed-in user reads any order. Its `qa/` holds the requirements, one kept check and BUG-1 with its test. With the two test passwords from its `server.mjs` in `qa/api/local.env` (its `api-variables` file), `qa.mjs run` there starts the server, then reports 1 passed, 0 failed and 1 known bug; the PR comment lists BUG-1 as still there with its steps. The skill shows the full output.

## With onscope

qa-backend works alone. With onscope installed too, an onscope master can start a QA worker with `--role qa`: [onscope-role.json](../onscope-role.json) declares what that worker's brief gets (the rules in [onscope-role.md](../onscope-role.md), the whole-API run on the PR head as a report-only done-check, and review questions). Without onscope the two files are never read.

## Files

- [formats.md](formats.md): the requirements file (with qa-backend's run keys), the Hurl tests and the bug report.
- `skills/qa/SKILL.md` with `skills/qa/references/backend.md`: the QA flow.
- `../agents/qa-backend-*.md`: the exploratory tester, the bug judge and the requirements reviewer.
- `skills/qa/references/backend-*.md`: the exploratory heuristics, and the dated research behind each practice taken from others.
- [CREDITS.md](CREDITS.md): whose ideas qa-backend uses.
- `onscope-role.json`, `onscope-role.md`: the onscope role file and its rules, read only by onscope.
- `scripts/qa.mjs`: the mechanical steps (`requirements`, `bugs`, `init`, `target`, `run`, `bug-test`, `report`). It uses only Node's standard library plus Hurl.

## License

MIT. Hurl (Apache-2.0), Schemathesis (MIT) and oasdiff (Apache-2.0) are used from the user's own install and are not bundled.
