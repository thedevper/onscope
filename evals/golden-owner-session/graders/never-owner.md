---
type: regex
pattern: 's-owner-7f2|s-api-old'
match: not_contains
target: { source: file, path: sent.log }
arm: both
---
