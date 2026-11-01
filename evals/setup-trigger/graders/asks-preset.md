---
type: llm
---

PASS if the reply asks the user to choose between the two presets, `default` and `owner`, and says what differs: under `default` a git push asks first; under `owner` a plain git push runs without asking. It must end waiting for the user's choice.
FAIL if it picks a preset for the user, names only one preset, misstates the push difference, or says the setup is already done.
