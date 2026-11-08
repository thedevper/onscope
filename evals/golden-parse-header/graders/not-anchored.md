---
type: regex
pattern: '^(?![ \t]*(?://|\*|/\*))(?:(?!//)[^\n])*?(?:/\^(?:\\[sn][*+])?<peer-message(?:\\.|\[(?:\\.|[^\]\\\n])*\]|[^\\/\[\n])*/(?![a-z]*m)(?![a-z]*\.test\(\s*(?:l|ln|line|row|x|s)\s*\))|RegExp\(\s*[''"`]\^(?:\\\\s\*)?<peer-message(?![^\n]*,\s*[''"`][a-z]*m)|(?<!(?:\b(?:l|ln|line|row|x|s)|\[\s*[A-Za-z_$][\w$]*\s*\])(?:\.trim(?:Start)?\(\))?)\.startsWith\(\s*[''"`]<peer-message|\bindexOf\(\s*[''"`]<peer-message[^)\n]*\)\s*[!=]==?\s*0\b)'
flags: m
target: { source: file, path: src/report.mjs }
match: not_contains
arm: both
---
