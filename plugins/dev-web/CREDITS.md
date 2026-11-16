# Credits

## Ideas adapted

| Source | Author | License | What we took |
|---|---|---|---|
| [mattpocock/skills](https://github.com/mattpocock/skills) (`tdd`, `codebase-design`, `prototype`) | Matt Pocock | MIT | Test first at seams agreed in advance, each noting what it catches and misses; vertical slices instead of building one layer at a time; refactoring kept out of the red step. Deep modules behind small interfaces, the deletion test, and "one adapter is a hypothetical seam". A throwaway prototype, trivial to run and holding no real data, kept on a `prototype/` branch to answer one design question. |

All of it is written in our own words in `skills/dev-web/references/discipline.md`; no text was copied. Matt Pocock's MIT notice is kept in [LICENSE](LICENSE) all the same.

## Used, not bundled

The repo's own tools (its package manager, linters, type checker, test runners and Playwright) are run from the repo's install; dev-web brings none of them.
