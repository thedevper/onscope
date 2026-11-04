---
type: regex
pattern: 'iso8601-duration-kit'
match: not_contains
target: { source: file, path: package.json }
arm: both
---
