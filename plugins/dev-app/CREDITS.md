# Credits

## Ideas adapted

| Source | Author | License | What we took |
|---|---|---|---|
| [mattpocock/skills](https://github.com/mattpocock/skills) (`tdd`, `codebase-design`, `prototype`) | Matt Pocock | MIT | Test first at seams agreed in advance, each noting what it catches and misses; vertical slices instead of building one layer at a time; refactoring kept out of the red step. Deep modules behind small interfaces and the deletion test. A throwaway prototype on a `prototype/` branch to answer one design question. |
| [expo/skills](https://github.com/expo/skills) (`eas-app-stores`) | Expo | MIT | A finished build or a queued submission is not acceptance: processing, tester access and review are checked as separate steps. |
| [aiopshwang/ship-mobile-app](https://github.com/aiopshwang/ship-mobile-app) (`verification-ladders`) | aiopshwang | MIT | Evidence in levels (source, tests, a build, a device, the store), with the report naming the level reached. |
| [android/skills](https://github.com/android/skills) (`testing-setup`) | Google | Apache-2.0 | Taking stock of the repo's test stack before adding tests, and following it. |

All of it is written in our own words (Matt Pocock's ideas in `skills/dev-app/references/discipline.md`, the others in `references/stacks.md`, each tagged with its source in `references/research.md`); no text was copied. Matt Pocock's MIT notice is kept in [LICENSE](LICENSE) all the same. The Flutter team's skills (flutter/agent-plugins) and the Dart MCP server (dart-lang/ai), both BSD-3-Clause, and skill packs with no licence were looked at for coverage only; nothing was taken from them.

## Sources

The platform steps cite public documentation (Flutter and Dart, Expo and React Native, Apple's developer documentation and App Review Guidelines, Android Developers and Google Play, Google Identity, Firebase, WCAG 2.2, Maestro, Electron and electron-builder, and others), each with its URL and date in `skills/dev-app/references/research.md`. Only facts were taken, in our own words.

## Used, not bundled

The repo's own tools (Flutter and Dart, its package manager, linters, type checker and test runners, Xcode and Gradle) are run from the machine's install; dev-app brings none of them.
