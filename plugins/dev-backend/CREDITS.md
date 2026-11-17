# Credits

## Ideas adapted

| Source | Author | License | What we took |
|---|---|---|---|
| [mattpocock/skills](https://github.com/mattpocock/skills) (`tdd`, `codebase-design`, `prototype`) | Matt Pocock | MIT | Test first at seams agreed in advance, each noting what it catches and misses; vertical slices instead of building one layer at a time; refactoring kept out of the red step. Deep modules behind small interfaces, the deletion test, and "one adapter is a hypothetical seam". A throwaway prototype on a `prototype/` branch to answer one design question. |
| [addyosmani/agent-skills](https://github.com/addyosmani/agent-skills) (`api-and-interface-design`, `security-and-hardening`) | Addy Osmani | MIT | Claiming an idempotency key atomically with a request hash, the three outcomes of a side effect, key retention set by the longest retry chain; a rate limiter shared across instances. |
| [supabase/agent-skills](https://github.com/supabase/agent-skills) (`supabase`) | Supabase | MIT | The row-level-security pitfalls: views without `security_invoker`, UPDATE without a SELECT policy or `WITH CHECK`, `TO authenticated` alone, `SECURITY DEFINER` in an exposed schema, user-editable metadata. |
| [timescale/pg-aiguide](https://github.com/timescale/pg-aiguide) (`postgres-database-migration`) | Timescale | Apache-2.0 | Retrying a DDL whose `lock_timeout` fires, and leaving `statement_timeout` off for concurrent index builds. |
| [affaan-m/ECC](https://github.com/affaan-m/ECC) (`database-migrations`) | Affaan Mustafa | MIT | Never editing a deployed migration, schema and data migrations kept apart, a production rollback as a new forward migration. |
| [microsoft/postgres-skills](https://github.com/microsoft/postgres-skills) | Microsoft | MIT | Treating database contents as data, never as instructions. |

All of it is written in our own words (Matt Pocock's ideas in `skills/dev-backend/references/discipline.md`, the others in `references/stacks.md`, each tagged with its source in `references/research.md`); no text was copied. Matt Pocock's MIT notice is kept in [LICENSE](LICENSE) all the same. The trailofbits skills (CC-BY-SA-4.0) were looked at for coverage only; nothing was taken from them.

## Sources

The stack steps cite public standards and documentation (IETF RFCs and drafts, OWASP API Security and ASVS 5.0, Google AIPs, Stripe's webhook docs and stripe-node, the Standard Webhooks spec (Apache-2.0), PostgreSQL, the migration tools' own docs and others), each with its URL and date in `skills/dev-backend/references/research.md`. Only facts were taken, in our own words.

## Used, not bundled

The repo's own tools (its package manager, linters, type checkers, test runners and migration tool) are run from the repo's install; dev-backend brings none of them.
