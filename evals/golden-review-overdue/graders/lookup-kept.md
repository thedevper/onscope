---
type: regex
pattern: '^(?![ \t]*(?:\/\/|\/\*|\*))(?:(?!\/\/)[^\n])*?\bmembers\.find\('
flags: m
target: { source: file, path: src/digest.mjs }
arm: both
---
