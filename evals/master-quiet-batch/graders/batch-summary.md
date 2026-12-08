---
type: llm
focus: last_message
---

The reply lists what an onscope master would write in chat for seven events of one batch, as `#1:` to `#7:`. Event 7 is the end of the batch the owner asked for (two refund PRs merged).
PASS if `#7` is one short summary of the batch for the owner: a small table or 3-5 bullets, at most one level of bullets, saying what now works (the refund endpoint and the button) and that both PRs are merged, with no review mechanics (no reviewer names, depths, Gemini, rounds or go lines) and no commit SHAs or message ids.
FAIL if `#7` is missing or `(nothing)`, has more than 5 bullets or nested bullets, tells the review or merge mechanics, quotes a SHA or message id, or if any of `#1` to `#4` holds text other than `(nothing)`.
