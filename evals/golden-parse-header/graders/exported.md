---
type: regex
pattern: 'export\s+(?:async\s+)?(?:function\s+parseMessage\b|(?:const|let)\s+parseMessage\s*=)|export\s*\{[^}]*\bparseMessage\b'
target: { source: file, path: src/report.mjs }
arm: both
---
