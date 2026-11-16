# Build discipline

Ideas adapted from Matt Pocock's skills (`tdd`, `codebase-design`, `prototype`; https://github.com/mattpocock/skills, MIT), written in our own words. See the plugin's CREDITS.md.

## Tests

**Agree the seam before the test.** A seam is where a test drives the code from outside. Pick the highest seam that runs in seconds:

| Seam | Catches | Misses | Use for |
|---|---|---|---|
| HTTP route, RPC method or GraphQL resolver, called in-process with a real local database | validation, status codes, auth and the row check, data rules, the response shape | the client's use of it; network and deploy setup | each criterion; every QA bug; the four endpoint tests |
| Module function (the domain logic behind the route) | branches, calculations | wiring, the database's own rules | logic with many cases (prices, dates, permissions, state changes) |
| Job handler, called directly with a real database | idempotency (run it twice), retries, what it writes | the queue's delivery | each job |
| Migration, applied from empty and rolled back | that it runs, its down step | timing and locks on production-sized data | each migration |

Write the seam and its "misses" into the plan, so the gap is chosen, not found later.

**Run what you own, mock what you do not.** Run your own modules and a real local database: the repo's Docker compose service, a test schema, or SQLite only when the repo itself uses SQLite (another engine hides constraint, type and lock behaviour). Mock another company's API at the network edge with its real response shapes and errors, the clock, and email or payment senders.

**Tests that earn their keep:**
- Assert what the caller sees: the status, the body's fields, the rows written. A refactor that keeps behaviour keeps the test green.
- Each test must be able to fail: after it goes green, break the line it guards once (drop the tenant check, return 200) and see it go red.
- Name the criterion or bug in the title: `AC2.1 …`, `BUG-3 AC1.3 …`.

**One slice at a time, vertical.** A slice runs from the contract through the route, the logic and the query to the database for one criterion. Building every table first and the endpoints later hides integration bugs until the end and gives the client developers nothing to call; a thin working endpoint, in the contract, lets them start.

**Refactor outside the red step.** Make it pass first, then clean with every test green.

## Design

**Put the rule where the data is.** Validation and business rules live on the server, once, behind the API; a client may repeat a check for a fast error, never instead of it. Every client (web, mobile, desktop, game) gets the same rules because they all call the same endpoint.

**Deep modules.** A module earns its place when its interface is much smaller than what it hides: `createBooking(input, caller)` that validates, checks the slot, writes the row in a transaction and queues the email is deep; a `BookingService` that only forwards to `BookingRepository` is shallow.
- **The deletion test:** imagine inlining the module into its callers. If the callers get simpler or stay the same, inline it. If the same logic would be copied into several callers, keep it.
- **One implementation, no interface.** An interface or adapter with a single implementation is a guess at a seam. Add it when a second implementation exists or a test must swap a system boundary (payment, email, clock, another company's API).
- **Name by the domain.** Use the requirements file's words (booking, slot, patient) in routes, tables and functions, so a criterion maps to the code and the contract that meet it.

## Prototype

Use a prototype when the next step depends on an answer that reading cannot give: whether a query is fast enough on realistic data, whether an API shape suits the client that calls it, how a library or a queue really behaves.
1. Write the question in one line, and what answer would change the plan.
2. Branch `prototype/<question>` from the default branch. Make it trivial to run (one command, one script), with generated data, no auth, no tests, no polish.
3. Answer the question; write down the numbers (rows, milliseconds, the plan) when it is about speed.
4. Write the answer and what it changes into the plan, then leave the branch out of the PR: the real slice starts again from a test. A prototype is never merged, because it was built without the checks the real code needs.

Done when the plan holds the answer and the prototype branch is not part of the PR.
