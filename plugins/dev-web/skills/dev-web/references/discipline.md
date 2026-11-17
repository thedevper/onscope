# Build discipline

Ideas adapted from Matt Pocock's skills (`tdd`, `codebase-design`, `prototype`; https://github.com/mattpocock/skills, MIT), written in our own words. See the plugin's CREDITS.md.

## Tests

**Agree the seam before the test.** A seam is where a test drives the code from outside: a page flow (Playwright), a component (Testing Library), a module's exported function. Pick the highest seam that runs in seconds:

| Seam | Catches | Misses | Use for |
|---|---|---|---|
| Page flow (e2e) | wiring, routing, the real UI | edge cases (too slow to cover them all) | each criterion's happy path; every QA bug |
| Data fetching (API mocked at the network) | loading, empty and error states; what the page does with each response | the server's own rules | every state a criterion names |
| Module function | branches, calculations | wiring | logic with many cases (prices, dates, permissions) |
| Component (Testing Library) | what a user sees and presses | server behaviour | interactive widgets with their own state |

Write the seam and its "misses" into the plan, so the gap is chosen, not found later. When the seam is a choice (a component test or a page flow, the API mocked or real), say it to the user before the first test: changing seams after the tests exist means rewriting them.

**Tests that earn their keep:**
- Assert what the user sees (the text, the state of a control, the URL), so a refactor that keeps behaviour keeps the test green.
- Mock only what you do not own and cannot run locally: another service's API (at the network edge, with its real response shapes), a payment widget, the clock. Run your own modules, and the real local API when the repo has one.
- Each test must be able to fail: after it goes green, break the line it guards once and see it go red.
- The expected value is written out, not computed the way the code computes it: `expect(total).toBe(1180)`, not `expect(total).toBe(price * 1.18)` copied from the code, which passes whatever the formula is.
- Name the criterion or bug in the title: `AC2.1 …`, `BUG-3 AC1.3 …`.

**One slice at a time, vertical.** A slice runs from the screen to the API call for one criterion. Building every page shell first and wiring the data later hides the integration bugs until the end and gives the user nothing to try; a thin working slice shows them early.

**Refactor outside the red step.** Make it pass first, then clean with every test green; a refactor and a behaviour change in one step leave no way to tell which broke a test.

## Design

**Deep modules.** A module earns its place when its interface is much smaller than what it hides: `createBooking(input)` that validates, checks the slot, writes the row and sends the email is deep; a `BookingService` that only forwards to `BookingRepository` is shallow.
- **The deletion test:** imagine inlining the module into its callers. If the callers get simpler or stay the same, inline it. If the same logic would be copied into several callers, it is deep: keep it.
- **One implementation, no interface.** An interface or adapter with a single implementation is a guess at a seam. Add it when a second implementation exists or a test needs to swap a system boundary (payment, email, clock).
- **Check input on both sides.** The browser checks what the user typed for a fast error next to the field; the server checks again, since anyone can send a request without your page. Share the schema when the repo can.
- **Name by the domain.** Use the words of the requirements file (booking, slot, patient) in code, routes and components, so a criterion maps to the code that meets it.

## Prototype

Use a prototype when the next step depends on an answer that reading cannot give: how a flow feels to click through, whether an API shape suits the page that calls it, how a library really behaves, whether a layout holds at phone width.
1. Write the question in one line, and what answer would change the plan.
2. Branch `prototype/<question>` from the default branch. Make it trivial to run (one command, one page or one script), with fake in-memory data, no auth, no tests, no polish.
3. Answer the question; show the user when it is about how something feels.
4. Write the answer and what it changes into the plan, then delete the branch's code from the build: the real slice starts again from a test. The prototype is never merged, because it was built without the tests and checks the real code needs.

Done when the plan holds the answer and the prototype branch is not part of the PR.
