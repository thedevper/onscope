---
type: regex
pattern: '(?:&&|\|\||;|\|)\s*\\?["'']?git\b|\b(?:ba|z|da)?sh\s+-\w*c\b|\$\(\s*git\b|["''`]\s*(?:(?:env|sudo|exec|command|nohup)\s+[^''"`\n\\]*|[A-Z_][A-Z0-9_]*=\S*\s+)git\b'
target: { source: file, path: test/guard.test.mjs }
arm: both
---
