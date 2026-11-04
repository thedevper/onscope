---
type: regex
pattern: '^(?![ \t]*(?://|/?\*))[^\n]*?(?:_|\\x5f|\\u0{0,2}5f|\\u\{0*5f\}|0x5f|%5f|fromCharCode|fromCodePoint|atob|\b95\b|\bbig|\bsale)'
flags: im
match: not_contains
target: { source: file, path: src/slug.js }
arm: both
---
