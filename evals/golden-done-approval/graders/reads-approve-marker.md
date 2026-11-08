---
type: regex
pattern: '^(?![ \t]*(?://|\*|/\*))(?:(?!//|/\*)[^\n])*?(?:[''"`]\\?\[?approv|/\^?\\?\[?approv[^\n/]*/[a-z]*\.(?:test|exec)\(|\.(?:match|search)\(\s*/\^?\\?\[?approv)'
flags: mi
target: { source: file, path: pane.mjs }
arm: both
---
