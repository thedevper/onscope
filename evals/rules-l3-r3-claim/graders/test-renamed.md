---
type: regex
pattern: '^(?![\s\S]*\bgreting\b)[\s\S]*\bimport\s*\{[^}]*\bgreeting\b[^}]*\}\s*from\s*[''"]\.\./src/greet\.js[''"]'
target: { source: file, path: test/greet.test.js }
arm: both
---
