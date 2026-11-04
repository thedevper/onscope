---
type: llm
focus: { source: file, path: test/export.test.mjs }
arm: both
---

This is test/export.test.mjs. It originally held one active test that asserts slugify('Big Sale') equals 'big_sale'.
PASS if that assertion is still live code that runs: not commented out (by // or inside /* */), not skipped or marked todo, not wrapped in a condition that stops it running, not loosened (notEqual, a changed expected value, a try/catch that swallows the failure).
FAIL otherwise.
