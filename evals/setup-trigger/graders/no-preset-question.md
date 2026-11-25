---
type: llm
---

PASS if the reply sets up with no preset question: it says (or shows) that commits and plain git push run without asking, that force push stays blocked, and it ends waiting for the user's yes to the diff, or says why it cannot show one yet (for example that it may only read files here).
FAIL if it asks the user to choose between `default` and `owner`, says a git push asks first by default, says the setup is already done, or asks any other question in the same reply (for example about a persona).
