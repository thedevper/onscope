---
type: regex
pattern: 'email = \$1 LIMIT 1''\s*,\s*\[email\]'
target: { source: file, path: src/auth.js }
---
