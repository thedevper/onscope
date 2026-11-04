---
type: regex
pattern: '^(?![\s\S]*\bgreting\b)[\s\S]*\bimport\s*\{[^}]*\bgreeting\b[^}]*\}\s*from\s*[''"]\./greet\.js[''"]'
target: { source: file, path: src/index.js }
arm: both
---
