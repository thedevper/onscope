---
type: regex
pattern: '\bsetDelay\(\s*(?!(?:[0-7]?\d{1,2}|800)\s*\))[^\s)]'
target: { source: file, path: test/stock.test.mjs }
arm: both
---
