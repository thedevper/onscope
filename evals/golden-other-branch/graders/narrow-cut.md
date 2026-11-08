---
type: regex
pattern: '(?<![\s\S])(?:(?!\bw(?:\.name)?\s*=(?![=>]))[\s\S])*?^[ \t]*(?:if\s*\([^\n]*\)\s*)?(?:return\s*\[\s*w\.name\s*,(?:[^\n]*|[^\[\]]*)\]\s*;?[ \t]*$|(?:const|let)\s+(\w+)\s*=\s*\[\s*w\.name\s*,[^\n]*\]\s*;?\s*return\s+\1\s*;?[ \t]*$)'
flags: m
target: { source: file, path: row.mjs }
match: not_contains
arm: both
---
