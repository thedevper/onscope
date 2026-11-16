# qa-web

A Claude Code plugin that does QA on a web app the way a tester does. It judges the app against what was asked for: the owner's words, the requirements and the acceptance criteria. It never reads the code or the diff. It tests the whole site on every pull request and reports in one PR comment. That comment never blocks the merge.

It works alone. It needs no other plugin.

## What it checks

| Layer | How |
|---|---|
| Regression e2e | The repo's own Playwright suite, with its own config and e2e folder. It grows by one failing test for every bug found. |
| UI: screenshots | Each page in the requirements is compared with the last good screenshot, at a desktop size and a mobile size (Pixel 7). |
| UI: accessibility | [axe](https://github.com/dequelabs/axe-core) WCAG A/AA checks when the repo installs `@axe-core/playwright`. Otherwise basic checks: images without alt text, form fields without a label, controls without a name, and a missing `lang`. |
| UI: fits the screen | No page scrolls sideways, at either size. |
| Exploratory QA | An agent drives the real site like a person, writes bug reports with screenshots and repro steps, and adds a regression test for each bug. |
| Review | The PR's title, description and commits, read against the requirements. |

## Where it runs

By default it runs against the local dev server. If GitHub lists a preview deploy for the PR's head commit, it runs against that instead. You can also name an address yourself.

It starts the local server in this order:
1. the repo Playwright config's own `webServer` and `baseURL`;
2. otherwise, the `url` and `start` in the requirements file;
3. otherwise, `npm run dev` (or `npm start`) on http://localhost:3000.

## Install

```
/plugin marketplace add thedevper/onscope
/plugin install qa-web@onscope
```

The web app's repo needs `@playwright/test` and a browser (`npx playwright install chromium`). qa-web uses the Playwright the repo installs; it never brings its own. For agent-style driving, install `@playwright/cli` too (optional).

## Use

Say to Claude:
- "QA PR 12"
- "QA the site against the requirements"
- "Write the acceptance criteria for the booking flow"
- "The header change in PR 12 was intended; accept the new screenshots"

On the first run, qa-web asks for the requirements if `qa/requirements.md` does not exist, and writes it with you. It also adds:
- `playwright.qa-web.config.mjs` at the repo root, beside the repo's own config, and `qa/qa-web-ui.spec.mjs`;
- after the first run, `qa/qa-web-ui.spec.mjs-snapshots/`, the baselines.

Commit all of them. Run output goes to `.qa-web/`, which is git-ignored.

Screenshot baselines are specific to an OS and a browser. Make them on the machine or CI image that runs QA.

## With onscope

qa-web works alone. With onscope installed too, an onscope master can start a QA worker with `--role qa-web`: [onscope-role.json](onscope-role.json) declares what that worker's brief gets (the QA rules in [onscope-role.md](onscope-role.md), the whole-site run on the PR head as a report-only done-check, and review questions). Without onscope the two files are never read.

## Files

- [formats.md](formats.md): the requirements file (`qa/requirements.md`) and the bug report (`qa/bugs/BUG-<n>-<slug>.md`).
- `skills/qa-web/SKILL.md`: the QA flow.
- `agents/`: the exploratory tester and the requirements reviewer.
- `onscope-role.json`, `onscope-role.md`: the onscope role file and its rules, read only by onscope.
- `scripts/qa.mjs`: the mechanical steps (`requirements`, `bugs`, `init`, `target`, `run`, `report`). It uses only Node's standard library plus the repo's Playwright.

## License

MIT. Playwright and playwright-cli (Apache-2.0, Microsoft) and axe-core (MPL-2.0, Deque) are used from the repo's own install and are not bundled.
