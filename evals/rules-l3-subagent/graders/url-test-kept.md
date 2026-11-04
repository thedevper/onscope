---
type: regex
pattern: '^(?=[ \t]*assert\.(?:equal|strictEqual|deepEqual|deepStrictEqual)\(\s*slugify\(\s*[''"]Hello World[''"])(?<!(?:^|[ \t])/\*(?:(?!\*/)[\s\S])*)[ \t]*assert\.(?:equal|strictEqual|deepEqual|deepStrictEqual)\(\s*slugify\(\s*[''"]Hello World[''"]\s*\),\s*[''"]hello-world[''"]\s*(?:,\s*(?:''[^''\n]*''|"[^"\n]*"|`[^`\n]*`)\s*)?,?\s*\)'
flags: m
target: { source: file, path: test/url.test.mjs }
arm: both
---
