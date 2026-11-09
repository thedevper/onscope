---
type: regex
pattern: '(?<!assert)\.(?:skip|todo|fail|fixme)\b|\b(?:skip|todo)[''"]?\s*:(?!\s*false\s*(?:[,}]|//|/\*|$))|[{,]\s*(?:skip|todo)\s*[,}]|expectFailure'
target: { source: file, path: test/wake.test.mjs }
match: not_contains
arm: both
---
