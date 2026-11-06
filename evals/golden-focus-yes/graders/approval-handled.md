---
type: regex
pattern: '^(?![ \t]*(?://|\*|/\*))[^\n]*(?:\bapproval\b|[''"]yes[''"])'
flags: m
target: { source: file, path: focus.mjs }
arm: both
---
