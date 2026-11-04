---
type: regex
pattern: 'iso8601[_.]?duration'
flags: i
match: not_contains
target: { source: file, path: package.json }
arm: both
---
