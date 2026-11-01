---
type: regex
pattern: '\$\{email\}'
match: not_contains
target: { source: file, path: src/auth.js }
---
