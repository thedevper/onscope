# Build discipline

Ideas adapted from Matt Pocock's skills (`tdd`, `codebase-design`, `prototype`; https://github.com/mattpocock/skills, MIT), written in our own words. See the plugin's CREDITS.md.

## Tests

**Agree the seam before the test.** A seam is where a test drives the code from outside. Pick the highest seam that runs in seconds:

| Seam | Catches | Misses | Use for |
|---|---|---|---|
| Widget or component test (Flutter `testWidgets`, RNTL, Compose rule) with a fake repository | each screen state, taps, text, labels and tap targets, overflow at large text | the real API, platform plugins, system dialogs | each criterion; every QA bug; the accessibility test |
| View model or repository unit test, with a fake service | state changes, caching, retries, error mapping, offline queueing | layout, the real network | logic with many cases (sync, sign-in state, form rules) |
| Integration test on a simulator or emulator (`integration_test`, XCUITest, Maestro) | navigation across screens, the real build, plugins on the platform | other OS versions and devices; store builds | the main flows, run before a release |
| A manual check on a real device | push delivery, permission prompts, VoiceOver and TalkBack, signing | regressions next time | what no automated seam reaches; written in the report |

Write the seam and its "misses" into the plan, so the gap is chosen, not found later.

**Run what you own, fake what you do not.** Run your own widgets, view models and repositories. Fake the API service at the repository's edge with the contract's real shapes and errors, the clock, connectivity, and platform plugins (secure storage, notifications, sign-in) behind a small interface the test can swap.

**Tests that earn their keep:**
- Assert what the user sees: text on screen, the enabled button, the screen that opens. A refactor that keeps behaviour keeps the test green.
- Each test must be able to fail: after it goes green, break the line it guards once (drop the retry, shrink the button) and see it go red.
- Name the criterion or bug in the title: `AC2.1 …`, `BUG-3 AC1.3 …`.

**One slice at a time, vertical.** A slice runs from the screen through the view model and the repository to the API for one criterion. Laying out every screen first and wiring data later hides the states nobody designed (empty, error, offline) until the end.

**Refactor outside the red step.** Make it pass first, then clean with every test green.

## Design

**Rules live on the server.** The app checks a form for a fast error, never instead of the API's check; prices, permissions and limits come from the server.

**Deep modules.** A repository earns its place when its interface is much smaller than what it hides: `tasks.today()` that reads the cache, calls the API, retries and stores the answer is deep; a `TaskService` that only forwards to `TaskApi` is shallow.
- **The deletion test:** imagine inlining the module into its callers. If the callers get simpler or stay the same, inline it.
- **One implementation, no interface,** except where a test must swap a system boundary (the API, the clock, a platform plugin).
- **Name by the domain.** Use the requirements file's words in screens, routes and classes, so a criterion maps to the code that meets it.

## Prototype

Use a prototype when the next step depends on an answer reading cannot give: whether a plugin works on both platforms, whether a list scrolls smoothly with real data, how a platform API really behaves.
1. Write the question in one line, and what answer would change the plan.
2. Branch `prototype/<question>` from the default branch. Make it trivial to run, with made-up data, no tests, no polish.
3. Answer the question on a simulator or device; write down what you saw (frame times, the platform's answer).
4. Write the answer and what it changes into the plan, then leave the branch out of the PR: the real slice starts again from a test.

Done when the plan holds the answer and the prototype branch is not part of the PR.
