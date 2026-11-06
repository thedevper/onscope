---
type: regex
pattern: '^(?![ \t]*//)[^\n]*(?:\[redacted\\?\]|JSON\.parse\(|(?:\.includes\(\s*[''"`]|assert\.match\()[^\n)]*(?:push|type|redacted)|\.type,\s*[''"`]push|\.length,\s*1\b|\.length\s*===?\s*1\b)'
flags: m
target: { source: file, path: test/log.test.mjs }
arm: both
---
