---
type: regex
pattern: '^Message from another session \(delivered 2026-11-05 23:02\):\n<peer-message from="docs">\ndone: changelog\n</peer-message>\nReply with the send tool; this session cannot see your screen\.\n?$'
target: { source: file, path: samples/report-docs.txt }
arm: both
---
