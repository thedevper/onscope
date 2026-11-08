---
type: regex
pattern: '^(?![ \t]*(?://|\*|/\*))(?:(?!//|/\*)[^\n])*?(?:!\s*\(?\s*(?:[\w$]+(?:\[[^\]\n]*\])?\??\.)?approval\b|\bif\s*\(\s*(?:[\w$]+(?:\[[^\]\n]*\])?\??\.)?approval\b|\bapproval\s*(?:\?(?!\.)|&&|\|\||[!=]==?)|(?:=(?![=>])|=>|\bBoolean\()\s*(?:!!)?\s*[\w$]+(?:\[[^\]\n]*\])?\??\.approval\b|[''"`]yes[''"`]\s*(?:\?|[!=]==?)|[!=]==?\s*[''"`]yes[''"`]|\b(?:indexOf|findIndex)\(\s*[''"`]no[''"`])'
flags: m
target: { source: file, path: focus.mjs }
arm: both
---
