---
name: qa
description: QA a pull request or a running product against its requirements, never its code - a web app (Playwright regression, screenshots at mobile and desktop sizes, accessibility), a server or API (a Hurl suite, contract checks, authorization and mass-assignment probes), a mobile app (Maestro flows on the iOS Simulator, screenshot baselines, the accessibility tree) or a command-line tool, library or Claude Code plugin (scenarios in a throwaway sandbox, headless sessions under a cap); each bug becomes a failing regression test, a judge tries to refute it, then one PR comment that never blocks. Use to QA a PR, a site, an API, an app build or a release, test it like a user, or write or check acceptance criteria; ทดสอบเว็บ, ทดสอบ API, ทดสอบแอป, ทดสอบ CLI, ตรวจ QA, QA PR นี้, QA ก่อน release.
---

# qa

QA the way a tester does: from what the asker wanted, against the running product, for the whole of it, not just the part that changed. One skill, four surfaces. Each surface has its own steps, script and file formats; read only the surfaces in play.

## Pick the surface, then read its file

| Surface | What is tested | Its steps (read all of it before step 1) | Set up in a repo when it has |
|---|---|---|---|
| `web` | a web app in a browser | [references/web.md](references/web.md) | `playwright.qa-web.config.mjs` |
| `backend` | a server or API | [references/backend.md](references/backend.md) | `qa/api/` |
| `app` | a mobile app (iOS Simulator first) | [references/app.md](references/app.md) | `qa/app/` |
| `cli` | a command-line tool, script, library or Claude Code plugin | [references/cli.md](references/cli.md) | `qa/cli/` |

`node ${CLAUDE_PLUGIN_ROOT}/scripts/qa.mjs surfaces` prints the surfaces the repo has set up and those that fit it. A repo with a site and an API gets a pass of each, one after the other, sharing `qa/requirements.md` and `qa/bugs/`. When it is unclear which surface the user means, ask.

Each surface's file formats are in `${CLAUDE_PLUGIN_ROOT}/<surface>/formats.md`; read it before writing any of its files. The requirements file and the bug report are one format across the four (`qa-web: 1`, `qa-web-bug: 1`: the names stay as they are, since repos hold them). The script runs from the repo root and every command prints JSON: `qa.mjs <cmd>` in a surface's steps means `node ${CLAUDE_PLUGIN_ROOT}/scripts/qa.mjs <surface> <cmd>`. `qa.mjs run` and `qa.mjs report` with no surface run every surface set up in the repo (the done-check uses this), each with only its own options; with none set up, the one surface that fits (`surfaces` prints `runs`), and exit 2 naming the fits when none or several fit. Each surface's exploratory heuristics are in `references/<surface>-heuristics.md`, and the dated sources behind the `[R-…]` tags in `references/<surface>-research.md`.

## The rules that make it QA, on every surface

1. **Judge by the requirements, never by the code.** Read `qa/requirements.md` and every `qa/requirements/*.md`, the PR's title and description, and the running product. Never open the implementation's source, its diff or `git log -p`: a tester who reads the code tests what was built, not what was asked. What each surface may read to start the product (build files, scripts, the contract, `--help`) is in its file.
2. **Report, never block.** QA results go in one PR comment. A failing QA never fails a required check, never requests changes, never stops a merge.
3. **A kept test is never weakened to pass.** A bug test or a kept check is a claim about the product: a repair changes only how it finds, waits and sets up (each surface names what that is), never what it checks, and adds no skip or retry. A criterion that needs a different assertion goes to the owner as a proposal.
4. **Not run is not a pass.** A missing tool, a product that does not start or a build that fails is reported as not run.

## Shared by every surface's steps

**Judge verdicts** (`qa-<surface>-judge`, one agent per critical bug and per bug the explorer marked `judgement`; give it the report, never the explorer's notes):
- `confirmed`: keep it. `adjusted <severity>`: set that severity in the report.
- `refuted`: set `status: wontfix`, move its test to the Trash, and add the judge's line to `qa/not-bugs.md` (formats.md, "Known not-bugs") so no later run raises it again.
- `unreproducible`: run its test alone (`qa.mjs bug-test <file>`, with the repeat the surface names); still failing at its check, keep it with the judge's note under Actual; else drop the report and its test.
- `unverified`: keep it, and say under Actual what the judge could not check.

Proposed criteria (`.qa-<surface>/proposed.md`) are shown to the user: the requirements file changes only after their yes. A new feature's stories and criteria go in their own `qa/requirements/<feature>.md` (front matter `qa-web: 1` only), so two branches do not conflict. Without a PR, run the steps the surface's file names without `--pr` and give the user `.qa-<surface>/comment.md` as the report.

## What a good bug report is

One problem per report. Steps a stranger can follow from a fresh start (a fresh browser, test account, simulator or sandbox, as the surface says). Expected quotes the acceptance criterion; Actual says what was seen, exactly, never a real token or a customer's data. Severity from formats.md, by what the user loses, not by how hard the fix looks.
