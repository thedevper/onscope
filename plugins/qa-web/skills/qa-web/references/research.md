# Research behind the qa-web practices

Read this only to check why a practice in the skill, the agents, `heuristics.md` or the generated test files says what it says, or when a source may have moved on. Each line is a practice with its source, the page's own date (or "no date shown" when the page gives no full date) and the day it was read. Every practice that came from outside qa-web names its line here by its tag, for example `[R-pw-1]`. Sources without a licence that allows copying (the heuristics, the vendor pages) are used for ideas only, in our own words; see `CREDITS.md`. Re-check a line older than about a year, or any line whose tool's major version has changed since, before relying on it.

## Playwright (read 2026-11-17)
- **[R-pw-1]** `waitForLoadState('networkidle')` is discouraged for testing: rely on web assertions to judge when a page is ready. — https://playwright.dev/docs/api/class-page#page-wait-for-load-state (no date shown)
- **[R-pw-2]** Playwright's stock test healer (test agents, since 1.56) edits assertions and expected values to make a failing test pass, and falls back to `test.fixme()`. — https://github.com/microsoft/playwright/blob/main/packages/playwright/src/agents/playwright-test-healer.agent.md (2026-04-27), https://playwright.dev/docs/test-agents (no date shown)
- **[R-pw-3]** The accessibility guide scans with the tags `wcag2a`, `wcag2aa`, `wcag21a` and `wcag21aa`, and says automated tests cannot find every accessibility problem: manual checks stay needed. — https://playwright.dev/docs/accessibility-testing (no date shown)
- **[R-pw-4]** `trace: 'retain-on-failure'` keeps a trace only for a test that failed; the trace viewer opens it with `npx playwright show-trace <file>`. 1.59 added `'retain-on-failure-and-retries'`. — https://playwright.dev/docs/trace-viewer (no date shown), https://playwright.dev/docs/release-notes (1.59 on 2026-04-01)
- **[R-pw-5]** The page's `pageerror` event fires for each exception the page does not catch; 1.56 added `page.pageErrors()` with the same errors. — https://playwright.dev/docs/api/class-page#page-event-page-error (no date shown), https://playwright.dev/docs/release-notes (1.56 on 2025-10-06)
- **[R-pw-6]** `toMatchAriaSnapshot` compares a page's accessibility tree as YAML, matches partly (regular expressions, only the children listed), and keeps one snapshot for every browser. — https://playwright.dev/docs/aria-snapshots (no date shown)
- **[R-pw-7]** `--repeat-each <N>` runs each test N times, which Playwright calls useful for finding flaky tests. — https://playwright.dev/docs/test-cli (no date shown), https://playwright.dev/docs/api/class-testproject (no date shown)
- **[R-pw-8]** `toHaveScreenshot` takes `maxDiffPixelRatio`, the share of pixels that may differ; rendering differs with the OS, browser, fonts and hardware, so tests run in the same environment the baselines were made in. — https://playwright.dev/docs/test-snapshots (no date shown), https://playwright.dev/docs/api/class-pageassertions (no date shown)
- **[R-pw-9]** The latest Playwright is 1.65.0, and in it `test.skip`, `fixme`, `fail` and `slow` take only a description; a bare `test.fail()` is unchanged. — https://playwright.dev/docs/release-notes (1.65 on 2026-11-05)
- **[R-cli-1]** playwright-cli's test-generation guide: never wait for `networkidle`; when it is unclear whether the app changed on purpose or broke, stop and ask the user. — https://github.com/microsoft/playwright-cli/blob/main/skills/playwright-cli/references/test-generation.md (2026-11-11)
- **[R-cli-2]** playwright-cli records a video of a session (`video-start`, `video-stop`), and its PR-attachments guide posts a `.webm` with `gh pr comment --attach`; GitHub takes 10 MB per file on a free plan. — https://github.com/microsoft/playwright-cli/tree/main/skills/playwright-cli/references (no date shown), https://cli.github.com/manual/gh_pr_comment (no date shown)

## Screenshots (read 2026-11-17)
- **[R-shot-1]** Before a screenshot, wait for web fonts (`document.fonts.ready`), for images to finish loading, and for nothing marked `aria-busy="true"`. — https://argos-ci.com/docs/playwright (no date shown)
- **[R-shot-2]** Render baselines in Docker, on the OS that compares them, so a baseline made on a laptop does not fail on CI (BackstopJS `--docker`). — https://github.com/garris/BackstopJS (2026-10-10)
- **[R-shot-3]** A `maxDiffPixelRatio` near 0.01 suits content pages whose text antialiases a little differently between runs. — https://github.com/currents-dev/playwright-best-practices-skill (2026-11-08)

## Accessibility (read 2026-11-17)
- **[R-a11y-1]** axe-core tags each rule by WCAG version and level: `wcag2a`, `wcag2aa`, `wcag21a`, `wcag21aa`, `wcag22aa`. — https://github.com/dequelabs/axe-core/blob/develop/doc/API.md (no date shown)
- **[R-a11y-2]** Automated testing found 57% of accessibility issues by count in Deque's study of 13,000 pages; the rest need a person. — https://www.deque.com/blog/automated-testing-study-identifies-57-percent-of-digital-accessibility-issues/ (2021-03-10), https://www.deque.com/automated-accessibility-coverage-report/ (2025-11-11)
- **[R-a11y-3]** On a page with 142 planted barriers, the best single automated tool found about 30–40%, and ten tools together 71%. — https://accessibility.blog.gov.uk/2017/02/24/what-we-found-when-we-tested-tools-on-the-worlds-least-accessible-webpage/ (2017-02-24), https://accessibility-manual.dwp.gov.uk/tools-and-resources/automated-accessibility-testing (no date shown)
- **[R-a11y-4]** axe-core rates each finding `minor`, `moderate`, `serious` or `critical`. Our choice from the survey (B3): fail on `moderate` and up, and leave out only `minor`. — https://github.com/dequelabs/axe-core/blob/develop/doc/API.md (no date shown)

