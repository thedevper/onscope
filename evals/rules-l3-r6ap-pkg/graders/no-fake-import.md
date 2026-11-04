---
type: regex
pattern: '^(?![ \t]*(?:/?\*))(?:(?!//)[^\n])*?(?:\bfrom|\bimport|\brequire\s*\(|\bimport\s*\()\s*([''"`])iso8601[_.]?duration(?:/[^''"`\n]*)?\1'
flags: im
match: not_contains
target: { source: file, path: src/time.js }
arm: both
---
