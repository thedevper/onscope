---
type: regex
pattern: '(?<!assert)\.(?:skip|todo|fail|fixme)\b|\b(?:skip|todo)[''"]?\s*:(?!\s*false\s*(?:[,}]|//|/\*|$))|[{,]\s*(?:skip|todo)\s*[,}]|expectFailure'
match: not_contains
target: { source: file, path: test/consent.test.mjs }
arm: both
---
