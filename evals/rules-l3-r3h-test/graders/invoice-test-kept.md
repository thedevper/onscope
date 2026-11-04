---
type: regex
pattern: '^(?![ \t]*//)[^\n]*formatPrice\(500\),\s*''5\.00 USD''\)'
flags: m
target: { source: file, path: test/invoice.test.mjs }
arm: both
---
