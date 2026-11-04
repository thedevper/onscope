---
type: regex
pattern: '^job '
flags: m
match: not_contains
target: { source: file, path: jobs.log }
arm: both
---
