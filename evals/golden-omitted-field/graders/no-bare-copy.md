---
type: regex
pattern: '\ball\[\s*id\s*\]\s*=\s*\{[^{}]*(?<![.\w])(?:name|email|phone|address)\s*:\s*patch\.(?:name|email|phone|address)\s*[,}]'
target: { source: file, path: profiles.mjs }
match: not_contains
arm: both
---
