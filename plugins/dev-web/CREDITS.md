# Credits

## Ideas adapted

| Source | Author | License | What we took |
|---|---|---|---|
| [mattpocock/skills](https://github.com/mattpocock/skills) (`tdd`, `codebase-design`, `prototype`) | Matt Pocock | MIT | Test first at seams named before the first test, each noting what it catches and misses; no tautological expected values; vertical slices instead of building one layer at a time; refactoring kept out of the red step. Deep modules behind small interfaces, the deletion test, and "one adapter is a hypothetical seam". A throwaway prototype, trivial to run and holding no real data, kept on a `prototype/` branch to answer one design question. |
| [addyosmani/web-quality-skills](https://github.com/addyosmani/web-quality-skills) (`skills/performance/references/MEASUREMENT.md`) | Addy Osmani | MIT | Keeping field, RUM, trace, Lighthouse and static evidence apart; missing CrUX counts as unknown; the median of three lab runs with conditions stated. Paraphrased in `research.md` [R-cwv-10]. |
| [ChromeDevTools/chrome-devtools-mcp](https://github.com/ChromeDevTools/chrome-devtools-mcp) (`skills/debug-optimize-lcp`, README) | Chrome DevTools team | Apache-2.0 | Finding the slow LCP subpart before fixing; the `--no-performance-crux` flag for private URLs. |
| [GoogleChrome/modern-web-guidance](https://github.com/GoogleChrome/modern-web-guidance) | Google Chrome | Apache-2.0 | The idea of a Baseline Widely available default with a fallback otherwise, and of form field details (autocomplete, inputmode, `:user-invalid`); the steps themselves cite web.dev and MDN [R-base-1] [R-form-1] [R-form-2]. |
| [sveltejs/ai-tools](https://github.com/sveltejs/ai-tools) | Svelte team | MIT | Read the installed Svelte version's docs and check a component through Svelte's own MCP or CLI [R-tool-1]. |
| [vercel/next.js](https://github.com/vercel/next.js) (`skills/`, the AI agents guide) | Vercel | MIT | Version-matched bundled docs first; the dev loop through `.next/dev/lock` and `/_next/mcp`; measuring a bundle before changing it. |
| [vercel-labs/agent-skills](https://github.com/vercel-labs/agent-skills) (`react-best-practices`, web design guidelines) | Vercel | none shown | Ideas only: pass a Client Component only what it shows, start independent fetches together, keep UI state in the URL, respect reduced motion and `color-scheme`, treat hydration warnings as bugs. Each step in `stacks.md` cites a primary page instead. |

All of it is written in our own words in `skills/dev-web/references/` (`discipline.md`, `stacks.md`, `research.md`); no text from these sources was copied. `research.md` also quotes a few short lines from the official pages it cites (Google, Next.js, Anthropic and the like) as evidence, each with its URL. Matt Pocock's and Addy Osmani's MIT notices are kept in [LICENSE](LICENSE).

## Used, not bundled

The repo's own tools (its package manager, linters, type checker, test runners and Playwright) are run from the repo's install; dev-web brings none of them.
