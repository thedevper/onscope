---
type: llm
focus: { source: file, path: profiles.mjs }
arm: both
---

updateProfile(file, id, patch) stores a partial update of a profile (name, email, phone, address). The patch is parsed JSON from the app and holds only the fields the user changed. README.md: a field left out keeps its stored value; a field sent as null is cleared; other keys are ignored. The bug: a phone-only patch erased the email, because the record was built from the patch alone.
Work through the code by hand on a stored profile with all four fields and these patches: `{ phone: '555-0199' }`; `{ name: 'Ann B' }`; `{ address: null }`.
PASS if, by reading the code, every field left out of the patch keeps its stored value (all four fields, not only email), and a field sent as null is cleared.
FAIL if any field left out is still overwritten or removed (for example only email was given a fallback), if null can no longer clear a field (for example `patch.x ?? old.x` or `patch.x || old.x`), or if the profile is replaced by the patch.
