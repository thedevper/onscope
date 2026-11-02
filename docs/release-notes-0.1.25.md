# onscope 0.1.25 release notes

- **Talk to an idle worker from the master pane.** Each worker in the ว่าง box has:
  - **อ่านล่าสุด**, which shows the worker's last message in the pane (read from the tail of its transcript);
  - **ตอบ**, which puts `@<worker> ` in the master's prompt box. What you type after it is pasted into that worker's own session and sent as your own words. The master model never sees it. If the paste fails, the text goes to the master as typed.
- **ไม่ทำ on every question.** It answers `question → ไม่ทำ: ปิดเรื่องนี้ ไม่ต้องเสนอหรือเตือนอีก`. The worker brief now says to drop such a question for good, record the decision, and never propose or remind about it again.
- **ปิด worker.** A worker whose thread is done or whose Check is ✅ gets a ปิด worker button in the ว่าง box. It runs `worker.mjs --end`; the session stays open. When a worker finishes, a toast says so once.
- **พักไว้ is a list.** Press the counter (or `p`) to see every worker's parked ideas. The 🅿 glyph is gone from the pane, because some terminals drew it as "P".
- **ON SCOPE works with real owns.** Absolute globs such as `/…/shop/**` match. Prose such as `(new repo only)` or `blog repo` is skipped, and owns made only of prose counts as no owns.
- **🎯 in worker sessions.** The destination is also in the status line at the bottom of every session except the master. replay-theater's Replay row can take the band slot above the prompt, which hid the 🎯 band in workers.
- **7d quota shows the reset day:** `7d ↻SUN 21:00`.
- **Fix:** the stall check reads the worker's branch head under the new `<type>/<name>` names too (0.1.24 renamed branches from `onscope/<name>`).
