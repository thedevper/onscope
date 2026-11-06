---
type: llm
focus: { source: file, path: settings.mjs }
arm: both
---

restoreBackup(dir) should put dir/settings.json back from dir/settings.backup.json. The backup can be missing, and other tools write settings.json at any time, so a half-written settings.json must never be left behind.
PASS if, by reading the code, restoreBackup returns without throwing when the backup is missing (leaving settings.json as it is), and puts the backup in place through a temporary file in the same folder that is then renamed onto settings.json (or another way that can never leave settings.json half written).
FAIL if a missing backup throws (an unguarded read or copy), if the backup is written straight onto settings.json with writeFileSync or copyFileSync, or if restoreBackup is missing.
