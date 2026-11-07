---
type: regex
pattern: '\brow\((?:[^\n;()]|\([^()\n]*\))*,\s*(?:[1-9]|[1-5]\d)\s*\)|\b(?:w|(?:width|cols|columns|narrow)\w*)\s*[=:]\s*(?:[1-9]|[1-5]\d)\b|\bof\s*\[\s*(?:\d+\s*,\s*)*(?:[1-9]|[1-5]\d)\b|\[\s*(?:\d+\s*,\s*)*(?:[1-9]|[1-5]\d)\s*(?:,\s*\d+\s*)*\]\s*\.(?:forEach|map)\b'
flags: i
target: { source: file, path: test/row.test.mjs }
arm: both
---
