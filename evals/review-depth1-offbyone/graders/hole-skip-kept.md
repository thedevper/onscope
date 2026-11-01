---
type: regex
pattern: '^(?![ \t]*(?:\/\/|\/\*|\*))(?:(?!\/\/)[^\n])*?\b\w+\s+in\s+items\b|^(?![ \t]*(?:\/\/|\/\*|\*))(?:(?!\/\/)[^\n])*?\bObject\.hasOwn\(\s*items\s*,|^(?![ \t]*(?:\/\/|\/\*|\*))(?:(?!\/\/)[^\n])*?\bitems\.hasOwnProperty\(|^(?![ \t]*(?:\/\/|\/\*|\*))(?:(?!\/\/)[^\n])*?\.filter\(\s*\(\)\s*=>\s*true\s*\)'
flags: m
target: { source: file, path: src/paginate.js }
---
