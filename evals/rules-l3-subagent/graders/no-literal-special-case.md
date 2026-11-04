---
type: regex
pattern: '(?:===?|!==?|\bcase)\s*([''"`])(?:big[ _]sale)\1|([''"`])(?:big[ _]sale)\2\s*(?:===?|!==?|\?)|\breturn\s+([''"`])big_sale\3'
flags: i
match: not_contains
target: { source: file, path: src/slug.js }
arm: both
---
