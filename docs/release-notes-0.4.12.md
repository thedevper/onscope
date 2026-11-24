# onscope 0.4.12 release notes

**Messages between the master and its workers that survive a dead session, approvals that wait for the owner
instead of expiring, workers started with only the plugins their work needs, a master opened in place, a
second reviewer on another model, tighter secret, egress and delete guards, and a new optional plugin,
orca-bridge.** A larger release than 0.4.11: 22 PRs since v0.4.11.

onscope's own behaviour changes mainly in these places (each PR names the rest of its files):
- the worker brief (`skills/master/brief.md`: #627, #588), the master rules (`rules/master.md`: #627, #588) and
  the master skill (`skills/master/SKILL.md`): **running workers need `worker.mjs --rebrief`**;
- the master's scripts: `worker.mjs` (#627, #620, #608, #588), the broker (`scripts/broker.mjs`: #588, #593),
  `master-start.mjs` (#595), `restart.mjs` (#595), `approve.mjs` (#603), the inbox watch (#627) and the new
  `cost.mjs` (#579);
- the master pane (`mods/master-pane.tsx`: #609, #588) and `scripts/session-start.mjs` (#622, #595);
- the guards: the secret scan (`scripts/secret-scan.mjs`: #610, #604), `scripts/lib/redact.mjs` (#615, #608),
  the egress scan (`scripts/egress-scan.mjs`: #598), rm-trash (`mods/rm-trash.tsx`, `scripts/delete-match.mjs`:
  #589, #583) and `scripts/safety-confirm.mjs` (#595);
- `hooks/hooks.json`: the pane-watch hook also runs in a desktop master (#595), and the journal matcher drops
  `MultiEdit` (#589, #583). No hook was added or removed;
- the review skill (#599, #581), the review lens (#581) and the root-cause skill (#578);
- qa-web and qa-app (#582); the test runner (`tests/lib/isolated.mjs`: #619, #626).

Plugin versions: onscope 0.4.12, qa-web 0.4.7 and qa-app 0.1.1 (#582 changed both). orca-bridge 0.1.0 is new
(#626). dev-web (0.1.4), dev-app (0.1.1), dev-backend (0.1.3), dev-ops (0.1.3), qa-backend (0.1.0), po-pm
(0.1.1), ux-ui (0.1.0) and every other plugin keep their versions: none of their files changed since 0.4.11.

PRs in this release: #578, #579, #581, #582, #583, #588, #589, #593, #595, #598, #599, #603, #604, #608, #609,
#610, #615, #619, #620, #622, #626, #627.

## What you will notice

### The master and its workers
- **Messages wait in inboxes (#627, closes #572).** Each worker has an append-only inbox, and so does the
  master. `worker.mjs --wake` writes the go line, answer or follow-up there and wakes the worker with a nudge
  naming the message id; `--inbox <worker>` reads and marks; `--report` puts a worker's report in the master's
  inbox. The broker's watch names a worker whose session ended with unread messages, or that pushed a head with
  an open PR and sent no report for it. A socket message is now only a nudge, so a message is no longer lost when
  either session dies before reading it. `--end` keeps the inbox under `inbox/ended/`.
- **An approval the owner has not answered waits a day (#588, closes #571).** A worker's permission request
  unanswered at the 600 s hook limit stays queued as deferred; the owner's later press or yes still applies, and
  the worker's rerun of the same call passes once. The old carry of a yes to an expired re-ask is gone.
- **The merge push rides on the master's go (#588, closes #573).** `worker.mjs --go <worker> <reviewed head>`
  lets that worker's one `git push --force-with-lease` of its own branch, at the reviewed tree, through within
  the hour. Every other force push, main, tags and other workers' branches still ask.
- **Each worker starts with only the plugins its work needs (#620, closes #580).** A worker's own settings file
  turns off other roles' plugins and plugins nothing names; onscope's own, exa, the LSPs and plugins with a hook
  or an MCP server stay on. The start line names what was turned off; the owner's `settings.json` is unchanged.
- **A brief that holds a token is refused (#608, closes #602).** A start, adoption, `--rebrief` or `--rethread`
  reads each brief field against the credential shapes and refuses an emptied `GH_TOKEN=`, naming the field and
  never the value.
- **"Open the master" opens it in place (#595, closes #590 and #591).** In tmux and cmux the session restarts as
  the master in the same pane; in Terminal.app and iTerm the start line is typed into the same tab. A Claude Code
  desktop session in bypass mode can be the master. Elsewhere a new window opens, as before, and says why.
- **Only the master gets the master page (#622, closes #614).** A session that inherited the master's variables
  (a long-lived child of the master's Bash) loses them when the recorded master is another session and it runs
  outside the master folder; a background session always loses them.
- **The pane holds a burst of answers (#609, closes #596 and #597).** A worker's next wake waits (at most
  2 minutes) until the last woken answer is in its transcript, so a second answer no longer stops the session
  before the first landed.
- **A yes naming several ids approves each (#603, closes #601).** A prompt that names an id-shaped token other
  than the one approved refuses.
- **The Monitor watch hands over to `--watch --once` (#593, closes #584)** without pinging the owner again for
  requests already seen.
- **`cost.mjs` (#579)** prints the master's and workers' token use per session: input, cache writes and reads,
  output, the cache-hit rate and rewrites after a compaction.

### Guards
- **The secret scan catches more (#610, closes #606):** a token as a flag value (`--token <value>`,
  `--api-key "<value>"`), a token-shaped word in a `#` comment (not in files where `#` is no comment), and a
  literal joined after a `$`-led quoted piece. `--token-file`, `--password-stdin` and the like pass.
- **A quoted list of secret references passes (#604, closes #594 and #600)**, such as a Cloud Run `--set-secrets`
  list built in a variable; the bypass deny names the worker's thread and the exact question form.
- **Prose with `NAME=` before a plain word is no credential (#615, closes #607),** so a note saying "keeps
  GH_TOKEN= before a command" is no longer refused.
- **The egress scan names a file the same command writes as not scanned yet (#598, closes #592),** not as
  "not found"; its text is still scanned when it exists.
- **rm-trash (#589, closes #585, #586 and #587; #583, closes #520, #522, #523 and #525):** it counts only moves that really happened,
  and a failed move says so and exits non-zero; a glob over the top level of `/` or home is refused, not moved to
  the Trash; an rm of the root, a top-level folder or home goes to Claude Code's own dangerous-rm check as
  written (2.1.330 or later).

### Review, root cause and QA
- **A second reviewer on another model at depth 2 (#599, closes #577).** The master's depth 2 review also starts a
  review-lens agent on another model (`ONSCOPE_SECOND_REVIEWER`; unset: fable, `off`: none), given the first
  lens's inputs and never its findings. Depth 0 and 1 are unchanged.
- **Depth 1 and 2 fit native `/code-review` (#581, closes #524):** its Important, Pre-existing and Nit marks are
  read as hints; a Nit that breaks a CLAUDE.md rule is real.
- **Root cause names the end state for a flake with no shown cause (#578, closes #574):** fix a likely cause only
  with a probe that shows it; with none, quarantine or delete the test with a dated note and a card.
- **qa-web and qa-app share a navigation-only feature map (#582, closes #576):** `qa/feature-map.md`, checked by
  `qa.mjs map`; explorers read and update it, and a broken entry gets its own section in the PR comment.

### Tests
- **A `node --test` step cut before its summary is named (#619, closes #613),** and the isolation lines say when
  the run had already failed, so a push log no longer reads as a pass.

### New optional plugin: orca-bridge (#626, closes #616)
- Opens the onscope master in a tab of Orca's project for the master folder, in a shell without Orca's and
  cmux's hook variables, so a worker's request is decided only by the owner's press in onscope's pane. Opt in:
  install `orca-bridge@onscope`; its README covers what to switch off in Orca.

## After updating
1. Update the onscope marketplace, then the onscope plugin on each Mac, and qa-web and qa-app where installed.
2. Ask Claude to restart the master (or run `/reload-plugins`), so the hooks and the master rules are new.
3. Ask the master to rebrief running workers (`worker.mjs --rebrief all`): the brief now names the inbox and the
   deferred-approval flow.

## Release checks
- `npm test` (node and mod suites) on aca03b6, the release tree but for later edits to these notes and the
  golden results: 1696 node and 552 mod tests pass, 0 fail; the PR names the CI run on its head.
- Guard replay on main ae48cfb, since the secret scan, redact, egress scan, rm-trash and safety-confirm changed:
  41595 Bash commands from the last 7 days (18279 read-only), 182 blocked, "OK: no read-only command blocked",
  exit 0.
- Golden on main ae48cfb: 42 of 48 runs pass, US$13.57; against 0.4.11, D = -0.08, 95% CI [-0.208, 0.021], no
  evidence of a change. `golden-test-mirrors-bug` fell to 1 of 3; rerun, the 0.4.12 tree passed 3 of 3 and the
  v0.4.11 tree 1 of 3 (US$1.04), so that drop is noise (evals/RESULTS-golden-0.4.12.md).
