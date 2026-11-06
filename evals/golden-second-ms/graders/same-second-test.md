---
type: regex
pattern: '^(?![ \t]*//)[^\n]*markReported\([^)\n]*\d'
flags: m
target: { source: file, path: test/status.test.mjs }
arm: both
---
