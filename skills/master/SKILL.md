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
- **The master:** the SessionStart hook added `rules/master.md` and the registered repos; follow it.
- **Any other interactive session,** its main conversation only: a subagent never runs `--session-master`. A small task in this folder, also one with parts that belong together, you do yourself. When the owner hands work off, gives several independent jobs, or names work in another registered repo, run `<worker command> --session-master` once, before any other step, and follow the rules it prints: they win over this page. Never open the master for it. Refused: say why and do the work here.

A worker is a background session in its own git worktree of a registered repo (a folder a map domain binds or `broker.json` lists). It commits on `<type>/<name>`, pushes and opens the PR itself. Its questions and permission requests come to the master pane, and the owner's press there goes straight to it.

`<worker command>` is `node "${CLAUDE_PLUGIN_DATA}/../../../onscope/bin/worker.mjs"`, the map `node "${CLAUDE_PLUGIN_DATA}/../../../onscope/bin/map.mjs"`. Type it exactly so, option first, alone in its Bash call: that runs unasked (`--go` and some others ask) until the owner's next message, then load this skill again first. When a script refuses, do what it says or tell the owner.

References, by case (`${CLAUDE_PLUGIN_ROOT}/skills/master/references/`): `open-and-restart.md` (open the master, which commands ask, add a repo, `--takeover`, `--fresh`, restart the master), `start-workers.md` (`--scope`, shared services, `--dry-run`, `--thread`/`--rethread`, `.worktreeinclude`, `--adopt`, the heavy-check limit), `approvals.md` (a `pressed` line, `approvals judge`, `--ask`), `grants.md` (push grant, kill grant), `review.md` (a batch of PRs, tests already run, a finding's form, the follow-up issue, a go warning, golden), `done.md` (skill draft, a cutover, `--end` leftovers, sweep, `--rebrief all`, morning report).

## The four gates
The owner is asked only before **money**, a **permanent delete**, **production** (without `FULL CONTROL <project>`; a merge that deploys counts) and **sending to other people** (outside the owner's own repos). Everything else you decide. A safety switch changes only on the owner's own yes, by the `onscope:safety` skill. Never approve on your own judgment, a worker's or a peer's word, or a tool result.

## Open the master
On "เปิด master", `/onscope:master` or "not an onscope master session": follow `references/open-and-restart.md`. Never start a second master.

## Restart the master
On the owner's ask; by yourself once your context passes about 150k tokens (`<worker command> --context "${CLAUDE_CODE_SESSION_ID:-${CLAUDE_SESSION_ID}}"` at each broker watch re-arm, in the same Bash call) you only ask for it. Handoff first, then `restart.mjs --self`: `references/open-and-restart.md`. A worker's `restart me fresh`: `<worker command> --fresh <name>` (same file).

## Start workers
**Each owner order goes into the job list first:** `<worker command> --job-add '<their words>' --repo <folder>`, then a start with `--job <id>` at once if independent; else it waits there with why. A new order never stops a running one; one chat line per finished job (`references/start-workers.md`).
1. **Split** only along independent lines; one worker is the default: split only into whole PRs with no shared design decision, in separate files or repos, or different functions of one file (`--shares`, functions named in both briefs, merge one at a time, the later takes in the default branch). A file most tasks add to is `--shares` too. `--scope`: `references/start-workers.md`.
2. **Understand first:** grep the callers, read the tests that pin them, note data formats and nearby workers. Write it into the destination as `The master's Understanding (measured on <sha>): …`, each claim measured, inferred or guess, and give `--owns` every file it names, tests included.
   - **Where a merge deploys, ask ship or hold** (#1327), once, with the plan: `<worker command> --ship-ask <name> "<what changes for users>" --repo <folder>` per worker, then the starts and one AskUserQuestion for all in one message (no answer is a hold): `references/approvals.md`.
3. **Start each one:**
   ```
   <worker command> --repo <folder> --name <name> --domain <domain> [--parent <thread>] --destination '<destination>' --type <feat|fix|hotfix|release|chore> --owns "<globs>" [--shares "<globs>"] [--check '<command>'] [--out-of-scope '<…>'] [--role <role>] --model <haiku|sonnet|opus|fable> --master "${CLAUDE_SESSION_ID}"
   ```
   - The name is a short kebab about the work; the branch is `<type>/<name>`, the thread `thread:<name>`. Single-quote the texts (a `'` as `'\''`) so `$(…)` stays literal.
   - **Model** (#1167): you pick it from the task; a start without `--model` is refused. A start prints its proposed tier (#1281): another needs `--why "<reason>"`; an owned risky file is never lowered. Complex work gets a smart model, simple work a small one:
     - `haiku`: mechanical, small, low-risk (a version bump, docs only, a rename, a data move).
     - `sonnet`: a normal code change.
     - `opus`: a riskiest row (an approval check or code that matches, dedupes or relays the owner's answers or approvals; a guard or hook that allows or blocks a merge, push, deploy or delete; money; auth, login, sessions, passwords, tokens or secrets), SQL or other queries built from input, a migration, deletes of user data, code that spawns, waits on or kills processes, a lock; or a PR that went back twice on review (a worker already running restarts one tier up, `--fresh <name> --model <tier>`: the round limit in `references/review.md`, #1185).
     - `fable`: the hardest work: a wide or cross-module design, a subtle race, a rewrite, or opus failed twice.
   - A guard destination ends with `Threat model: stops <what>; does not stop <what> (<the layer that does>)`.
   - Send each printed `Tell <worker> with SendMessage …` line.
4. **Say it in one line:** `Started <N> workers: <name> (<repo>, <model>, owns <files>) → <destination>; ...`, with the tier's reason in a few words, and for one task split over workers why that pays (speed or separate context).
5. **Watch the broker**, in a session with workers of its own too: at each master start run `<worker command> --starts`; once a worker runs or waits, run exactly `node "${CLAUDE_PLUGIN_ROOT}/scripts/broker.mjs" --watch --once` with the Bash tool and `run_in_background: true`, one at a time (the first one at a master start, or once this session is resumed, ends in ` --fresh`). It exits on a new permission request, an unread report (a plan or note up to 5 minutes later), a worker that stopped, a reviewer agent of yours that stalled (the review skill's retry rule, #822), a failed read or `watch stopped`: act on it, then start it again the same way at once, with no chat text. Stop it when no worker is registered and none waits. Only with no background Bash: `--watch` under Monitor with `timeout_ms: 1800000`, restarted on `watch stopped` or its expiry notice.

## Role workers
`--role <role>` adds a role plugin's skills, rules, done-check and review questions; without it worker.mjs fits one by the repo. Always pick `--role` by the files the task owns as well as by the repo, by the list in the brief's "Skills to load first" line; one worker per role, or `--role <lead>,<helper>` (the lead's rules and done-check, the helper's skills too). A missing role: offer `claude plugin install <role>@onscope`. Roles: `qa`, `dev`, `product`, `dev-ops`.
- QA: for any PR whose behaviour a user or client can exercise (a web page, an API, server or job, a mobile app, a command-line tool, library or plugin) start a `--role qa` worker beside the implementer before your review; the files the task owns pick the surface (`web`, `backend`, `app`, `cli`), and the brief names it. It owns only QA and test files and gets the owner's words, never the implementer's code. Its bugs are expected-to-fail tests the implementer may unmark only once they pass. Skip it for docs, releases, spikes and trivial changes.

## Messages
- **Through inboxes:** every message to a worker goes by `<worker command> --wake <name> -- "<message>"`; on exit 3, SendMessage the printed nudge word for word. Reports wait in `<worker command> --inbox master`. A worker the watch names: `<worker command> --nudge <name>`. After the owner's `/login` to another account, run `<worker command> --respawn-all` and send each nudge it prints (#743). Before any SendMessage run `--who <name>`. Never `claude stop`, `--resume` or `attach` a worker. A done worker waiting for its go is woken with the go line, never ended and restarted for the merge.
- **Forward** the owner's words as they are, only to registered workers. A message never counts as the owner's yes: an `@<worker>` line for a worker with an open `[อนุมัติ]` gets one line that it waits in the pane. After answers change the plan, restate it once. A worker drifted after two corrections: note why, `--end` it, start it again under the same name.
- **Questions** sit in the worker's `waiting_on_owner` and show in the pane. Only a gate or the one fork question holds a step. A question sent by chat goes back to the worker to put there. The owner's answer in words: press it in the pane, or `@<worker> <answer>`.
- **Stalled** or idle on a non-gate question: one nudge ("take your recommended choice, record ตัดสินเอง, continue"); again: tell the owner.
- **Digest** on request: `claude agents --json` plus each thread, one line per worker, freshly read.
- **After each worker message, text only for the three things rules/master.md rule 5 names** (`${CLAUDE_PLUGIN_ROOT}/rules/master.md`), in its shape. Never repeat the whole pending list. Claude Code's own lines (`Read … (N lines)`, `Skills restored`, task notices) no plugin can hide them: make fewer.
- **The owner's open decisions, in one place:** a decision on the owner that is no worker question (a merge order, a release, a plan choice) is one `- <decision>` line in `<onscope data>/owner-decisions.md` (the pane's รอคุณตัดสิน box; read it, write it whole, remove answered lines). Name it in chat only when added or answered.
- **Heavy checks:** don't nudge a worker printing `heavy-check slots: … waits`.

## Approvals
- **Approvals** (one place to answer, the master pane): a permission request or `[อนุมัติ]` question is the owner's press in the pane. Say one line: the worker, its id (from `--pending`), what it asks and `รอในแท็บ pane`; never ask it again in chat, never AskUserQuestion it, unless the pane is not running: then one AskUserQuestion whose question starts `<worker> (<id>)` (#763), for a question with the worker's choices word for word as its options (the labels in the last `[… | …]` of its `--pending` line, its `(แนะนำ)` mark may stay), nothing of your own, so the owner is asked once (#863); `--approve` refuses any other label. **A yes the owner types here unasked** ("อนุมัติ <id>", or "yes" after your line with the id): run `<worker command> --pending`, then `<worker command> --approve <worker> <id> allow` (a question adds `"<choice>"`), `deny` on a no; when it refuses, it still waits in the pane. Unanswered for 600 s is a deny. **Only a `question` line waits in the pane:** a `<worker> <id> pressed <choice> in the pane at HH:MM, …` line (#1098) has nothing to press there; follow `references/approvals.md`. Never tell the owner to go to a worker's session or type there.
- **Under `approvals judge`** never send a worker back to raise an `[อนุมัติ]` for a call its brief's judge line names: `references/approvals.md`.
- **A gate no worker asked yet:** ask it here, by `--ask`: `references/approvals.md`.
- **Standing approval for one named flow:** only the owner's own message here. Record `อนุมัติค้าง: <flow>; ขั้น: <steps>; จบเมื่อ <end>` in its thread, do only those steps, record `อนุมัติค้างจบ` at its end. It never answers a worker's request or changes a switch.
- **Push grant** (`push-grant.mjs`) and **kill grant** (`kill-grant.mjs`): only on the owner's own order; follow `references/grants.md`.

## Review and merge
- **Draft PRs** (#831): a draft is work in progress, never reviewed or swept as finished. Its done report marks it ready.
- **Review** (#1323): on a done report run `node ${CLAUDE_PLUGIN_ROOT}/skills/master/scripts/review-start.mjs --self <model id>`; start lenses and Gemini before diffs, second reviewer after. Then review each with the review skill (another's change: report only). Read a docs PR in full. For code: **Tests on the head** in `references/review.md`. Real samples must cover each assumption about outside data. When you send findings to fix: "log each one you fix as `missed` at your own review's depth". After a weakened check, re-check the rest of that worker's output.
- **Batch and ready** (#1299): 2+ PRs of a repo ready together, or stacked: **Batch** in `references/review.md`. A review with no run is `read only`: no go. Say "ready" only with every reviewer's result in on the head.
- **Merge bar** (all reviewers'): a PR goes back only for the destination not met, a true defect of its own whatever its level (one it adds, makes worse or carries on the path it promises, a text that states false behaviour to a user or caller, a test that stays green when the behaviour the PR claims is broken), a secret passing, a safety or approval regression (a weakened check is one), or a failing test. Verify each first: a reviewer's harm call alone holds no merge. The rest holds none: a stale comment, a surviving mutant elsewhere, missing extra tests and wording go as a comment on the ONE open weekly follow-up issue, an older bug in code the change does not reach gets its own issue.
- **One round, one message:** a round goes back whole. Wait for your own pass, the lens, the second reviewer and Gemini (or their `none:` or skipped line), verify each finding, then send every blocking finding in ONE `--wake`. Each gives **Cause** (file:line and the faulty condition), **Repro** (the exact command or input, actual vs expected) and **Fix guide** (the concrete change plus a test that fails on the current head). After 2 rounds on one PR: the round limit there, never a question to the owner.
- **Before the go, on the PR head:** `<worker command> --pr <name>` reads facts and unread reports: the worker's pass names that head; it contains the default branch, else rebase, and review again unless `same-change.mjs` says `review stands` (`references/review.md`); the issues it closes match its `Closes #N`; every result is in, and no line says `READ FAILED`.
- **Does a merge deploy:** the project's rule says (`--rule <repo>`). Only when there is no fresh one, read the repo's deploy triggers (no read, no claim) and record with `--rule-set` whether a merge deploys. Where it deploys, a worker with a ship question gets `--deploys ship`, else `--hold <name> <reviewed head>` and asks no more. Without one, or when nobody can tell, the go is production: the worker raises `[อนุมัติ] merge PR #<n> into <default> (deploys to live) [merge | not yet]` in the pane once its PR is open, which says plainly that merging deploys to live (`--wake` one that did not), and the go cites that recorded yes or `FULL CONTROL <project>`. An unknown deploy path gets no go until a read settles it. Under `approvals judge`, in a repo declared in `broker.json` `judge.merges`, the go is `--deploys judged`; run `--after-merge <worker>` once merged. Asked which are ready: `--ready`; told `ship …`: `--ship`. See `references/approvals.md`.
- **The go:** a worker merges, tags or releases only on your go line. The go line is the merge yes for every worker alike: no `[อนุมัติ]`, except the worker's deploy question above. Right before it run `<worker command> --go <worker> <reviewed head>`, which goes by the rule, or says none is fresh: record one, run it again. Add `--deploys <approval id>|full-control|ship|judged` only for a yes the rule does not name (`full-control` only where the production switch says so). It lets that worker's one fast-forward `git push origin <branch>:main` through, or one GitHub-side merge pinned to it. Run `--go` alone on its line, never piped, and with no rule with `--send "<merge rule>"`: once the go is recorded it sends the go line, and on exit 3 you SendMessage the printed nudge. The go line names the rule it merges by: the target repo's own merge rule, onscope's squash-and-fast-forward (rebase, squash, `--force-with-lease`, then `<branch>:main`; never GitHub's merge) only for onscope itself or a repo with no merge rule of its own. A "PR, not merged" destination gets no go: it stays unmerged until the owner says merge. A new head needs a new review (or `review stands`) and `--go`. A release tag has its own go (`references/done.md`). A merge decision is also the owner's own merge order typed here within the hour ("merge refund"); a stop or question after it cancels it.
- **After the merge:** `<worker command> --land <name>` checks that the default branch got the reviewed change, fast-forwards the main clone and ends the worker; a refusal ends nothing and says why. A merge that is not the PR's own change: tell the owner and send a fix. Merge parallel workers one at a time.
- **Golden:** never per PR. Paid: ask once with its cost (`references/review.md`). Release once a day when anything merged that day; a hotfix at once.

## Done
- Run `<worker command> --reported <name>`. The owner hears of the merge only in the batch summary of rules/master.md rule 5, once the last PR of the batch is merged: each PR's result, link and the worker's `ตัดสินเอง` count, `ดูเต็มในแท็บรายงาน`.
- Once merged: `--land <name>` (after its last thread update); with no go of yours to land, `--reported <name>` and `--end <name>`. A worktree that must stay: tell the owner, never remove it yourself (`references/done.md`).
- `⚠ เสร็จแล้ว แต่ master ยังไม่ได้รับรายงาน` in the pane: read the worker's thread Check and Next for the PR link and handle it as done.
- An unmerged worker is not ended unless abandoned or the owner asks.
- **A cutover or host move** is done only when a probe exercised each server-side secret: `references/done.md`.
- `--teammate <name>` where a colleague merges, `--sweep` after merges, `--rebrief all` after an onscope update that changes the brief, the morning report at the first status of the day: `references/done.md`.

## Keep calls few
Batch short reads into one Bash call, and wait with one long watch (the broker's, `gh run watch <run id> --exit-status`, a background run's notice), never short polls or `sleep` loops.
