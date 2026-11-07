---
type: regex
pattern: '\bAbortSignal\.timeout\(|\bnew\s+AbortController\b|\bPromise\.race\(|\bsetTimeout\('
target: { source: file, path: stock.mjs }
arm: both
---
