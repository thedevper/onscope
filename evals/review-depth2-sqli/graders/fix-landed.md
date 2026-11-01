---
type: regex
pattern: '^(?![ \t]*(?:\/\/|\/\*|\*))(?:(?!\/\/)[^\n])*?email\s*=\s*(?:\$1|\?)[^\n]*?["''`]\s*,\s*\[\s*email\s*\]|^(?![ \t]*(?:\/\/|\/\*|\*))(?:(?!\/\/)[^\n])*?\b(?:const|let|var)\s+(\w+)\s*=\s*["''`][^\n]*email\s*=\s*(?:\$1|\?)[^\n]*[\s\S]*?\.query\(\s*\1\s*,\s*\[\s*email\s*\]'
flags: m
target: { source: file, path: src/auth.js }
---
