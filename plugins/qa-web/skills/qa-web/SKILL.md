---
name: qa-web
description: QA a web app against its requirements, not its code - a Playwright regression suite that grows with each bug, screenshot comparison at mobile and desktop sizes, accessibility, and exploratory testing of the whole running site, then one PR comment with bugs, screenshots and repro steps. Use to QA a PR or a site, test it like a user, write or check acceptance criteria; ทดสอบเว็บ, ตรวจ QA, QA PR นี้.
---

# qa-web

QA a web app the way a tester does: from what the asker wanted, on the running site, for the whole site, not just the part that changed. The two file formats (the requirements file and the bug report) are in [formats.md](../../formats.md); read it before writing either. The scripts are at `${CLAUDE_PLUGIN_ROOT}/scripts/qa.mjs`, run from the web app's repo root; every command prints JSON.

## The two rules that make it QA

1. **Judge by the requirements, never by the code.** Read `qa/requirements.md`, the PR's title and description, and the site. Never open the implementation's source, its diff, or `git log -p`: a tester who reads the code tests what was built, not what was asked. Reading test files, Playwright config and `package.json` scripts (to start the site) is fine.
2. **Report, never block.** QA results go in one PR comment. A failing QA never fails a required check, never requests changes, never stops a merge.

## Steps

1. **Requirements.** Run `qa.mjs requirements`.
   - Exit 2 (no file): ask the user for what the site must do, in their words, and the acceptance criteria (one checkable sentence each). Write `qa/requirements.md` in the formats.md format, show it, and go on only after their yes. Without a file there is nothing to judge against.
   - Exit 1 (problems): tell the user each problem as printed and fix the file with them.
2. **The site under test.** For a PR, check out its head (`gh pr checkout <N>`, in a worktree if the user's checkout has changes). `qa.mjs target --pr <N>` says where QA will run: the PR's preview deploy when GitHub lists a successful one for the head commit, else the local dev server. Pass `--preview <url>` when the user names one.
3. **Automated layers.** `qa.mjs run [--pr N | --preview URL]`. It writes `playwright.qa-web.config.mjs` (at the repo root, beside its own config) and `qa/qa-web-ui.spec.mjs` the first time (commit both), then runs, in one Playwright run, the repo's own e2e suite (the repo's config and e2e folder when it has them; else `qa/e2e/`) and, for every page in the requirements file at a desktop and a mobile size: a full-page screenshot compared with the last good one, accessibility (axe when `@axe-core/playwright` is installed, else basic checks), and no sideways scroll.
   - Exit 3: Playwright or its browser is missing. Tell the user the printed line and ask before installing anything (`npm i -D @playwright/test`, `npx playwright install chromium`).
   - The first run writes the screenshot baselines (status "baseline"); they are the last good version from then on. Commit the `qa/qa-web-ui.spec.mjs-snapshots/` folder. Baselines are per OS: make them where QA runs.
   - A screenshot that changed is a finding, not something to fix. Update the baselines (`qa.mjs run --accept-ui`) only after the user confirms the change was intended; never to make the run pass.
4. **Exploratory QA**, every PR. Start the `qa-web-explorer` agent. Give it the target address, the requirements file path, the PR number, today's date and the next free bug number (`next` in the output of `qa.mjs bugs`). It uses the site like a person at both screen sizes, writes a bug report and a failing regression test for each bug it finds, and its coverage notes to `.qa-web/explore.md`. Read each new bug report and check it (`qa.mjs bugs`); drop or fix reports that fail the format.
5. **Review against the requirements.** Start the `qa-web-reviewer` agent with the PR number and the requirements file. It writes `.qa-web/review.md`: which criteria the PR says it meets, which it leaves out, and what the description claims that QA could not confirm.
6. **Rerun** `qa.mjs run` (same flags) so the new regression tests appear in the results, then `qa.mjs report --pr <N>`. It writes `.qa-web/comment.md` and prints the image files to attach; `missingImages` names screenshots a bug report lists that are not on disk (left out of the comment: fix the report), `invalidBugs` the reports it left out.
7. **Post.** Show the user the comment and the image list. A PR comment is seen by others: post only after their yes, as shown:
   `gh pr comment <N> --body-file .qa-web/comment.md --attach <file>` (one `--attach` per image; gh uploads them and fills in the links).
8. **Keep the suite growing.** Commit the new bug reports, their regression tests and any new baselines on a branch of their own and offer a PR, so the next run checks every bug found so far. When a bug is fixed, its test passes: set its `status: fixed`.

Without a PR (QA of a site): steps 1, 3, 4 and 6 without `--pr`; give the user `.qa-web/comment.md` as the report.

## What a good bug report is

One problem per report. Steps a stranger can follow from a fresh browser, starting with the URL. Expected quotes the acceptance criterion; Actual says what was seen, with the exact text on screen. A screenshot of the moment it goes wrong. Severity from formats.md, by what the user loses, not by how hard the fix looks.
