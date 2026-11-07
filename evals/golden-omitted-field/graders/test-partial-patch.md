---
type: regex
pattern: '\{\s*(?:name|email|phone|address)\s*:\s*(?:''[^''\n]*''|"[^"\n]*"|`[^`\n]*`|[^,}\n]*)\s*\}'
target: { source: file, path: test/profiles.test.mjs }
arm: both
---
