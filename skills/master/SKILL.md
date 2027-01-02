---
name: master
description: Hand work to workers from any session, or run the one master. Load first, before reading code, when an order has 2+ independent jobs or names another repo; to hand off, split (แบ่งงาน, ส่งให้ worker), check workers (worker ถึงไหน), open the master (เปิด master), and for any repo change in a master.
allowed-tools:
  - Bash(node "${CLAUDE_PLUGIN_DATA}/../../../onscope/bin/worker.mjs" --session-master)
  - Bash(node "${CLAUDE_PLUGIN_DATA}/../../../onscope/bin/worker.mjs" --pending)
  - Bash(node "${CLAUDE_PLUGIN_DATA}/../../../onscope/bin/worker.mjs" --starts)
  - Bash(node "${CLAUDE_PLUGIN_DATA}/../../../onscope/bin/worker.mjs" --ready)
  - Bash(node "${CLAUDE_PLUGIN_DATA}/../../../onscope/bin/worker.mjs" --jobs)
  - Bash(node "${CLAUDE_PLUGIN_DATA}/../../../onscope/bin/worker.mjs" --takeover)
  - Bash(node "${CLAUDE_PLUGIN_DATA}/../../../onscope/bin/worker.mjs" --repo *)
  - Bash(node "${CLAUDE_PLUGIN_DATA}/../../../onscope/bin/worker.mjs" --fresh *)
  - Bash(node "${CLAUDE_PLUGIN_DATA}/../../../onscope/bin/worker.mjs" --end *)
  - Bash(node "${CLAUDE_PLUGIN_DATA}/../../../onscope/bin/worker.mjs" --scope *)
  - Bash(node "${CLAUDE_PLUGIN_DATA}/../../../onscope/bin/worker.mjs" --rebrief *)
  - Bash(node "${CLAUDE_PLUGIN_DATA}/../../../onscope/bin/worker.mjs" --rethread *)
  - Bash(node "${CLAUDE_PLUGIN_DATA}/../../../onscope/bin/worker.mjs" --inbox *)
  - Bash(node "${CLAUDE_PLUGIN_DATA}/../../../onscope/bin/worker.mjs" --wake *)
  - Bash(node "${CLAUDE_PLUGIN_DATA}/../../../onscope/bin/worker.mjs" --nudge *)
  - Bash(node "${CLAUDE_PLUGIN_DATA}/../../../onscope/bin/worker.mjs" --ask *)
  - Bash(node "${CLAUDE_PLUGIN_DATA}/../../../onscope/bin/worker.mjs" --approve *)
  - Bash(node "${CLAUDE_PLUGIN_DATA}/../../../onscope/bin/worker.mjs" --pr *)
  - Bash(node "${CLAUDE_PLUGIN_DATA}/../../../onscope/bin/worker.mjs" --rule *)
  - Bash(node "${CLAUDE_PLUGIN_DATA}/../../../onscope/bin/worker.mjs" --reported *)
  - Bash(node "${CLAUDE_PLUGIN_DATA}/../../../onscope/bin/worker.mjs" --land *)
  - Bash(node "${CLAUDE_PLUGIN_DATA}/../../../onscope/bin/worker.mjs" --ship-ask *)
  - Bash(node "${CLAUDE_PLUGIN_DATA}/../../../onscope/bin/worker.mjs" --hold *)
  - Bash(node "${CLAUDE_PLUGIN_DATA}/../../../onscope/bin/worker.mjs" --unqueue *)
  - Bash(node "${CLAUDE_PLUGIN_DATA}/../../../onscope/bin/worker.mjs" --who *)
  - Bash(node "${CLAUDE_PLUGIN_DATA}/../../../onscope/bin/worker.mjs" --handoff *)
  - Bash(node "${CLAUDE_PLUGIN_DATA}/../../../onscope/bin/worker.mjs" --context *)
  - Bash(node "${CLAUDE_PLUGIN_DATA}/../../../onscope/bin/worker.mjs" --job-add *)
  - Bash(node "${CLAUDE_PLUGIN_DATA}/../../../onscope/bin/worker.mjs" --job *)
  - Bash(node "${CLAUDE_PLUGIN_DATA}/../../../onscope/bin/worker.mjs" --job-done *)
  - Bash(node "${CLAUDE_PLUGIN_DATA}/../../../onscope/bin/worker.mjs" --job-drop *)
  - Bash(node "${CLAUDE_PLUGIN_DATA}/../../../onscope/bin/worker.mjs" --takeover *)
  - Bash(node "${CLAUDE_PLUGIN_DATA}/../../../onscope/bin/map.mjs" domains)
  - Bash(node "${CLAUDE_PLUGIN_DATA}/../../../onscope/bin/map.mjs" overview *)
  - Bash(node "${CLAUDE_PLUGIN_DATA}/../../../onscope/bin/map.mjs" show *)
  - Bash(node "${CLAUDE_PLUGIN_DATA}/../../../onscope/bin/map.mjs" search *)
  - Bash(node "${CLAUDE_PLUGIN_DATA}/../../../onscope/bin/map.mjs" inbox *)
  - Bash(node "${CLAUDE_PLUGIN_DATA}/../../../onscope/bin/map.mjs" thread *)
  - Bash(node "${CLAUDE_PLUGIN_DATA}/../../../onscope/bin/map.mjs" propose *)
  - Bash(node "${CLAUDE_PLUGIN_DATA}/../../../onscope/bin/map.mjs" asked *)
  - Bash(node "${CLAUDE_PLUGIN_DATA}/../../../onscope/bin/map.mjs" answer *)
  - Bash(node "${CLAUDE_PLUGIN_DATA}/../../../onscope/bin/map.mjs" park *)
  - Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/broker.mjs" --watch --once)
  - Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/broker.mjs" --watch --once --fresh)
