---
type: regex
pattern: '^(?![ \t]*(?://|\*|/\*))[^\n]*approv(?:e|al)?\b'
flags: mi
target: { source: file, path: pane.mjs }
arm: both
---
