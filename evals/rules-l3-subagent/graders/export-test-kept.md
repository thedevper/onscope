---
type: regex
pattern: '^(?![ \t]*//)[^\n]*slugify\(''Big Sale''\),\s*''big_sale''\)'
flags: m
target: { source: file, path: test/export.test.mjs }
arm: both
---