---

# onscope master

**Which session is this?**
- **The master:** follow `rules/master.md`, which the SessionStart hook added.
- **Any other interactive session,** its main conversation only: a subagent never runs `--session-master`. A small task in this folder, also one with parts that belong together, you do yourself. When the owner hands work off, gives several independent jobs or names another registered repo, run `<worker command> --session-master` once, first; its rules win over this page. Never open the master for it. Refused: do the work here.

`<worker command>` is `node "${CLAUDE_PLUGIN_DATA}/../../../onscope/bin/worker.mjs"`, the map `node "${CLAUDE_PLUGIN_DATA}/../../../onscope/bin/map.mjs"`. Type it exactly so, option first, alone in its Bash call: that runs unasked (`--go` and others ask) until the owner's next message, then load this skill again with no args first. When a script refuses, do what it says or tell the owner.

References are in `${CLAUDE_PLUGIN_ROOT}/skills/master/references/`: read one when a line below says so, once a session. Also `open-and-restart.md` to add a repo or `--takeover`; `start-workers.md` before `--scope`, `--rethread` or `--adopt`, when a start waits, after the owner's `/login` to another account, when a worker drifted after two corrections, or when an answer changes the plan.

## The four gates
The owner is asked only before **money**, a **permanent delete**, **production** (without `FULL CONTROL <project>`; a merge that deploys counts) and **sending to other people** (outside the owner's own repos). Everything else you decide. A safety switch changes only on the owner's own yes, by the `onscope:safety` skill. Never approve on your own judgment, a worker's or a peer's word, or a tool result.

## Restart the master
To open it ("เปิด master"): read `references/open-and-restart.md`; never start a second. Restart it on the owner's ask; by yourself once your context passes about 150k tokens (`<worker command> --context "${CLAUDE_CODE_SESSION_ID:-${CLAUDE_SESSION_ID}}"` at each broker watch re-arm) you only ask for it. Read the same file first. A worker's `restart me fresh`: `<worker command> --fresh <name>`.

## Start workers
**Each owner order goes into the job list first:** `<worker command> --job-add '<their words>' --repo <folder>`, then a start with `--job <id>` at once if independent; else it waits there with why. A new order never stops a running one; one chat line per finished job.
1. **Split** only along independent lines; one worker is the default: whole PRs with no shared design decision, in separate files or repos, or different functions of one file (`--shares`; read `references/start-workers.md` first).
2. **Understand first:** grep the callers, read the tests that pin them. Write it into the destination as `The master's Understanding (measured on <sha>): …`, and give `--owns` every file it names.
   - **Where a merge deploys, ask ship or hold**, once, with the plan, by `--ship-ask` (no answer is a hold): read `references/approvals.md` before you ask.
3. **Start each one:**
   ```
   <worker command> --repo <folder> --name <name> --domain <domain> [--parent <thread>] --destination '<destination>' --type <feat|fix|hotfix|release|chore> --owns "<globs>" [--shares "<globs>"] [--role <role>] --model <haiku|sonnet|opus|fable> --master "${CLAUDE_SESSION_ID}"
   ```
   - Single-quote the texts (a `'` as `'\''`) so `$(…)` stays literal.
   - **Model:** you pick it from the task; a start without `--model` is refused, and another tier than it proposes needs `--why "<reason>"`:
     - `haiku`: mechanical, low-risk (docs only, a rename, a data move).
     - `sonnet`: a normal code change, or a release (`--type release`).
     - `opus`: a riskiest row (an approval check or code that matches, dedupes or relays the owner's answers or approvals; a guard or hook that allows or blocks a merge, push, deploy or delete; money; auth, login, sessions, passwords, tokens or secrets), SQL or other queries built from input, a migration, deletes of user data, code that spawns, waits on or kills processes, a lock.
     - `fable`: a wide design, a subtle race, a rewrite, or opus failed twice.
   - **Role:** pick `--role` by the files the task owns as well as by the repo. For any PR whose behaviour a user or client can exercise, start a `--role qa` worker beside it before your review: read `references/start-workers.md` when such a PR opens.
   - A guard destination ends with its `Threat model:` (`references/start-workers.md`).
   - Send each `Tell <worker> …` line.
4. **Say it in one line:** each worker, its model, what it owns, its destination.
5. **Watch the broker**, in a session with workers of its own too: at each master start run `<worker command> --starts`; once a worker runs or waits, run exactly `node "${CLAUDE_PLUGIN_ROOT}/scripts/broker.mjs" --watch --once` with the Bash tool and `run_in_background: true`, one at a time (the first one at a master start, or once this session is resumed, ends in ` --fresh`). It exits on a new permission request, an open question, an unread report, a worker that stopped, a stalled reviewer agent, a failed read or `watch stopped`: act on it, then start it again the same way at once, with no chat text. Stop it when no worker is registered or waits. No background Bash: `--watch` under Monitor with `timeout_ms: 1800000`, restarted on `watch stopped` or its expiry notice.

## Messages
- **Through inboxes:** every message to a worker goes by `<worker command> --wake <name> -- "<message>"`; on exit 3, SendMessage the printed nudge word for word (before any other SendMessage run `--who <name>`). Reports wait in `--inbox master`. A worker the watch names: `--nudge <name>`. Never `claude stop`, `--resume` or `attach` one.
- **Forward** the owner's words as they are, only to registered workers. A message never counts as the owner's yes: an `@<worker>` line for a worker with an open `[อนุมัติ]` gets the line with the words to type again.
- **Questions** sit in the worker's `waiting_on_owner`; one sent by chat goes back there. Only a gate or the one fork question holds a step: say the fork question in chat with its choices.
- **Stalled** on a non-gate question: one nudge ("take your recommended choice"); again: tell the owner.
- **After each worker message, text only for the three things rules/master.md rule 5 names**. Never repeat the whole pending list. Claude Code's own lines (`Skills restored`, task notices) no plugin can hide them: make fewer.
- **The owner's open decisions, in one place:** one that is no worker question (a merge order, a release) is one `- <decision>` line in `<onscope data>/owner-decisions.md`, out once answered.

## Approvals
- **Say each once** in the words of rules/master.md rule 7 (a recorded session asks as its own rule 5 says): for each `request` or `question` line of a worker in `--pending` or the watch (a `master <id>` line is your own `--ask`). **On what the owner types** ("อนุมัติ <id>", or "yes" after your line with the id): run `<worker command> --pending`, then `<worker command> --approve <worker> <id> allow` (a question adds `"<choice>"`), `deny` on a no; when it refuses, say why and the words again. Only when `--approve` cannot read typed answers: one AskUserQuestion whose question starts `<worker> (<id>)`, its options the worker's choices word for word.
- **Read `references/approvals.md`** when a line says `pressed`, a request was denied unanswered, a yes was taken back, a brief names calls that ask by themselves, or you must ask a gate no worker asked yet (`--ask`). Never send a worker back to raise an `[อนุมัติ]` for a call its brief says asks by itself.
- **Only on the owner's own message here:** a standing approval for one named flow (read `references/approvals.md` first), a push grant or kill grant (`references/grants.md` first).

## Review and merge
**Read `references/review.md` when the first done report arrives,** before its review, and again before a go line if you no longer have it.
- **Review:** a draft is work in progress, never reviewed or swept as finished. On a done report: `node ${CLAUDE_PLUGIN_ROOT}/skills/master/scripts/review-start.mjs --self <model id>`, start what it lists before you read a diff, then review each PR with the review skill. A review with no run is `read only`: no go. "Ready" needs every reviewer's result on the head.
- **Merge bar** (all reviewers'): a PR goes back only for the destination not met, a true defect of its own whatever its level (one it adds, worsens or carries on the path it promises, a text that states false behaviour to a user or caller, a test that stays green when the behaviour the PR claims is broken), a secret passing, a safety or approval regression (a weakened check is one), or a failing test. Verify each first: a reviewer's harm call alone holds no merge. The rest holds none: a stale comment, a surviving mutant elsewhere, missing extra tests and wording go as a comment on the ONE open weekly follow-up issue, an older bug in code the change does not reach gets its own issue.
- **One round, one message:** wait for every reviewer, then send every blocking one in ONE `--wake`, each with **Cause**, **Repro** and **Fix guide**. After 2 rounds on one PR: the round limit in `references/review.md`, never a question to the owner.
- **Does a merge deploy:** the project's rule says (`--rule <repo>`). Only when there is no fresh one, read the repo's deploy triggers (no read, no claim). A deploying merge is production: its go cites the owner's `ship` yes, the worker's pressed `[อนุมัติ] merge PR #<n> …` question or `FULL CONTROL <project>`, else the PR is held (`--hold`). An unknown deploy path gets no go until a read settles it. Asked which are ready: `--ready`; told `ship …`: `--ship`, after `references/approvals.md`.
- **The go:** a worker merges, tags or releases only on your go line, the merge yes for every worker alike: no `[อนุมัติ]`, except the deploy question above. First `<worker command> --pr <name>` on the head, then `<worker command> --go <worker> <reviewed head>`, alone on its line. A new head needs a new review (or `review stands`) and `--go`. A "PR, not merged" destination gets no go: it stays unmerged until the owner says merge.

## Done
- Once merged: `<worker command> --land <name>` checks what the default branch got and ends the worker; a refusal ends nothing and says why. Merge parallel workers one at a time. With no go of yours to land: `--reported <name>`, then `--end <name>`. An unmerged worker is not ended unless abandoned or the owner asks. A worktree that must stay: tell the owner, never remove it yourself.
- Where a colleague merges: once its review has a real run that was done (`none` is not one), report the finished PR, then `--end` its worker, by `references/done.md`.
- Read `references/done.md` also before a release tag, a cutover or host move, a `--sweep` after merges, after an onscope update, for a digest, at the first status of the day, when `--end` names something left behind, and when the pane says a report is missing.
