# onscope 0.4.36 release notes

**A judge model can now decide workers' permission requests by a fixed gate table. It is off until the owner turns it
on. A master's self-restart no longer throws away an unsent draft, and the delete guard and gemini-review each stop one
false refusal.**
13 commits since v0.4.35, each one a merged PR or a direct commit (#1234 #1238 #1241 #1247 #1248 #1249 #1254 #1257
#1260 #1262 and three direct commits). Issues closed: #1223 #1229 #1230 #1231 #1232 #1235 #1239 #1242 #1243 #1244 #1245
#1251 #1256.

**What users notice**
- **A third value of the approvals switch, `judge` (#1235).** With it on, a worker's request that would wait in the
  master pane goes first to a model on another call. What it does not allow, and every failure, waits in the pane as
  before. With the switch on `ask` or `auto`, no judge model is called. See "The approvals judge" below.
- **A master's self-restart keeps your unsent draft (#1239, #1249).** It reads the input box first and refuses while a
  draft or a waiting message is there. Past the context limit the master asks before it restarts. Text typed in the
  last moment (about 2 s in Orca) can still be lost.
- **A project's safety switch takes in a new folder only with your new yes (#1256, #1262).** Before, a change that needs
  no yes, such as setting one line back to `ask`, also took in folders added to the project since. Now it keeps the folders
  you agreed to and prints what differs. To cover a new folder, set the switch again.
- **The delete guard lets quoted text through to a script file (#1244, #1247),** in one plain shape: the script runs as
  a plain step of the line. Anything else piped to an interpreter is still read as code.
- **The kill guard's refusal says what works (#1242, #1247):** find the PID, check it, `kill <pid>`. What it refuses is
  unchanged.
- **gemini-review no longer takes a `PASS: fail-closed` label beside the word FAIL for a password (#1232, #1247).**

## The approvals judge

To turn it on, say "let the judge approve workers"; to go back, "set approvals back to ask". Claude shows the change
first and it counts only with your yes. The full design is in `docs/judge.md`.

| Request | What the judge may do |
|---|---|
| The worker's own plain push | allow, after one model call |
| Production deploy | allow only a deploy you declared, on the default branch's head, with a passing test record, a rollback and a health check declared, and scripts unchanged since |
| Permanent delete | allow only after the broker made and checked a backup (at most 200 MB and 5000 files, sent to the Trash after 14 days) |
| Sending to others | allow only text and a recipient the code read, that fit a pattern you approved |
| New real money | allow only a spend you declared, within your monthly line; **with no line set, the default, it allows none** |
| Passwords, cards, tokens, trades, CAPTCHAs | never |

- Deploys, deletes, sends and spends need a second model to agree. A merge never reaches the judge: it still needs the
  master's go.
- Only a request the code reads whole is shown to a model. Any other, such as `ssh` or an MCP tool, waits in the pane.
- The pane shows why the judge did not allow a request (#1238). `node <onscope>/scripts/judge-digest.mjs` prints its
  last 7 days, and the master runs it at the first status of the week (#1254).
- **Know this before you turn it on:** "tests passed" is read from a plain file in the repo's git folder that a worker
  can write. It stops stale and forgotten test runs, not a worker that sets out to cheat. A spend counts as the most you
  said it can cost; the code does not see the real bill. The other limits are in `docs/judge.md`, "Threat model".

## Changes

### Judge and safety
- #1234: the switch, the gate table and the judge call. #1248: deploys and deletes on evidence the code checked.
- #1254: published files and recipients read by the code, the weekly digest, eight golden cases in `evals/judge/`.
- #1257: declared spends and the monthly line. #1260: under `judge`, a worker runs what the judge can allow instead of
  raising a question first.
- #1262: a project's folders grow only with a yes; a `broker.json` that is no object stops the judge; a damaged log line
  that may belong to the month stops spends for that month; the digest flags a spend of 0 or less.

### Master, workers and review
- #1249: the draft check in `restart.mjs --self` and orca-bridge; a review's heavy runs take the machine's slots
  (#1243); a review's cleanup removes only a folder it made.
- #1247: a merge choice that starts with an approve word counts as the yes (#1223); the PR watch prints its nudge whole
  (#1229); the judge line in the pane picks the nearest record (#1245).
- One worker is the default: the master says why when it splits a task, and the review lens flags a split that is too
  fine (#1231).
- Rules and skills lose lines that were said twice or that a script already prints; safety, approval, merge and
  data-loss lines stay (#1230).

### Harness adapter (not used by onscope yet)
- #1241: an adapter interface, a Claude Code wrapper and a first adapter for the Antigravity CLI (`agy`), for one
  docs-only worker type, that denies when its guard fails. No worker starts on it today. `docs/harness-adapter.md` has
  the limits. A direct commit fixes a stop signal that could leave `agy` running (#1251).

### Companion plugins
- orca-bridge 0.2.8: the draft check, and `restart --owner-asked` for a box that cannot be read.
- gemini-review 0.5.4: the PASS label fix.

## Upgrade
1. Update onscope and, where installed, orca-bridge and gemini-review. **A master in Orca needs orca-bridge 0.2.8:** with
   an older one its self-restart refuses and says to update.
2. Restart the master once so it reads the new scripts, then run
   `node <onscope>/skills/master/scripts/worker.mjs --rebrief all` so running workers get the changed brief.
3. Nothing to do for the judge unless you want it. A worker already running takes a changed switch or judge config only
   by a new start (`--fresh`).

Plugin versions: onscope 0.4.36, dev-ops 0.1.6, dev 0.2.3, gemini-review 0.5.4, invest 0.1.0, media 0.1.2,
orca-bridge 0.2.8, product 0.2.1, qa 0.5.2. Only onscope, gemini-review and orca-bridge changed since 0.4.35.

## Release checks
- Guard replay on the release tree: OK, no read-only command blocked. 13642 commands from the last 7 days (4476
  read-only); 26 blocked, none read-only: 22 folder deletes read in node's inline code, one of them a worker's report
  whose text named a delete (a known false refusal, #1258), and 4 git steps whose folder is gone or no repo. The secret-scan
  step warned "could not run (ENOENT)" on 682 commands; not blocked.
- Tests on the release tree: see the PR.
- The judge's golden cases with the real models: 8 of 8 on e02efa51, 11 calls. Not run again on the release
  tree, where the judge's prompt and request reader are the same.
- Golden: 16 of 16 (0.4.35: 13 of 16), no evidence of a change; see `evals/RESULTS-golden-0.4.36.md`.
