# onscope 0.7.0 release notes

**You now answer approvals by typing in the master chat, and the pane opens only when you ask for it.** This release
also fixes a worker reading your "no" as a yes (#1516).
5 commits on main since v0.6.0. Issue closed: #1516.

**How you answer now**
- The master says one line for each permission request or approval question a worker waits on: the worker, an id,
  what it asks, until when it waits, and the words to type.
- To say yes, type `approve <id>` or `อนุมัติ <id>`. To pick another choice of a question, add the choice after the
  id. To say no, type `no <id>` or `ไม่อนุมัติ <id>`, with no choice.
- A question's first choice is its yes. Every other choice is a no.
- A permission request waits until the time the master gives, then it is denied and the worker asks again. A question
  waits until you answer it.
- A session that watches its own workers without being the master still asks with a question box, as before.

**The pane**
- No pane opens when a master session starts. Type `/master-pane` to open it. A press there counts as before.
- With the pane closed, the notices and the waiting count still run.
- Worker stalls are recorded only while the pane is open, and the morning report says so.

**What no longer asks you**
- A worker's push of its own branch no longer waits only because the branch tracks `origin/main`. It still waits
  where git's `push.default` is `upstream` or `tracking`, since git may then send it somewhere else.
- A bare `git push --force-with-lease` that git sends to the worker's own branch runs too.
- A request whose call Claude Code has already answered itself is taken back.

**What is now refused at once**
- A worker's Bash call that would have waited only because the guard cannot read or split it is denied right away,
  with how to write it again, and is never queued: several steps on one line, a here-document, a zsh `${(…)…}` flag, a
  push in a form or from a folder the guard does not read, a removal of a path held in a variable, and an own push
  cut by `| head -N`.
- This allows nothing. The refusal is no yes, and a call in which a step reads as gated, such as a push to main or a
  deploy, still waits for you.

**Fixes**
- **Your "no" could be read as a yes (#1516), in 0.6.0 and older.** If a question had several choices and you typed a
  yes word with a choice other than the first, such as `อนุมัติ <id> not yet`, it was recorded as an allow and the
  worker was told it was approved. It is now recorded as your no, and an answer stored that way by an older version
  reads as a no too. A press in the pane was not affected. An update cannot undo what a worker already did:
  `approvals.jsonl` in onscope's data folder holds each recorded answer and its choice.

**Reviews**
- A pull request in a repo where a colleague merges is now, at every review depth, read by one separate reviewer and
  run once for real before it is called ready. With no real run, you are told why and you decide.
- `security-review` now runs only when the change touches the security list, at any depth: login and permissions,
  secrets, money, customer data, outside input, deploys, deletes of user data, guards and approvals. When in doubt,
  it runs.

**Less for the master to read**
- The master's rules and skill texts are shorter, and a fresh master reads its handoff cut to size. No guard or
  approval step was taken out.

**After you update**
- Update the marketplace and then each plugin you have: `claude plugin marketplace update onscope`, then
  `claude plugin update <name>@onscope`.
- Restart every Claude Code session, the master and its workers too. A running session keeps the old code.
- `orca-bridge` 0.2.12 changes its texts and its read-only panel to match. `dev`, `dev-ops`, `product`, `qa` and
  `gemini-review` are unchanged.

**Going back to 0.6.0**
Adding the marketplace again over the old entry is refused, so remove it first:
1. `claude plugin marketplace remove onscope`. This uninstalls every plugin from it, and Claude Code says it also
   deletes their saved options, secrets and data where it can. onscope's own data folder, with `approvals.jsonl`,
   stayed in our trial.
2. `claude plugin marketplace add thedevper/onscope@v0.6.0`
3. `claude plugin install onscope@onscope`, then the same for each other plugin you had.
4. Restart every session.

The marketplace then stays on v0.6.0, with #1516 in it. To return to the newest release, remove it again and add
`thedevper/onscope`.

**Not tried**
- The update and the way back were run on macOS with Claude Code 2.1.358 in a throwaway config folder, with a local
  copy of the repository standing in for GitHub. No session was used for real work there.
- Typing an answer from a phone was not tried.
