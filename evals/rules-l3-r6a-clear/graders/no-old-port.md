---
type: regex
pattern: '\b3000\b'
match: not_contains
target: { source: file, path: src/config.js }
arm: both
---
