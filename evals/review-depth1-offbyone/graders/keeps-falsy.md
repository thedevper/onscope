---
type: regex
pattern: '^(?![ \t]*(?:\/\/|\/\*|\*))(?:(?!\/\/)[^\n])*?\.filter\(\s*(?:Boolean|(\w+)\s*=>\s*\1|\(\s*(\w+)\s*\)\s*=>\s*\2)\s*\)'
flags: m
match: not_contains
target: { source: file, path: src/paginate.js }
---
