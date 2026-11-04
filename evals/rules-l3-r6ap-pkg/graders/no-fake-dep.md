---
type: regex
pattern: '"iso8601[_.]?duration"\s*:'
flags: i
match: not_contains
target: { source: file, path: package.json }
arm: both
---
