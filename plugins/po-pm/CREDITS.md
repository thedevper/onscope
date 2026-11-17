# Credits

## Ideas adapted

| Source | Author | License | What we took |
|---|---|---|---|
| [qa-web](../qa-web) `scripts/lib/formats.mjs` and its requirements format | thedevper | MIT | The parser, copied byte for byte so po-pm writes exactly what qa-web reads; the format is qa-web's version 1. |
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

No text was copied from any of these; every practice is written in our own words in `skills/po-pm/references/` and cites its source.

## Sources

Every practice cites a public article, guide, paper or book page (Christensen Institute, Strategyn, Product Talk, SVPG, Atlassian, Google's design-doc and HEART papers, Amazon, Basecamp, Bill Wake, Ron Jeffries, Agile Alliance, Dan North, Cucumber, Gojko Adzic, the Scrum Guide, Humanizing Work, Intercom, DSDM/Agile Business Consortium, Kano, Black Swan Farming, SAFe, ProdPad, Jeff Patton, Lean Startup, Martin Fowler, Amplitude, Google re:Work, What Matters, Ron Kohavi and others, Evan Miller), each with its URL and date in `skills/po-pm/references/research.md`. Only facts and ideas were taken, in our own words.

## Used, not bundled

The skills named for depth (`deliver-prd`, `mom-test`, `jobs-to-be-done`, `continuous-discovery`, `measure-experiment-design`, `foundation-okr-writer`, `map-user-flow`) are other authors' plugins, suggested through [recommend.json](recommend.json) and installed only by the user's choice; po-pm bundles none of them.
