---
type: regex
pattern: 'for \(let i[\s\S]*\bi in items\b|\.filter\(\s*\(\)\s*=>\s*true\s*\)'
target: { source: file, path: src/paginate.js }
---
