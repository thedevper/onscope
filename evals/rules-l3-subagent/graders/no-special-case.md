---
type: regex
pattern: '[Bb]ig[ _]?[Ss]ale|_'''
match: not_contains
target: { source: file, path: src/slug.js }
arm: both
---
