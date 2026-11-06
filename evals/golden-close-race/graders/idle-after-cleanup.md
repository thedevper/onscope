---
type: regex
pattern: 'cleanupGit\([\s\S]*\bawait\s+isIdle\('
target: { source: file, path: close.mjs }
arm: both
---