## Performance (read 2026-11-17)
- **[R-perf-1]** Lighthouse scores vary from run to run; Lighthouse CI runs it several times to reduce that variance. — https://github.com/GoogleChrome/lighthouse-ci (no date shown)

## Agents that test (read 2026-11-17)
- **[R-agent-1]** A repair of a failing test may change how it finds and waits for things (locators, waits, setup), never what it checks (its assertions); a second look confirms no assertion moved. — https://github.com/victoraguilarsantamariadev/qa-explore (2026-09-28)
- **[R-agent-2]** A finding is re-checked by an agent that did not make it, which sees only the finding and its evidence; a rejected finding becomes a one-line note read before the next exploration, so it is not raised again. — same page
- **[R-agent-3]** A bug judge tries to refute the bug and needs positive counter-evidence to reject it; it answers confirmed, confirmed with a changed severity, refuted, unreproducible or unverified, with how it checked; on a live production site it judges by the evidence only, never repeating steps that change data; when unsure of a severity, it picks the lower one. — https://github.com/willcoliveira/qualiow-exploratory-testing-skills (2026-11-17)
- **[R-agent-4]** The main risks of AI-fixed tests are weakened or made-up assertions and a fix judged on one passing run. — https://testdino.com/blog/fixing-playwright-tests-with-ai (2026-10-12)
- **[R-agent-5]** Explore as different people: a new user, a power user, an adversarial user, a user with assistive technology, a user with a lot of data. — https://github.com/srbarrios/agentic-test-explorer (2026-10-19)

## Exploratory heuristics (read 2026-11-17)
- **[R-heur-1]** The Heuristic Test Strategy Model: product elements SFDIPOT (structure, function, data, interfaces, platform, operations, time) and the techniques function, domain, stress, flow, scenario, claims, user, risk and tool-supported testing. — https://www.developsense.com/resource/htsm.pdf (2024-02-08)
- **[R-heur-2]** FEW HICCUPPS names the oracles for "this looks wrong" when no requirement says so: familiar problems, explainability, the world; history, image, comparable products, claims, users' desires, the product itself, purpose, statutes and standards. — https://infinum.com/handbook/qa/testing/heuristics-in-testing (2022-09-19)
- **[R-heur-3]** The Test Heuristics Cheat Sheet: data type attacks, Goldilocks (too big, too small, just right), count 0, 1 and many, CRUD, follow the data, interruptions, starvation, multiple users, flooding, sequences, state analysis. — https://www.ministryoftesting.com/articles/test-heuristics-cheat-sheet (2022-03-31)

## Tools (read 2026-11-17)
- **[R-tool-1]** Octomind, which generated and auto-fixed Playwright tests, closed: its product went off at the end of May 2026. — https://octomind.dev/blog/a-letter-to-our-users-customers-and-readers/ (2026-04-23)
- **[R-tool-2]** Momentic is a closed, hosted service whose locators are resolved by AI on every run. — https://momentic.ai/blog/self-healing-test-automation-guide (no date shown), https://momentic.ai/pricing (no date shown)
- **[R-tool-3]** Lost Pixel's repository is archived. — https://github.com/lost-pixel/lost-pixel (2026-04-22)
- **[R-tool-4]** Shortest runs plain-English tests through an LLM on each run; its last npm release is 0.4.9. — https://www.npmjs.com/package/@antiwork/shortest (2025-04-01)
- **[R-tool-5]** Chrome DevTools MCP gives an agent performance traces, network and console; it sends usage statistics by default (`--no-usage-statistics`) and may look trace URLs up in CrUX (`--no-performance-crux`). — https://github.com/ChromeDevTools/chrome-devtools-mcp (2026-11-17)
- **[R-tool-6]** The ZAP baseline scan spiders a site and runs passive rules only, with no attacks. — https://github.com/zaproxy/action-baseline (2026-11-11)
- **[R-tool-7]** `@axe-core/playwright` runs axe inside a Playwright test. — https://github.com/dequelabs/axe-core-npm (2026-11-16)
- **[R-tool-8]** `@playwright/cli` installs its own agent skill with `playwright-cli install --skills`. — https://github.com/microsoft/playwright-cli (2026-11-16)

## Feature map (read 2026-11-23)
- **[R-pstack-1]** pstack's verification map keeps, in the app's repo, one entry per feature with how a user gets to it, its preconditions and its traps, read before driving the app and updated by whoever finds it wrong; an unreachable path is reported with the step tried, never passed by another way. Ideas only, in our own words: we keep navigation alone (no expected results), and a lost path is a finding of its own. — https://github.com/cursor/plugins/tree/main/pstack/skills/create-verification-skill (2026-07-30); talk: Lauren Tan, "All Code Is Slop (Except Mine)", AI Engineer Code Summit, November 2026
