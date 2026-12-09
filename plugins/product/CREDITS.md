# Credits

What product takes from others. It merges the earlier po-pm (product) and ux-ui (design) plugins; each part's credits are kept as they were.

# Product

## Ideas adapted

| Source | Author | License | What we took |
|---|---|---|---|
| [qa](../qa) `scripts/lib/formats.mjs` and its requirements format (first shipped as qa-web) | thedevper | MIT | The parser, copied byte for byte so product writes exactly what qa reads; the format is qa's version 1. |
| [Shape Up](https://basecamp.com/shapeup) | Ryan Singer, Basecamp | All rights reserved (free to read online) | Ideas only, in our own words: the appetite, fixed time and variable scope, rabbit holes and no-gos, the five parts of a shaped pitch. |
| [Opportunity Solution Trees](https://www.producttalk.org/opportunity-solution-trees/), [assumption testing](https://www.producttalk.org/2023/10/assumption-testing/) | Teresa Torres | All rights reserved | Ideas only: the outcome-opportunity-solution-test tree, weekly customer interviews about specific stories, testing the riskiest assumption first. |
| [The Mom Test](https://www.momtestbook.com/) | Rob Fitzpatrick | All rights reserved | Ideas only: ask about their life and the past, not your idea and the future. |
| [The New User Story Backlog is a Map](https://jpattonassociates.com/the-new-backlog/) | Jeff Patton | All rights reserved | Ideas only: the story map's backbone and release lanes, the walking skeleton. |
| [RICE](https://www.intercom.com/blog/rice-simple-prioritization-for-product-managers/) | Sean McBride, Intercom | All rights reserved | The RICE formula and its impact and confidence scales, as published. |
| [mattpocock/skills](https://github.com/mattpocock/skills) `grilling`, `to-tickets` | Matt Pocock | MIT | Ideas only: one round of numbered questions each with a recommended answer; thin vertical slices with "blocked by" links. |
| [phuryn/pm-skills](https://github.com/phuryn/pm-skills) | Paweł Huryn | MIT | Ideas only: a lean PRD with at most three questions before a draft, no "TBD"; red-teaming the load-bearing assumptions. |
| [github/spec-kit](https://github.com/github/spec-kit) | GitHub | MIT | Ideas only: at most three open clarifications; checking a spec's wording like unit tests for English. |
| [anthropics/knowledge-work-plugins](https://github.com/anthropics/knowledge-work-plugins) `product-management` | Anthropic | Apache-2.0 | Ideas only: non-goals with reasons, open questions with who answers and whether they block, metrics with target, method and date. |
| [product-on-purpose/pm-skills](https://github.com/product-on-purpose/pm-skills) | product-on-purpose | Apache-2.0 | Ideas only: criteria grouped into main path, edge and error with the user's recovery; a rate over model output is a metric, not a criterion. |
| [felipereisdev/user-stories-skill](https://github.com/felipereisdev/user-stories-skill) | Felipe Reis | MIT | Ideas only: each story needs a main-path criterion and, where it can fail, an error one. |
| [bmad-code-org/BMAD-METHOD](https://github.com/bmad-code-org/BMAD-METHOD) | BMad Code | MIT | Ideas only: a criterion states a rule with its failure path; an experiment card with success and stop lines set before it runs. |
| [gsd-build/get-shit-done](https://github.com/gsd-build/get-shit-done) | gsd-build | MIT | Ideas only: every first-release requirement in exactly one slice; accepting a release from its outcomes. |
| [nurettincoban/ai-prd-workflow](https://github.com/nurettincoban/ai-prd-workflow) | Nurettin Coban | MIT | Ideas only: an id check proves a link exists, not that it is the right one. |

Read for comparison and not adapted, because their licenses do not allow it or none is given: deanpeters/Product-Manager-Skills and Digidai/product-manager-skills (CC BY-NC-SA 4.0), claude-task-master (MIT with Commons Clause), amplitude/builder-skills (no license), Kiro (closed).

No text was copied from any of these; every practice is written in our own words in `skills/product/references/product/` and cites its source.

## Sources

Every practice cites a public article, guide, paper or book page (Christensen Institute, Strategyn, Product Talk, SVPG, Atlassian, Google's design-doc and HEART papers, Amazon, Basecamp, Bill Wake, Ron Jeffries, Agile Alliance, Dan North, Cucumber, Gojko Adzic, the Scrum Guide, Humanizing Work, Intercom, DSDM/Agile Business Consortium, Kano, Black Swan Farming, SAFe, ProdPad, Jeff Patton, Lean Startup, Martin Fowler, Amplitude, Google re:Work, What Matters, Ron Kohavi and others, Evan Miller), each with its URL and date in `skills/product/references/product/research.md`. Only facts and ideas were taken, in our own words.

## Used, not bundled

The skills named for depth (`deliver-prd`, `mom-test`, `jobs-to-be-done`, `continuous-discovery`, `measure-experiment-design`, `foundation-okr-writer`, `map-user-flow`) are other authors' plugins, suggested through [recommend.json](recommend.json) and installed only by the user's choice; product bundles none of them.

# Design

The design part (from ux-ui). Checked 2026-11-17. No code or text is copied; every idea below is written in our own words. Licences were read with `gh api repos/<owner>/<repo>` on that day.

## Ideas adapted (no text copied)
| Source | Author | License | What we took |
|---|---|---|---|
| [DESIGN.md](https://github.com/google-labs-code/design.md) | Google Labs | Apache-2.0 | the contract's front page: YAML tokens then sections in a fixed order; colours by name, value and role |
| [Design Tokens Format Module 2025.10](https://www.designtokens.org/TR/2025.10/format/) | W3C Design Tokens Community Group | W3C Community Final Specification Agreement | the token format `contract.mjs` checks |
| [frontend-design](https://github.com/anthropics/skills/blob/main/skills/frontend-design/SKILL.md) | Anthropic | Apache-2.0 | a token plan reviewed against the brief before building; naming the AI-default looks to avoid; copy rules for buttons, errors and empty states |
| [design plugin](https://github.com/anthropics/knowledge-work-plugins/tree/main/design) | Anthropic | Apache-2.0 | a handoff with tokens and every state; keeping the person's research apart from the agent's guesses |
| [impeccable](https://github.com/pbakaus/impeccable) | Paul Bakaus | Apache-2.0 (NOTICE) | P0-P3 critique severity; a cognitive-load check; the cost of checks run as hooks |
| [taste-skill](https://github.com/Leonxlnx/taste-skill) and [taste-skill-classics](https://github.com/Leonxlnx/taste-skill-classics) | Leonxlnx | MIT | the browser gate at 1440x900 and 390x844 with a round limit (as skill steps, not a hook); the variance, motion and density dials |
| [ui-skills](https://github.com/ibelick/ui-skills) | ibelick | MIT | evidence for every documented rule; plans written for another executor; review that does not edit product code |
| [ux-writing-skill](https://github.com/content-designer/ux-writing-skill) | content-designer | MIT | four standards for interface text; a voice chart; error, empty and onboarding patterns |
| [Web Interface Guidelines](https://github.com/vercel-labs/web-interface-guidelines) | Vercel | MIT | loading labels with "…", reduced motion, transform and opacity only, spinner timing, URL state, 16 px inputs |
| [Claude-Code-Game-Studios](https://github.com/Donchitos/Claude-Code-Game-Studios) | Donchitos | MIT | a game UX spec per screen, flow or HUD section |
| "LLM UI Smells" checklist (public, 2026-12-07; author and link not recorded, see issue #1049) | unknown | no license: ideas only | review questions about model-made UI (decorative labels, pulsing badges, default violet, nested cards, emoji headings, stack copy, marketing verbs, repeated hints), in our own words |
| [Nielsen Norman Group](https://www.nngroup.com/) articles | NN/g | ideas only | the ten heuristics, five users per round, research methods by phase, service blueprints |
| [Laws of UX](https://lawsofux.com/) | Jon Yablonski | ideas only | the laws as reasons in a critique |
| [GOV.UK content design](https://www.gov.uk/guidance/content-design) and [Design System](https://design-system.service.gov.uk/) | Government Digital Service | OGL / MIT, ideas only | start from the user need; proven patterns for common tasks |
| [Material 3 design tokens](https://m3.material.io/foundations/design-tokens) | Google | ideas only | reference, system and component token tiers |
| [Apple Human Interface Guidelines](https://developer.apple.com/design/human-interface-guidelines/) | Apple | ideas only | target sizes per platform, press states, gesture alternatives |
| [Android accessibility](https://developer.android.com/guide/topics/ui/accessibility/apps) | Google | ideas only | 48 dp targets, content descriptions |
| [WCAG 2.2](https://www.w3.org/TR/WCAG22/) | W3C | W3C Document License | the AA criteria and the contrast formula |
| [Xbox Accessibility Guidelines](https://learn.microsoft.com/en-us/gaming/accessibility/guidelines) and [Game Accessibility Guidelines](https://gameaccessibilityguidelines.com/) | Microsoft; the GAG authors | ideas only | game accessibility by area and by tier |
| [Refactoring UI](https://www.refactoringui.com/) | Adam Wathan, Steve Schoger | paid book, ideas only | hierarchy by weight and colour, constrained scales, tinted greys |
| [Figma MCP and Code Connect](https://github.com/figma/mcp-server-guide) | Figma | no licence: ideas only | mapping a design component to its code component |

## Used, not bundled
| Tool | Author | License | How |
|---|---|---|---|
| [Playwright MCP](https://github.com/microsoft/playwright-mcp) | Microsoft | Apache-2.0 | recommended in `recommend.json` for the browser check; installed only after a yes |
| [Chrome DevTools MCP](https://github.com/ChromeDevTools/chrome-devtools-mcp) | Google | Apache-2.0 | the same, as the alternative |
| [impeccable](https://github.com/pbakaus/impeccable), [taste-skill](https://github.com/Leonxlnx/taste-skill), [design plugin](https://github.com/anthropics/knowledge-work-plugins) | as above | as above | recommended in `recommend.json`, never vendored |
| [axe-core](https://github.com/dequelabs/axe-core) | Deque | MPL-2.0 | named for a quick accessibility scan; not bundled |
| [Style Dictionary](https://github.com/style-dictionary/style-dictionary) | Amazon and contributors | Apache-2.0 | named as the developer's build for the tokens; not bundled |
