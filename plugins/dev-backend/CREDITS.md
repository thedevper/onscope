# Credits

## Ideas adapted

| Source | Author | License | What we took |
|---|---|---|---|
| [mattpocock/skills](https://github.com/mattpocock/skills) (`tdd`, `codebase-design`, `prototype`) | Matt Pocock | MIT | Test first at seams agreed in advance, each noting what it catches and misses; vertical slices instead of building one layer at a time; refactoring kept out of the red step. Deep modules behind small interfaces, the deletion test, and "one adapter is a hypothetical seam". A throwaway prototype on a `prototype/` branch to answer one design question. |

All of it is written in our own words in `skills/dev-backend/references/discipline.md`; no text was copied. Matt Pocock's MIT notice is kept in [LICENSE](LICENSE) all the same.

## Sources

The stack steps cite public standards and documentation (IETF RFCs and drafts, OWASP, Google AIPs, PostgreSQL, the migration tools' own docs and others), each with its URL and date in `skills/dev-backend/references/research.md`. Only facts were taken, in our own words.

## Used, not bundled

The repo's own tools (its package manager, linters, type checkers, test runners and migration tool) are run from the repo's install; dev-backend brings none of them.
