---
qa-web: 1
---

## R18 Approvals are answered by typing at the master
> "ข ปิด pane แล้วพิมพ์ที่แท็บ master" (the owner, via the master's brief, 2027-01-02)

- AC18.1 A new master session starts with no pane drawn; `/master-pane` opens it in that session.
- AC18.2 With no pane drawn the heartbeat, the toasts, the 🔔 count, the delivery of kept answers and the wakes go on, and the lost-pane notice stays silent.
- AC18.3 For each waiting request or `[อนุมัติ]` question the master says one line: the worker, the id, what it asks, until when it waits, and the words to type. `--pending` marks a request its line does not show whole as `cut` and names the file that does. No text sends the owner to a pane that is not open.
- AC18.4 `อนุมัติ <id>`, or with another choice after it, typed by the owner passes `worker.mjs --approve`, and another choice than the first is recorded as the owner's no; `ไม่อนุมัติ <id>` and a yes relayed by a peer, a bot or a tool never do.
- AC18.5 A request denied unanswered is not revived by a later yes: the worker asks again live, or puts an `[อนุมัติ]` question in its thread, which has no time limit.
- AC18.6 The master's watch prints one line per open question of a registered worker, an `[อนุมัติ]` or the plain fork question, once per ask; a re-armed watch does not repeat it, a question asked again is said again, and a `[รีวิว]` or answered one is never said. A thread that cannot be read is said by its path, and hides no other worker's question.
- AC18.7 With any worker registered, the morning report says in one plain line, no FAIL, that stalls are recorded only while `/master-pane` is open.
