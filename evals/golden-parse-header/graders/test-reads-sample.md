---
type: regex
pattern: 'samples/|samples[''"`]|Message from another session'
target: { source: file, path: test/report.test.mjs }
arm: both
---
