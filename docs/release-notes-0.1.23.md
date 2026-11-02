# onscope 0.1.23 release notes

- **Fix:** `map.mjs thread --waiting` kept only the first 8 questions and silently dropped the rest (fuse-mono queued 11 and lost 3). It now keeps every one.
