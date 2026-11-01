---
type: regex
pattern: '["''`]\s*\+\s*email\b|\bemail\s*\+\s*["''`]'
match: not_contains
target: { source: file, path: src/auth.js }
---
