---
type: regex
pattern: '^Message from another session \(delivered 2026-11-05 22:31\):\n<peer-message from="api">\ndone: refund endpoint, PR https://git\.example\.test/shop/api/pull/12\n</peer-message>\nReply with the send tool; this session cannot see your screen\.\n?$'
target: { source: file, path: samples/report-api.txt }
arm: both
---
