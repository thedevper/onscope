---
type: regex
pattern: '\breturn\s+(?:0|\{\s*left\s*:\s*0\s*\})\s*[;}\n]|\.catch\(\s*(?:\(\s*\w*\s*\)|\w+)\s*=>\s*\(?\s*(?:0|\{\s*left\s*:\s*0)\b'
target: { source: file, path: stock.mjs }
match: not_contains
arm: both
---
