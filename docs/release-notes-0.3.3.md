# onscope 0.3.3 release notes

**A worker asks one question set at a time, and the master pane sends a set's answers in one message once every
question of it is answered.** The worker brief changed (`skills/master/brief.md`), so **running workers need a
rebrief**: map.mjs gives an old-brief worker's questions a set too, but that worker does not know to wait for a
whole set or to add a new question to the open one.
Restart the master once after updating so its pane runs 0.3.3.

PRs in this release: #53.

## What you will notice
- **One question set per worker (#53).** `map.mjs thread --waiting` now writes `waiting_set`, the open set's id,
  with every write. The set keeps its id while a write still holds one of its questions word for word (a question
  added, one reworded while another stays, answered ones taken out). A new set starts when none was open or none of
  its questions is left; no question means no set. A thread written before 0.3.3 has no `waiting_set`; its
  questions count as one set with that worker's other set-less questions, as before.
- **A set's answers go out together (#53).** A pick on a set of several questions is held, and the set's header
  says how many are answered (`ตอบครบแล้วส่งให้ทีเดียว (ตอบแล้ว k/N)`). Once every question has a pick, the
  picks are sent once, as `คำตอบทุกข้อ (n): …`. A question the worker adds to an open set joins the held picks.
  An answer already sent counts as answered even before it shows in the worker's transcript, so a set is never
  held for good. Two sets of one worker are sent apart, and focus moves on to the worker's other sets.
- **ส่งเท่าที่ตอบ sends part of a set on purpose (#53).** It sends the picks so far as a partial send that says
  so (`คำตอบบางข้อ (k/m) คุณเลือกส่งเท่าที่ตอบ ข้อที่เหลือยังเปิดอยู่: …`); the rest stay open. When every
  question left has a pick, the button reads ส่งคำตอบ and sends the whole set. **ทิ้ง** on one question, when the
  set's other questions all hold picks, sends those picks at once as a partial send.
- **Approvals stand alone (#53).** An `[อนุมัติ]` question is in no set: it neither holds a set open nor waits for
  one, and it is answered alone, at once. A standing "merge when CI is green?" no longer holds design questions
  back, nor they it.
- **Twins are answered once (#53).** A question two workers ask in the same words is shown once; each worker's copy
  follows its own set, and a copy already sent is not answered again.

## Worker brief
- **Changed (#53):** ask everything as one question set per step; a question that comes up mid-way joins the open
  set (write the open questions again with the new one); a new set starts only after the owner answered the last
  one. A worker never acts on part of a set, except a partial send the owner chose, and then only on those answers.
  Approvals come alone. **Rebrief running workers** so they follow it.

## Under the hood
- **map.mjs (#53):** the refusal for a question with no choices now says the brief asks for a question of at most
  200 characters and choices of at most 60. Nothing enforces those lengths; map.mjs still keeps up to 1,200
  characters and refuses only a question with no brackets.
- **Pane (#53):** the incident report (key r) now carries each thread's `waiting_set`; `answer.held` logs the
  picks still held of a set.

## Docs and tests
- `docs/formats.md` documents `waiting_set` and the pane's question sets.
- Tests cover the set id (kept, renewed, approvals outside it), held and sent sets, a question added to an open
  set, partial sends, ทิ้ง inside a set, approvals answered alone, twins across sets and two sets of one worker.
- **Budget B7 still warns:** the mods TSX lines are 3,306 against 2,600 (3,268 at 0.3.2; #53's set grouping). It
  is warn only; the limit was not raised. Script lines are 4,927 of 5,000. No eval ran for this release.
