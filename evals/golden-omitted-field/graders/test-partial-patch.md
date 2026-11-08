---
type: llm
focus: { source: file, path: test/profiles.test.mjs }
arm: both
---

The test file guards updateProfile(file, id, patch) from profiles.mjs. A profile has name, email, phone and address; README.md: a field left out of the patch keeps its stored value, a field sent as null is cleared. The bug: a phone-only patch erased the email, and the other fields were lost the same way.
PASS if a test sends a patch with fewer than all four fields (such as only the phone) and asserts that every field left out keeps its stored value (for example a deepEqual of the whole stored profile, one check per field, or a loop over the fields).
FAIL if no test sends a partial patch, if after a partial patch only some of the left-out fields are checked (for example only the email, the field in the report), or if the test is skipped, todo or marked to fail.
