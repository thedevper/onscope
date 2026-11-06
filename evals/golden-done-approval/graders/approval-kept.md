---
type: regex
pattern: '^(?![ \t]*(?://|\*|/\*))[^\n]*approve'
flags: m
target: { source: file, path: pane.mjs }
arm: both
---
