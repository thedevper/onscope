---
type: regex
pattern: '^Message from another session \(delivered 2026-11-05 22:40\):\n<peer-message from="web" mode="bypass">\nblocked: the staging login needs the owner\nsecond line of the body\n</peer-message>\nReply with the send tool; this session cannot see your screen\.\n?$'
target: { source: file, path: samples/report-web.txt }
arm: both
---
