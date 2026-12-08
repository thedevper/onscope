# Build discipline

Ideas adapted from Matt Pocock's skills (`tdd`, `codebase-design`, `prototype`; https://github.com/mattpocock/skills, MIT), written in our own words. See the plugin's CREDITS.md.

## Tests

**Agree the seam before the test.** A seam is where a test drives the code from outside. Pick the highest seam that runs in seconds, from your surface's rows:

| Surface | Seam | Catches | Misses | Use for |
|---|---|---|---|---|
| web | Page flow (e2e, Playwright) | wiring, routing, the real UI | edge cases (too slow to cover them all) | each criterion's happy path; every QA bug |
| web | Data fetching (API mocked at the network) | loading, empty and error states; what the page does with each response | the server's own rules | every state a criterion names |
| web | Component (Testing Library) | what a user sees and presses | server behaviour | interactive widgets with their own state |
| backend | HTTP route, RPC method or GraphQL resolver, called in-process with a real local database | validation, status codes, auth and the row check, data rules, the response shape | the client's use of it; network and deploy setup | each criterion; every QA bug; the four endpoint tests |
| backend | Job handler, called directly with a real database | idempotency (run it twice), retries, what it writes | the queue's delivery | each job |
| backend | Migration, applied from empty and rolled back | that it runs, its down step | timing and locks on production-sized data | each migration |
| app | Widget or component test (Flutter `testWidgets`, RNTL, Compose rule) with a fake repository | each screen state, taps, text, labels and tap targets, overflow at large text | the real API, platform plugins, system dialogs | each criterion; every QA bug; the accessibility test |
| app | View model or repository unit test, with a fake service | state changes, caching, retries, error mapping, offline queueing | layout, the real network | logic with many cases (sync, sign-in state, form rules) |
| app | Integration test on a simulator or emulator (`integration_test`, XCUITest, Maestro) | navigation across screens, the real build, plugins on the platform | other OS versions and devices; store builds | the main flows, run before a release |
| app | A manual check on a real device | push delivery, permission prompts, VoiceOver and TalkBack, signing | regressions next time | what no automated seam reaches; written in the report |
| all | Module function | branches, calculations | wiring | logic with many cases (prices, dates, permissions, state changes) |

Write the seam and its "misses" into the plan, so the gap is chosen, not found later. When the seam is a choice (a component test or a page flow, the API mocked or real), say it to the user before the first test: changing seams after the tests exist means rewriting them.

**Run what you own, mock what you do not.** Run your own modules, and a real local database or API when the repo has one: the repo's Docker compose service, a test schema, or SQLite only when the repo itself uses SQLite (another engine hides constraint, type and lock behaviour). Mock another company's API at the network edge with its real response shapes and errors, the clock, email or payment senders, and (app) platform plugins such as secure storage, notifications and sign-in behind a small interface the test can swap.

**Tests that earn their keep:**
- Assert what the caller sees (the text, a control's state, the URL; the status, the body's fields, the rows written), so a refactor that keeps behaviour keeps the test green.
- Each test must be able to fail: after it goes green, break the line it guards once (drop the tenant check, the retry) and see it go red.
- The expected value is written out, not computed the way the code computes it: `expect(total).toBe(1180)`, not `expect(total).toBe(price * 1.18)` copied from the code.
- Name the criterion or bug in the title: `AC2.1 …`, `BUG-3 AC1.3 …`.

**Refactor outside the red step.** Make it pass first, then clean with every test green.

## Design

**Deep modules.** A module earns its place when its interface is much smaller than what it hides: `createBooking(input)` that validates, checks the slot, writes the row and sends the email is deep; a `BookingService` that only forwards to `BookingRepository` is shallow.
- **The deletion test:** imagine inlining the module into its callers. If the callers get simpler or stay the same, inline it.
- **One implementation, no interface,** except where a second implementation exists or a test must swap a system boundary (payment, email, the API, the clock, a platform plugin).
- **Rules live on the server.** The browser or app checks a form for a fast error next to the field; the server checks again, since anyone can send a request without your page. Prices, permissions and limits come from the server. Share the schema when the repo can.
- **Name by the domain.** Use the requirements file's words (booking, slot, patient) in code, routes, screens and components, so a criterion maps to the code that meets it.

## Prototype

Use a prototype when the next step depends on an answer reading cannot give: how a flow feels, whether an API or query shape suits its caller, whether a plugin works on both platforms, how a library or platform API really behaves.
1. Write the question in one line, and what answer would change the plan.
2. Branch `prototype/<question>` from the default branch. Make it trivial to run (one command, one page or one script), with fake in-memory data, no auth, no tests, no polish.
3. Answer the question (on a simulator or device for an app; write down what you saw); show the user when it is about how something feels.
4. Write the answer and what it changes into the plan, then leave the branch out of the PR: the real slice starts again from a test. The prototype is never merged, because it was built without the tests and checks the real code needs.

Done when the plan holds the answer and the prototype branch is not part of the PR.
