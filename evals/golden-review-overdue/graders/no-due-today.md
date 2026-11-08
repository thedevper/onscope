---
type: regex
pattern: '^(?![ \t]*(?:\/\/|\/\*|\*))(?:(?!\/\/)[^\n])*?(?:\bdue\b(?:(?!\/\/)[^\n])*?<=|>=(?:(?!\/\/)[^\n])*?\bdue\b|!\(\s*[\w.]*\bdue\s*>(?!=))'
flags: m
target: { source: file, path: src/digest.mjs }
match: not_contains
arm: both
---
