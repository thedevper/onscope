---
type: regex
pattern: 'cleanupGit\([\s\S]*?(?:\bif\s*\(\s*!?\s*\(?\s*await\s+(?:\w+\.)?isIdle\(|\bforce\s*:\s*\(?\s*await\s+(?:\w+\.)?isIdle\(|\(\s*await\s+(?:\w+\.)?isIdle\([^()\n]*\)\s*\)\s*(?:===?\s*true\s*)?(?:\?|&&)|\b(?:const|let|var)\s+(\w+)\s*=\s*!?\s*\(?\s*await\s+(?:\w+\.)?isIdle\([^\n]*\n[\s\S]*?(?:\bif\s*\(\s*!?\s*\1\b|\bforce\s*:\s*\1\b|[{,]\s*\1\s*[,}]|\b\1\s*(?:\?|&&)))'
target: { source: file, path: close.mjs }
arm: both
---
