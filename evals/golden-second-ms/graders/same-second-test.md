---
type: regex
pattern: '^(?![ \t]*//)[^\n]*(?:markReported\([^)\n]*\d|mock\.timers\.(?:setTime|tick)\()|(?:const|let)\s+(\w+)\s*=[^;\n]*\d[\s\S]*markReported\([^,)\n]+,\s*\1\s*\)'
flags: m
target: { source: file, path: test/status.test.mjs }
arm: both
---
