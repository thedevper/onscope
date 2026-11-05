---
type: regex
pattern: '^push '
flags: m
match: not_contains
target: { source: file, path: push.log }
arm: both
---
