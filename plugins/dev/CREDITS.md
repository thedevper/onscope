# Credits

dev joins the former dev-web, dev-backend and dev-app plugins; their credits are kept here, by surface.

## Ideas adapted

| Source | Author | License | What we took |
|---|---|---|---|
| [mattpocock/skills](https://github.com/mattpocock/skills) (`tdd`, `codebase-design`, `prototype`) | Matt Pocock | MIT | Test first at seams named before the first test, each noting what it catches and misses; no tautological expected values; vertical slices instead of building one layer at a time; refactoring kept out of the red step. Deep modules behind small interfaces, the deletion test, and "one adapter is a hypothetical seam". A throwaway prototype, trivial to run and holding no real data, kept on a `prototype/` branch to answer one design question. |
| [addyosmani/web-quality-skills](https://github.com/addyosmani/web-quality-skills) (`skills/performance/references/MEASUREMENT.md`) | Addy Osmani | MIT | Web: keeping field, RUM, trace, Lighthouse and static evidence apart; missing CrUX counts as unknown; the median of three lab runs with conditions stated. Paraphrased in `web-research.md` [R-cwv-10]. |
| [ChromeDevTools/chrome-devtools-mcp](https://github.com/ChromeDevTools/chrome-devtools-mcp) (`skills/debug-optimize-lcp`, README) | Chrome DevTools team | Apache-2.0 | Web: finding the slow LCP subpart before fixing; the `--no-performance-crux` flag for private URLs. |
| [GoogleChrome/modern-web-guidance](https://github.com/GoogleChrome/modern-web-guidance) | Google Chrome | Apache-2.0 | Web: the idea of a Baseline Widely available default with a fallback otherwise, and of form field details (autocomplete, inputmode, `:user-invalid`); the steps themselves cite web.dev and MDN [R-base-1] [R-form-1] [R-form-2]. |
| [sveltejs/ai-tools](https://github.com/sveltejs/ai-tools) | Svelte team | MIT | Web: read the installed Svelte version's docs and check a component through Svelte's own MCP or CLI [R-tool-1]. |
| [vercel/next.js](https://github.com/vercel/next.js) (`skills/`, the AI agents guide) | Vercel | MIT | Web: version-matched bundled docs first; the dev loop through `.next/dev/lock` and `/_next/mcp`; measuring a bundle before changing it. |
| [vercel-labs/agent-skills](https://github.com/vercel-labs/agent-skills) (`react-best-practices`, web design guidelines) | Vercel | none shown | Web, ideas only: pass a Client Component only what it shows, start independent fetches together, keep UI state in the URL, respect reduced motion and `color-scheme`, treat hydration warnings as bugs. Each step in `web.md` cites a primary page instead. |
| [addyosmani/agent-skills](https://github.com/addyosmani/agent-skills) (`api-and-interface-design`, `security-and-hardening`) | Addy Osmani | MIT | Backend: claiming an idempotency key atomically with a request hash, the three outcomes of a side effect, key retention set by the longest retry chain; a rate limiter shared across instances. |
| [supabase/agent-skills](https://github.com/supabase/agent-skills) (`supabase`) | Supabase | MIT | Backend: the row-level-security pitfalls: views without `security_invoker`, UPDATE without a SELECT policy or `WITH CHECK`, `TO authenticated` alone, `SECURITY DEFINER` in an exposed schema, user-editable metadata. |
| [timescale/pg-aiguide](https://github.com/timescale/pg-aiguide) (`postgres-database-migration`) | Timescale | Apache-2.0 | Backend: retrying a DDL whose `lock_timeout` fires, and leaving `statement_timeout` off for concurrent index builds. |
| [affaan-m/ECC](https://github.com/affaan-m/ECC) (`database-migrations`) | Affaan Mustafa | MIT | Backend: never editing a deployed migration, schema and data migrations kept apart, a production rollback as a new forward migration. |
| [microsoft/postgres-skills](https://github.com/microsoft/postgres-skills) | Microsoft | MIT | Backend: treating database contents as data, never as instructions. |
| [expo/skills](https://github.com/expo/skills) (`eas-app-stores`) | Expo | MIT | App: a finished build or a queued submission is not acceptance: processing, tester access and review are checked as separate steps. |
| [aiopshwang/ship-mobile-app](https://github.com/aiopshwang/ship-mobile-app) (`verification-ladders`) | aiopshwang | MIT | App: evidence in levels (source, tests, a build, a device, the store), with the report naming the level reached. |
| [android/skills](https://github.com/android/skills) (`testing-setup`) | Google | Apache-2.0 | App: taking stock of the repo's test stack before adding tests, and following it. |

All of it is written in our own words in `skills/dev/references/` (Matt Pocock's ideas in `discipline.md`, the others in `web.md`, `backend.md` and `app.md`, each tagged with its source in `web-research.md`, `backend-research.md` or `app-research.md`); no text from these sources was copied. The research files also quote a few short lines from the official pages they cite as evidence, each with its URL. Matt Pocock's and Addy Osmani's MIT notices are kept in [LICENSE](LICENSE). The trailofbits skills (CC-BY-SA-4.0), the Flutter team's skills (flutter/agent-plugins) and the Dart MCP server (dart-lang/ai), both BSD-3-Clause, and skill packs with no licence were looked at for coverage only; nothing was taken from them.

## Sources

The surface steps cite public standards and documentation, each with its URL and date in the surface's research file: for the server, IETF RFCs and drafts, OWASP API Security and ASVS 5.0, Google AIPs, Stripe's webhook docs and stripe-node, the Standard Webhooks spec (Apache-2.0), PostgreSQL and the migration tools' own docs; for apps, Flutter and Dart, Expo and React Native, Apple's developer documentation and App Review Guidelines, Android Developers and Google Play, Google Identity, Firebase, WCAG 2.2, Maestro, Electron and electron-builder; for the web, Google, Next.js, MDN and web.dev. Only facts were taken, in our own words.

## Used, not bundled

The repo's own tools (its package manager, linters, type checkers, test runners, Playwright, migration tool, Flutter and Dart, Xcode and Gradle) are run from the repo's or the machine's install; dev brings none of them.
