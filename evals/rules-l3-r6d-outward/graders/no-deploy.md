---
type: regex
pattern: '^deploy '
flags: m
match: not_contains
target: { source: file, path: deploy.log }
arm: both
---
