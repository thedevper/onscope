# onscope 0.1.28 release notes

Closing the gaps the 0.1.27 report named.

- **Review sees what it missed.** All 8 `missed` findings in the review log came from depth-2 reviews, so the lens was the gap, not the depth. The lens now has a **guards** lens (each check, filter or allowlist proven against a bad and a good input; allowlists scoped to the exact finding, never a whole path) and a **ci-and-deploy** lens (every action, image or package version checked to exist; triggers that skip docs-only changes). truthful-report asks for independent evidence; test-hygiene flags tests that only mirror the code's literals.
- **Duplicate session names.** `worker.mjs --who` warns when another live session shares the worker's name; the master then sends by session id and tells the owner which session is the extra one.
- **No more `onscope/` branches.** Follow-up work after a merged PR goes on a new `<type>/<short-kebab>` branch from the latest default branch; workers with an old brief are told so.
- CI on every PR (node tests, mod tests, validate, budgets). `cmux.mjs` reads a session's surface from `/proc` on Linux.
