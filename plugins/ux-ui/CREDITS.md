# Credits

What ux-ui takes from others. Checked 2026-11-17. No code or text is copied; every idea below is written in our own words. Licences were read with `gh api repos/<owner>/<repo>` on that day.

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
