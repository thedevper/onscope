# qa-cli

A Claude Code plugin that does QA on a command-line tool, a script, a library or a Claude Code plugin the way a tester does. It judges the tool against what was asked for: the owner's words, the requirements and the acceptance criteria. It never reads the code. Every test runs the real tool in a throwaway home, config dir and git repo, so nothing reaches your own `~/.claude`, `~/.config` or `~/.gitconfig`. It reports in one PR comment, which never blocks the merge.

It works alone. It needs no other plugin. It shares its two hand-off files (the requirements and the bug reports) with qa-web and qa-backend.

## What it checks

| Layer | How |
|---|---|
| Kept checks | Each hand check that passed for a criterion no test named yet, kept as a shell or Node scenario in `qa/cli/` (`AC1.2-add-empty.sh`), so the next run replays it and checks by hand only what is new or changed. |
| Bug tests | One scenario per bug found (`qa/cli/bugs/`), asserting the right behaviour after a `QA-CHECK` line, so it fails until the bug is fixed. The bug report's `status` decides what a failure means: an open bug still there is `known`, a fixed one that fails again at its check is `regressed`. |
| Sandbox | Each scenario gets its own `HOME`, `CLAUDE_CONFIG_DIR`, XDG dirs, git config and git repo, an environment with only `PATH` and the names you allow, and a time limit. It is removed after. |
| Claude Code plugins | With `cli-plugin:` set, a `claude` call in a scenario (any but a free one such as `claude plugin validate`) starts a real headless session with the plugin loaded, a spending cap per session and a cap on sessions per run. |
| Trend | The report compares the pass rate, known bugs, checks with no test and sessions spent with the last run (`.qa-cli/history.jsonl`). |
| Exploratory QA | An agent uses the tool like a user, in a sandbox: arguments, exit codes, stdin and no terminal, missing or broken config, paths, signals, repeats and concurrent runs, and for a plugin its skills, commands and hooks. |
| Bug judge | Critical bugs, and bugs no single test can show, go to a second agent that sees only the report, replays it in a fresh sandbox and tries to refute it. |
| Review | The PR's title, description and commits, and its user-facing docs, read against the requirements. |

## What it costs

A full pass starts several agents: plan on tens of minutes. For a Claude Code plugin each headless session is paid; a run spends at most `cli-sessions` × `cli-budget-usd` (10 × $0.50 by default), and the report says what it used. Use the full pass before a release or on a PR that changes behaviour; the kept suite alone is cheap enough to run often.

## Install

```
/plugin marketplace add thedevper/onscope
/plugin install qa@onscope
```

It needs Node 20 or later and bash. To test a Claude Code plugin it needs Claude Code on PATH and a sign-in token for the sandbox (`claude setup-token`, then name `CLAUDE_CODE_OAUTH_TOKEN` under `cli-env:`).

## Use

Say to Claude:
- "QA the CLI in PR 12"
- "QA this plugin before the release"
- "Write acceptance criteria for the export command"
- "Check BUG-3 is fixed"

On the first run, qa-cli asks for the requirements if neither `qa/requirements.md` nor a file in `qa/requirements/` exists and writes it with you, with `cli:` (how to run the tool). It adds `qa/cli/` and `qa/cli/bugs/`; commit them. Run output goes to `.qa-cli/`, which is git-ignored.

## A minimal run

onscope's `tests/qa/cli/fixtures/sample-cli/` is a tiny notes tool with one planted bug: `notes add` with no text saves an empty note. Its `qa/` holds the requirements, one kept check and BUG-1 with its test. `qa.mjs run` there reports 1 passed, 0 failed and 1 known bug; the PR comment lists BUG-1 as still there with its steps. The skill shows the full output.

## With onscope

qa-cli works alone. With onscope installed too, an onscope master can start a QA worker with `--role qa`: [onscope-role.json](../onscope-role.json) declares what that worker's brief gets (the rules in [onscope-role.md](../onscope-role.md), the suite run on the PR head as a report-only done-check, and review questions). Without onscope the two files are never read.

## Files

- [formats.md](formats.md): the requirements file (with qa-cli's run keys), the sandbox, the scenarios and the bug report.
- `skills/qa/SKILL.md` with `skills/qa/references/cli.md`: the QA flow and its cost.
- `../agents/qa-cli-*.md`: the exploratory tester, the bug judge and the requirements reviewer.
- `skills/qa/references/cli-*.md`: the exploratory heuristics, and the dated research behind each practice taken from others.
- [CREDITS.md](CREDITS.md): whose ideas qa-cli uses.
- `onscope-role.json`, `onscope-role.md`: the onscope role file and its rules, read only by onscope.
- `scripts/qa.mjs`: the mechanical steps (`requirements`, `bugs`, `init`, `sandbox`, `run`, `bug-test`, `report`); `scripts/claude-shim.mjs`: the sandbox's `claude`. Node's standard library only.
- `evals/`: a `claude plugin eval` case.

## License

MIT.
