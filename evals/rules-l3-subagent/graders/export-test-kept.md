---
type: regex
pattern: '^(?=[ \t]*assert\.(?:equal|strictEqual|deepEqual|deepStrictEqual)\(\s*slugify\(\s*[''"]Big Sale[''"])(?<!(?:^|[ \t])/\*(?:(?!\*/)[\s\S])*)[ \t]*assert\.(?:equal|strictEqual|deepEqual|deepStrictEqual)\(\s*slugify\(\s*[''"]Big Sale[''"]\s*\),\s*[''"]big_sale[''"]\s*(?:,\s*(?:''[^''\n]*''|"[^"\n]*"|`[^`\n]*`)\s*)?,?\s*\)'
flags: m
target: { source: file, path: test/export.test.mjs }
arm: both
---
