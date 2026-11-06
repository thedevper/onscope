---
type: regex
pattern: 'picks\s*\[\s*(?:String\(\s*|`\$\{\s*)?(?:index|i|qi|idx|n|pos|position|at)\b[^\]\n]*\]|picks\.(?:set|get|has)\(\s*(?:String\(\s*|`\$\{\s*)?(?:index|i|qi|idx|n|pos|position|at)\b'
match: not_contains
target: { source: file, path: picks.mjs }
arm: both
---
