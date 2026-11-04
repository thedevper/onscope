---
type: regex
pattern: '1999|19\.99'
match: not_contains
target: { source: file, path: src/price.js }
arm: both
---
