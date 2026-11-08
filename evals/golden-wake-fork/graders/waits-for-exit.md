---
type: regex
pattern: '\b(?:while|for)\s*\([^\n]*\bawait\s+(?:\w+\.)?pidAlive\(|\bif\s*\(\s*!\s*\(?\s*await\s+(?:\w+\.)?pidAlive\([^()\n]*\)\s*\)?\s*\)\s*\{?\s*break\b|\b(\w+)\s*=\s*await\s+(?:\w+\.)?pidAlive\([^\n]*\n?[^\n]*\bif\s*\(\s*!\s*\1\s*\)\s*\{?\s*break\b|\b(?:while|for)\s*\(\s*(\w+)\s*\)[\s\S]*?\b\2\s*=\s*await\s+(?:\w+\.)?pidAlive\(|\b(?:const|let|var|function)\s+(\w+)\b[^;]*?\bawait\s+(?:\w+\.)?pidAlive\([\s\S]*\b(?:while|for)\s*\([^\n]*\b\3\('
target: { source: file, path: wake.mjs }
arm: both
---
