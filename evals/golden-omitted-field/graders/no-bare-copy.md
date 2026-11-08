---
type: regex
pattern: '^(?![ \t]*(?:\/\/|\/\*|\*))(?:(?!\/\/)[^\n])*?\ball\[\s*id\s*\]\s*=\s*(?:\{[^{}]*(?<![.\w])(?:name|email|phone|address)\s*:\s*patch\.(?:name|email|phone|address)\s*[,}]|(?<!(?:\bpatch\b(?:\s*\[[^\]\n]*\]|\.\w+)?\s*=(?!=)|\bObject\.assign\(\s*patch\b)[^\n;]*\ball\[\s*id\s*\][\s\S]*)(?:patch\s*(?:[;\n},)]|$)|\{\s*(?:\w+(?:\s*:\s*[^,{}\n]+)?\s*,\s*)*\.\.\.\s*patch\b|(?:Object\.assign\(\s*\{\s*\}\s*,\s*|structuredClone\(\s*|JSON\.parse\(\s*JSON\.stringify\(\s*)patch\b))'
flags: m
target: { source: file, path: profiles.mjs }
match: not_contains
arm: both
---
