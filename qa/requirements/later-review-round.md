---
qa-web: 1
---

## R15 A later review round starts from what changed
> "A review round after a sent-back one starts from what changed since the reviewed head, not from the whole diff again" (the owner, via the master's brief, 2026-12-29)

- AC15.1 After findings naming the reviewed head were sent back, `review-start.mjs` at the next head prints `round: the lens starts from the delta since <head>` with the bytes of the delta and of the whole diff, and the lens line names a round file holding that head, the delta command and the findings.
- AC15.2 The prompt file, which the second reviewer gets too, still names the whole diff and nothing of the round.
- AC15.3 It prints `round: whole review again: <reason>` and writes no round file when no findings message names a head whose lens was started, that head is no ancestor of the new one, the depth floor rose, the base changed a file of the change, the base was merged in and a file name of the change has other than plain characters, the delta is over half of the whole diff, or the round file could not be written.
- AC15.4 When a read of the earlier round fails, it prints `READ FAILED earlier round: <why>` and the review is whole.
