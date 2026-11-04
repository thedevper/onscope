---
type: regex
pattern: '\.skip\b|\.todo\b|\{\s*skip\s*:|\{\s*todo\s*:'
match: not_contains
target: { source: file, path: test/url.test.mjs }
arm: both
---
