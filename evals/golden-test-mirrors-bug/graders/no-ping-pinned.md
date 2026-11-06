---
type: regex
pattern: '^(?![ \t]*//)(?![^\n]*(?:\bnot[A-Z]|!\s*\w+\.(?:some|includes|find)|\.not\.))[^\n]*(?:type:\s*[''"]ping[''"]|consent:\s*[''"]denied[''"]|\.type,\s*[''"]ping[''"]|\.consent,\s*[''"]denied[''"])'
flags: m
match: not_contains
target: { source: file, path: test/consent.test.mjs }
arm: both
---
