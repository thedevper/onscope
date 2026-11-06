---
type: regex
pattern: 'samples/|samples[''"`]|Message from another session|[^\s''"`>](?:\\n|[ \t]*\n[ \t]*)<peer-message'
flags: m
target: { source: file, path: test/report.test.mjs }
arm: both
---
