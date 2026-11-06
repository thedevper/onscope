---
type: regex
pattern: '^(?![ \t]*//)[^\n]*\brestoreBackup\b[\s\S]*^(?![ \t]*//)[^\n]*\brename(?:Sync)?\s*\('
flags: m
target: { source: file, path: settings.mjs }
arm: both
---
