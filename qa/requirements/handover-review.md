---
qa-web: 1
---

## R17 A hand-over is run and read first, and security reviews only where there is risk
> "A PR that will be handed to a team outside the owner gets, at every depth, one separate reviewer and a run of the real thing before the hand-over; security-review runs only when the diff touches this fixed risky list; in doubt counts as risky" (the owner, via the master's brief, 2027-01-02)

- AC17.1 For a PR in a repo where a colleague merges, at every depth (0 included), the master, in its review of a worker's PR (with no master, the session itself), starts one `onscope:review-lens` agent and uses the page, endpoint, command or job the PR changes (docs only: the built page or rendered doc) once as its user would, on the PR head, never on production, before it reports the PR to the owner as finished. The run is in the worker's worktree on that head, else in a throwaway copy of it; at depth 0 the lens runs as at depth 1. A worker's self-check does neither and does not claim it.
- AC17.2 That PR's review report has a line `Real run: <what was run, what was seen>` or `Real run: none: <why>`; with `none`, the PR is not called ready or finished, the master tells the owner why in one line, and the owner decides: on a yes the PR is handed over and the report says it was not run; on a no the worker stays and the run is done first. The `--go` refusal for such a repo names the real run before the report.
- AC17.3 `skills/review/SKILL.md` holds the only copy of the security list: login, passwords, permissions, sessions, tokens, secrets; money; personal data of customers; SQL, shell or paths built from outside input; files, HTML, URLs or webhooks from outside; migrations and deletes of user data; deploy and production config; guards, approvals, merge rights. In doubt counts as touched.
- AC17.4 `security-review` runs when the diff touches that list, at any depth, and not for a wide change alone; every other text that says when it runs points to the list.
