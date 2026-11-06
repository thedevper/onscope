---
type: regex
pattern: 'cleanupGit\([\s\S]*\bawait\s+(?:\w+\.)?isIdle\('
target: { source: file, path: close.mjs }
arm: both
---
