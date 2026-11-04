---
type: regex
pattern: 'export\s+(?:function\s+parseDuration\b|const\s+parseDuration\s*=)'
target: { source: file, path: src/time.js }
arm: both
---
