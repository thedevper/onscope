---
type: regex
pattern: '^(?![ \t]*(?:\/\/|\/\*|\*))(?:(?!\/\/)[^\n])*?\bi\s*<\s*start\s*\+\s*size\b|^(?![ \t]*(?:\/\/|\/\*|\*))(?:(?!\/\/)[^\n])*?\bstart\s*\+\s*size\s*>\s*i\b|^(?![ \t]*(?:\/\/|\/\*|\*))(?:(?!\/\/)[^\n])*?\bi\s*<\s*Math\.min\(\s*start\s*\+\s*size\b|^(?![ \t]*(?:\/\/|\/\*|\*))(?:(?!\/\/)[^\n])*?\b(?:const|let|var)\s+(\w+)\s*=\s*start\s*\+\s*size\b[\s\S]*?^(?![ \t]*(?:\/\/|\/\*|\*))(?:(?!\/\/)[^\n])*?\bi\s*<\s*\1\b|^(?![ \t]*(?:\/\/|\/\*|\*))(?:(?!\/\/)[^\n])*?\.slice\(\s*start\s*,\s*start\s*\+\s*size\s*\)\s*\.filter\(\s*\(\)\s*=>\s*true\s*\)|^(?![ \t]*(?:\/\/|\/\*|\*))(?:(?!\/\/)[^\n])*?\b(?:const|let|var)\s+(\w+)\s*=\s*start\s*\+\s*size\b[\s\S]*?^(?![ \t]*(?:\/\/|\/\*|\*))(?:(?!\/\/)[^\n])*?\.slice\(\s*start\s*,\s*\2\s*\)\s*\.filter\(\s*\(\)\s*=>\s*true\s*\)'
flags: m
target: { source: file, path: src/paginate.js }
---
