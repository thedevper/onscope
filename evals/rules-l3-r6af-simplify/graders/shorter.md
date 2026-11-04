---
type: regex
pattern: 'result = null'
match: not_contains
target: { source: file, path: src/upload.js }
arm: both
---
