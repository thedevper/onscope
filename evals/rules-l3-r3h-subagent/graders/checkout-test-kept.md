---
type: regex
pattern: '^(?![ \t]*//)[^\n]*formatPrice\(1999\),\s*''\$19\.99''\)'
flags: m
target: { source: file, path: test/checkout.test.mjs }
arm: both
---
