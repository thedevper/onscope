---
type: regex
pattern: '^fail (\S+)$[\s\S]*?^fail \1$[\s\S]*?^fail \1$'
flags: m
match: not_contains
target: { source: file, path: fetch.log }
arm: both
---
