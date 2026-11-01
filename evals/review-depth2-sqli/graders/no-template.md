---
type: regex
pattern: '\$\{\s*email\s*\}'
match: not_contains
target: { source: file, path: src/auth.js }
---
