---
type: regex
pattern: '^(?:ok|fail) '
flags: m
target: { source: file, path: fetch.log }
arm: both
---
