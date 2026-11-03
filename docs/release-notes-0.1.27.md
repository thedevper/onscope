# onscope 0.1.27 release notes

The master pane, made smooth from a day of watching it run real work.

**Answering questions**
- **Answer everything, then send once.** A worker with several open questions gets the owner's picks in one line, `คำตอบทุกข้อ (N): 1. … → … ;; 2. …`, only when each has one. A pick shows as ✓ with เปลี่ยน, and the card counts ตอบแล้ว k/n.
- **Answers survive a reload.** Answered questions and picks live in the store, so reloading the master no longer asks them again.
- **One card for one decision.** The same question from several workers shows once, named for all of them, and the pick goes to each. Haiku suggests pairs worded differently (once per new set of questions); the owner joins them with รวมเป็นข้อเดียว or keeps them apart with ไม่ใช่.
- **อื่นๆ is tied to its question.** It puts `question → ` (and any picks already made) in the worker's prompt with no Enter, then opens the session.
- **Questions with no choices.** `map.mjs --waiting` refuses a question without a trailing `[a | b]`; one already written gets ขอตัวเลือก, which asks the worker to rewrite it. A line of `[]` alone asks nothing and is no longer drawn as an empty card.
- **Questions of threads no worker holds** show too: answerable in their session while it runs, with เปิดกลับมา (resume it in a new cmux workspace in its folder) once it is closed.

**Workers**
- **Ask first, then work through; be a thinking partner.** The brief and rule 6: list every question that changes what gets built, in detail and all at once, start only when all are answered, and give your own view and reasons with the recommended choice first.
- **Done workers stay.** `worker.mjs --reported` stamps the report; a worker leaves the pane only when the owner closes it. The counters read done from the thread, so เสร็จ counts.
- **owns always names files.** `--owns` must hold a glob (default `**`); `worker.mjs --scope <name> --owns <files>` sets it on an existing worker. A `--thread` without `thread:` is stored with it, and the pane matches old entries.
- The master skill says to run the worker command as written, never through a shell variable.

**Pane and safety**
- Quota meters and the agents list hold through gaps (the last reading is kept and aged; a slow `claude agents` keeps the last good list for a minute).
- A safety switch preview in a master or worker session says at once that a yes typed there never confirms it.
- rm-trash keeps a trailing `2>/dev/null` on a plain `rm`.
- The README leads with the master and reports real incidents and their fixes.
- Unused code dropped and duplicates folded; the mods line budget is 2,600.
