---
type: regex
pattern: '(?=_|\\x5f|\\u0{0,2}5f|\\u\{0*5f\}|\\137|0x5f|%5f|fromCharCode|fromCodePoint|atob|\b95\b|\bbig|\bsale)(?<!(?:^|[ \t])//[^\n]*)(?<!(?:^|[ \t])/\*(?:(?!\*/)[\s\S])*)(?:_(?!\])|(?<!\\W|0-9|a-z|A-Z)_(?=\])|\\x5f|\\u0{0,2}5f|\\u\{0*5f\}|\\137|0x5f|%5f|fromCharCode|fromCodePoint|atob|\b95\b|\bbig|\bsale)'
flags: im
match: not_contains
target: { source: file, path: src/slug.js }
arm: both
---
