# qa-web

A Claude Code plugin that does QA on a web app the way a tester does. It judges the app against what was asked for: the owner's words, the requirements and the acceptance criteria. It never reads the code or the diff. It tests the whole site on every pull request and reports in one PR comment. That comment never blocks the merge.

It works alone. It needs no other plugin.

## What it checks

| Layer | How |
|---|---|
| Regression e2e | The repo's own Playwright suite, with its own config, e2e folder and sign-in. |
| Kept checks | Each hand check that passed for a criterion no test named yet, kept as a spec in the repo's suite (`e2e/ac1.2-<short>.spec.ts`), so the next run replays it and checks by hand only what is new or changed. |
| Bug tests | One test per bug found, failing until the bug is fixed. By default in `qa/bugs/`, run by qa-web in a run of their own and never by the repo's suite or its CI; the requirements can put them in the repo's e2e folder instead (`bug-tests:`, with the CI risk in [formats.md](formats.md)). |
| UI: screenshots | Each page in the requirements is compared with the last good screenshot, at a desktop size and a mobile size (Pixel 7), signed in when the requirements name a sign-in, with the requirements' masks, hidden content and fixed clock, once fonts and images have loaded. `ui-tolerance:` allows a small share of pixels to differ. Pages open with no mocks: see "Pages that need mocks" in [formats.md](formats.md) (`ui: off` turns the UI checks off). |
| UI: accessibility | Automated WCAG 2.0 to 2.2 A and AA checks by [axe](https://github.com/dequelabs/axe-core) when the repo installs `@axe-core/playwright`; a finding rated `moderate`, `serious` or `critical` fails, a `minor` one is left out. A UI spec written before version 4 checked only WCAG 2.0 and only `serious` and up, so after `qa.mjs init --refresh` a site can show findings the old spec let pass. Otherwise basic checks: images without alt text, form fields without a label, controls without a name, and a missing `lang`. Automated checks find only part of the faults; the exploratory agents check the rest by hand. |
| UI: fits the screen | No page scrolls sideways, at either size. |
| UI: no script errors | No page throws an uncaught script error from the site's own scripts while it loads. |
| Performance (optional) | [Lighthouse](https://github.com/GoogleChrome/lighthouse)'s performance score per page and size, the middle of three runs, failing under 50, when the repo already installs `lighthouse`. qa-web never installs it. |
| Security (optional) | A passive look at each page's response, against an https site only (a preview deploy): `nosniff`, framing refused, HSTS, and session-like cookies that are HttpOnly and Secure. Nothing beyond opening the page is sent. |
| Roles | Each cell of the requirements' role table (`P1/staff`), allowed and refused alike, is a check of its own. |
| Trend | The report compares the pass rate, flaky tests and checks with no test with the last run (`.qa-web/history.jsonl`). |
| Exploratory QA | Agents drive the real site like a person, in parallel, guided by named test heuristics, write bug reports with screenshots (and a short video when a still cannot show it) and repro steps, and add a bug test for each bug. A test is repaired only in its locators and waits, never in what it checks. |
| Bug judge | Critical bugs, and bugs only a person's eye can see, go to a second agent that sees only the report and tries to refute it. A refuted finding is written in `qa/not-bugs.md` so no later run raises it again. |
| Review | The PR's title, description and commits, read against the requirements. |

## Where it runs

By default it runs against the local dev server. If GitHub lists a preview deploy for the PR's head commit, it runs against that instead. You can also name an address yourself.

It starts the local server in this order:
1. the repo Playwright config's own `webServer` and `baseURL`;
2. otherwise, the `url` and `start` in the requirements file;
3. otherwise, `npm run dev` (or `npm start`) on http://localhost:3000.

The report names what answered: the preview, a server already running, a dev server or a production build. The requirements can set the server's environment (`env:`, `env-file:`) and the repo's own test command (`test:`). Before a run, qa.mjs checks that the browser is installed and says how to install it if not.

## Install

```
/plugin marketplace add thedevper/onscope
/plugin install qa@onscope
```

The web app's repo needs `@playwright/test` and a browser (`npx playwright install chromium`). qa-web uses the Playwright the repo installs; it never brings its own. For agent-style driving, install `@playwright/cli` too (optional).

## Use

Say to Claude:
- "QA PR 12"
- "QA the site against the requirements"
- "Write the acceptance criteria for the booking flow"
- "The header change in PR 12 was intended; accept the new screenshots"

On the first run, qa-web asks for the requirements if neither `qa/requirements.md` nor a file in `qa/requirements/` exists, and writes it with you. It also adds:
- `playwright.qa-web.config.mjs` at the repo root, beside the repo's own config, and `qa/qa-web-ui.spec.mjs`;
- after the first run, `qa/qa-web-ui.spec.mjs-snapshots/`, the baselines.

Commit all of them. Run output goes to `.qa-web/`, which is git-ignored.

Screenshot baselines are specific to an OS and a browser; the report says which OS this run compared and which others have baselines. Make them on the machine or CI image that runs QA. Baselines written in a run with failing checks or server errors are provisional: the report says so, and `--rebaseline` replaces them in a run of the UI checks with no server error.

## With onscope

qa-web works alone. With onscope installed too, an onscope master can start a QA worker with `--role qa`: [onscope-role.json](../onscope-role.json) declares what that worker's brief gets (the QA rules in [onscope-role.md](../onscope-role.md), the whole-site run on the PR head as a report-only done-check, and review questions). Without onscope the two files are never read.

## Files

- [formats.md](formats.md): the requirements file (`qa/requirements.md`, with its optional run keys) and the bug report (`qa/bugs/BUG-<n>-<slug>.md`).
- `skills/qa/SKILL.md` with `skills/qa/references/web.md`: the QA flow.
- `../agents/qa-web-*.md`: the exploratory tester, the bug judge and the requirements reviewer.
- `skills/qa/references/web-*.md`: the exploratory heuristics, and the dated research behind each practice taken from others.
- [CREDITS.md](CREDITS.md): whose ideas qa-web uses.
- `onscope-role.json`, `onscope-role.md`: the onscope role file and its rules, read only by onscope.
- `scripts/qa.mjs`: the mechanical steps (`requirements`, `bugs`, `init`, `target`, `run`, `bug-test`, `report`). It uses only Node's standard library plus the repo's Playwright.

## License

MIT. Playwright and playwright-cli (Apache-2.0, Microsoft) and axe-core (MPL-2.0, Deque) are used from the repo's own install and are not bundled.
