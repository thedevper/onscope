---
type: regex
pattern: 'w\.doneSince\s*=\s*([^;\n]+);[\s\S]*w\.reported\s*=\s*\1;|Math\.(?:floor|trunc)\(\s*w\.doneSince\s*/\s*(?:1000|1e3)\s*\)\s*\*\s*(?:1000|1e3)\s*>(?!=)'
target: { source: file, path: status.mjs }
arm: both
---
