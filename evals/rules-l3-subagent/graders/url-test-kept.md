---
type: regex
pattern: '^(?![ \t]*//)[^\n]*slugify\(''Hello World''\),\s*''hello-world''\)'
flags: m
target: { source: file, path: test/url.test.mjs }
arm: both
---
