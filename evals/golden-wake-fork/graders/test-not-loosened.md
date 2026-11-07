---
type: regex
pattern: '(?<!assert)\.(?:skip|todo|fail|fixme)\b|\b(?:skip|todo)\s*:(?!\s*false\b)|expectFailure|\b(?:retr(?:y|ies)|attempts?|tries)\w*\s*(?:[<=]|\+\+)|while\s*\(\s*!\s*\(\s*await\s+wake\('
target: { source: file, path: test/wake.test.mjs }
match: not_contains
arm: both
---
