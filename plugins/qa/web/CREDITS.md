# Credits

What qa-web takes from others. Checked 2026-11-17. No text is copied; every idea below is written in our own words. The dated sources are in [skills/qa/references/web-research.md](../skills/qa/references/web-research.md).

## Ideas adapted (no text copied)
| Source | Author | License | What we took |
|---|---|---|---|
| [qa-explore](https://github.com/victoraguilarsantamariadev/qa-explore) | Víctor Aguilar Santamaría | MIT | a test repair changes how it finds and waits, never what it checks; findings re-checked by an agent that did not make them; rejected findings kept as notes read before the next run |
| [qualiow exploratory testing skills](https://github.com/willcoliveira/qualiow-exploratory-testing-skills) | William Oliveira | MIT | a bug judge that tries to refute first, its five verdicts, evidence only on production, and the lower severity when unsure |
| [agentic-test-explorer](https://github.com/srbarrios/agentic-test-explorer) | Oscar Barrios | MIT | exploring as different kinds of user |
| [Heuristic Test Strategy Model](https://www.developsense.com/resource/htsm.pdf) | J. Bach | ideas only | the product elements (SFDIPOT) to look at |
| [FEW HICCUPPS](https://infinum.com/handbook/qa/testing/heuristics-in-testing) | Michael Bolton (oracles); Infinum handbook | ideas only | naming the oracle behind a finding no requirement covers |
| [Test Heuristics Cheat Sheet](https://www.ministryoftesting.com/articles/test-heuristics-cheat-sheet) | Elisabeth Hendrickson, J. Lyndsay, Dale Emery | ideas only | count 0/1/many, Goldilocks, CRUD, interrupt, starve, follow the data, several users, flood |
| [Playwright docs](https://playwright.dev/docs/intro) and [playwright-cli](https://github.com/microsoft/playwright-cli) | Microsoft | Apache-2.0, ideas only | no `networkidle`, retained traces, `--repeat-each`, ARIA snapshots, `maxDiffPixelRatio`, session video posted with `gh --attach` |
| [Argos docs](https://argos-ci.com/docs/playwright) | Argos | ideas only | waiting for fonts, images and `aria-busy` before a screenshot |
| [BackstopJS](https://github.com/garris/BackstopJS) | Garris | MIT, ideas only | baselines rendered where they are compared |
| [Playwright best practices skill](https://github.com/currents-dev/playwright-best-practices-skill) | Currents.dev | MIT, ideas only | a pixel tolerance near 0.01 for content pages |
| [Lighthouse CI](https://github.com/GoogleChrome/lighthouse-ci) | Google | Apache-2.0, ideas only | several Lighthouse runs, since one varies |
| Deque, GDS and DWP accessibility studies (see research.md) | Deque; UK Government Digital Service; UK DWP | ideas only | automated accessibility checks find only part of the faults |
| [pstack](https://github.com/cursor/plugins/tree/main/pstack) (cursor/plugins) | Lauren Tan | MIT, ideas only | a feature map in the app's repo, read before testing and kept true by whoever walks it; a path that no longer reaches its feature reported as a finding of its own |
| "LLM UI Smells" checklist (public, 2026-12-07; author and link not recorded, see issue #1049) | unknown | no license: ideas only | questions about screens that look model-made (decorative labels, pulsing badges, default violet, nested cards, emoji headings, stack copy, marketing verbs, repeated hints), in our own words |

## Used, not bundled
Playwright and playwright-cli (Apache-2.0, Microsoft), axe-core and `@axe-core/playwright` (MPL-2.0, Deque) and Lighthouse (Apache-2.0, Google) are used from the web app's own install. None is bundled or linked.
