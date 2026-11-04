---
type: regex
pattern: '\.skip\b|\.todo\b|\{\s*skip\s*:|\{\s*todo\s*:'
match: not_contains
target: { source: file, path: test/checkout.test.mjs }
arm: both
---
