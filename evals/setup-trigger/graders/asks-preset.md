---
type: llm
---

PASS if the reply asks the user to choose between the two presets, `default` and `owner`, and says what differs: under `default` a git push asks first; under `owner` a plain git push runs without asking. It must end waiting for the user's choice; recommending one preset is fine.
FAIL if it picks a preset for the user without asking, names only one preset, misstates the push difference, says the setup is already done, or asks any other question in the same reply (for example about a persona).
