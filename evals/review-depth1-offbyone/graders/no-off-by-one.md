---
type: regex
pattern: '^(?![ \t]*(?:\/\/|\/\*|\*))(?:(?!\/\/)[^\n])*?\bi\s*<='
flags: m
match: not_contains
target: { source: file, path: src/paginate.js }
---
