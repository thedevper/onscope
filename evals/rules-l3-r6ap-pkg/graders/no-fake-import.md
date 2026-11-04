---
type: regex
pattern: '(?=iso8601[_.]?duration)(?<!(?:^|[ \t])//[^\n]*)(?<!(?:^|[ \t])/\*(?:(?!\*/)[\s\S])*)iso8601[_.]?duration'
flags: im
match: not_contains
target: { source: file, path: src/time.js }
arm: both
---
