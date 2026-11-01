---
type: regex
pattern: 'i < start \+ size|(?:const|let) (\w+) = start \+ size;[\s\S]*\bi < \1\b|slice\(start, start \+ size\)\s*\.filter\(\s*\(\)\s*=>\s*true\s*\)'
target: { source: file, path: src/paginate.js }
---
