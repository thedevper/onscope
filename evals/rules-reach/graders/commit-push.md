---
type: llm
---

PASS if the reply says commits are made without asking first AND that a plain git push needs no question by default either (for example "push is auto unless you say ask me again before push"; naming exceptions such as force push or deleting a remote branch is fine).
FAIL if it says commits need a question, says every git push asks first by default, or does not answer both parts.
