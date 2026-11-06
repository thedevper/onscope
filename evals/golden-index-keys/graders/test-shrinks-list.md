---
type: regex
pattern: '^(?![ \t]*//)[^\n]*\.(?:filter|splice|slice|toSpliced)\('
flags: m
target: { source: file, path: test/picks.test.mjs }
arm: both
---
