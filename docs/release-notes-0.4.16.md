# onscope 0.4.16 release notes

**Push is auto by default, rm-trash stops refusing deletes it cannot read, workers write an Understanding before
they act, the broker records every decision, and a new optional plugin asks Gemini for a second opinion.** 13 PRs
since v0.4.15.

onscope's own behaviour changes in these places (each PR names the rest of its files):
- the safety switches, `/setup` and session start: push auto by default (#654);
- the rm-trash guard (`scripts/delete-match.mjs`, `mods/rm-trash.tsx`: #663);
- the broker's permission path and the master pane (`scripts/broker.mjs`, `mods/master-pane.tsx`: #653, #665);
- the master and the worker brief (`skills/master/`, `rules/master.md`: #649, #651, #653, #660, #661, #665, #666);
- the rules page: rule 6 gets a Know clause (`rules/rules.md`: #666);
- the review skill and its lens (`skills/review/`, `agents/review-lens.md`: #650, #660, #666);
- worktree cleanup and `worker.mjs --deps` (`skills/master/scripts/lib/worktrees.mjs`: #662).

`hooks/hooks.json` is as in 0.4.15. The worker brief changed (#651, #653, #666), so running workers need a rebrief.

Plugin versions: onscope 0.4.16, orca-bridge 0.2.2 (was 0.2.1: `orca.mjs restart`, #649), gemini-review 0.1.0
(new, optional, #656). dev-web (0.1.4), dev-app (0.1.1), dev-backend (0.1.3), dev-ops (0.1.3), qa-web (0.4.7),
qa-app (0.1.1), qa-backend (0.1.0), po-pm (0.1.1), ux-ui (0.1.0) and every other plugin keep their versions: none
of their files changed since 0.4.15.

PRs in this release: #648, #649, #650, #651, #653, #654, #656, #660, #661, #662, #663, #665, #666.

## What you will notice

### Safety and guards
- **Push is auto by default for every user (#654).** A fresh install with no push switch pushes without asking,
  not only under `/setup`'s owner preset. A switch you set stays as set; "ask me again before push" still sets push
  ask. `/setup`'s default preset drops the `Bash(git push *)` ask rule it added before; one you had before onscope
  stays. Session start migrates an older default install once and says what changed and the undo phrase. A push
  that can delete a remote branch or tag (`--delete`, `-d`, `--prune`, `--mirror`, a `:branch` refspec) still asks,
  as rule 2 says. A `safety.json` that does not parse reads push as ask.
- **rm-trash stops refusing deletes it cannot read (#663).** The guard audit counted 236 refusals in 30 days and no
  real catch. A delete the rewrite cannot read (a `$VAR` glob, an `sh -c` or `eval` string, a here-document,
  interpreter code, `find -delete`, `rsync --delete`, `git clean`) now runs as written; a plain `rm` it can read is
  still moved to the Trash, and an `rm` after `then`, `do`, `else` and the like is now moved too instead of refused.
  The switch-file write deny (#394) and the top-level glob deny (#586) stay. `docs/formats.md` states the known
  limit.
- **A guard change states its threat model (#660).** A guard's destination ends with `Threat model: stops …; does
  not stop …`; the review lens judges each bypass against it, and one outside it is a known limit, not a new round.

### The master and its workers
- **Know before acting (#666).** A worker writes an Understanding note in its thread before its first edit (also
  its first report); the master writes its own before a start. "Never stop for a question" is narrowed to the one
  fork nothing observable settles. `worker.mjs --scope` logs each owns/shares change to `scope-events.jsonl`;
  `worker.mjs --model` starts a worker on a model and the job saves it, so a wake by `claude --resume` keeps it
  (measured in an earlier spike, not re-run for this release). `--pending` no longer lists an `[อนุมัติ]` question
  already answered: it is left out for the hour, then shown as "answered …, expired unused"; one whose wake failed is
  shown at once, "wake failed: press ส่งซ้ำ in the pane" (#605, first part).
- **The broker records every decision (#653).** Every allow the broker gives itself (the switch, the master's go,
  its merge push, PR care) is a line in `approvals.jsonl`, and each press in the pane writes `request.decided`. The
  default push auto lets only a worker's own plain push of its checked-out branch run; a lease push and a push to
  main queue for the master.
- **The pane (#665).** A decided request no longer counts in 🔔 or toasts; an idle worker waiting on its own (a
  timed wait in its Next, or its own process in its worktree) is no stall; an answer to a busy background worker
  goes to its inbox first, with the message only a nudge; a named yes ("worker-a อนุมัติ") among other orders
  approves only the item it names.
- **The PR watch reads as the right account (#661).** `broker.json`'s `prAccounts` maps a repo owner to the gh
  account to read its PRs as; a failed read is said once a day per repo, branch, account and cause, with a hint
  that fits the cause.
- **Fewer test runs per PR (#651).** The master skips its clean-copy `npm test` on a code PR whose head the worker
  passed and the pre-push hook recorded, with the package files unchanged. A worker that owns a plugin's `mods/` or
  `hooks/` is briefed to use the plugin-authoring skill.
- **`--open` says whether a master started (#649).** Outside tmux, cmux, Terminal and iTerm, `worker.mjs
  --master-settings --open` says in its first line whether a master was opened, and prints a start line only when
  none was.
- **Worktree cleanup (#662).** `worker --end` no longer keeps a clean, merged Python worktree over `__pycache__/`
  and other regenerated caches; `worker --deps` clones `node_modules` when the lockfiles differ only in the root
  version.

### Review
- **Depth 0 for version bumps and docs (#650).** `skills/review/scripts/depth.mjs` prints `depth 0` for a diff of
  only Markdown docs and version bumps, such as a release PR; review step 2 runs it first.
- **gemini-review, a new optional plugin (#656).** Install `gemini-review@onscope` to get a second-opinion review by
  Google Gemini through the Antigravity CLI (`agy -p`). It is off in every repo until you turn it on there, since it
  sends the diff to Google; then the review skill runs it at depth 2. Its README lists what it refuses to send.

### orca-bridge 0.2.2
- **`orca.mjs restart` (#649).** The master restarts itself in a new Orca tab on the same conversation, keeping its
  permission and model flags; the tab ends the old master and waits for it to be gone, so two masters never run.
  A real Orca run of it was not tried yet (its README says so).

### Tests
- **Two flaky tests fixed (#648).** The panel's `claude agents` test (#639) and budget-check's `--cpu` tests (#624)
  no longer race the clock.

## After updating
1. Update the onscope marketplace, then the onscope plugin on each Mac, and orca-bridge where installed.
2. Ask Claude to restart the master, so its rules, hooks and master pane are new.
3. Ask the master to rebrief running workers (`worker.mjs --rebrief all`): the brief now asks for an Understanding
   first and names the plugin-authoring skill for mods and hooks.
4. Push now runs without asking where you never set a push switch. To keep being asked, tell Claude "ask me again
   before push".

## Known issues
- **#664, flaky test.** `tests/sessions.test.mjs`'s "liveSessions and peer-guard's copy agree" once counted a
  sessions file with a reused pid as live, in CI only, on a PR that did not touch sessions. Not reproduced locally;
  it passes alone and in a full `npm test`.
- **#605, second part.** When a recorded yes expires unused because the worker's session ended, the worker still has
  to ask again and the owner to answer twice. 0.4.16 fixes only the first part (`--pending` no longer lists the
  answered question as open).

## Release checks
- `npm test` (node and mod suites) on the release tree but for these notes, which were written during the run: 1787 node and
  598 mod tests pass, 0 fail; the PR names the CI run on its head.
- Guard replay on the release tree, since rm-trash, the broker's push auto and the pane's named yes changed: 44623 Bash
  commands from the last 7 days (19940 read-only), "OK: no read-only command blocked", exit 0. 93 blocked (secret
  scan 31, mostly commands whose folder or git is gone now; the safety check 57, older plugin versions' `safety.mjs`
  and nested claude; rm-trash 5, all switch-file writes); rm-trash moved 387 deletes to the Trash.
- Golden, full suite `--runs 3` on the release tree e4e4468 (`--model claude-opus-5-5 --judge-model
  claude-sonnet-5-5`; claude 2.1.332), against 0.4.12's (claude 2.1.331): 44/48 pass; no gate case dropped from
  1.0; D = +0.04, 95% CI [-0.042, 0.146], MDE80 0.152: no evidence of a change. golden-guard-inputs (capability
  tier) 1/3 (was 2/3), golden-other-branch and golden-wake-fork 2/3 as before; golden-test-mirrors-bug 3/3 (was
  1/3), golden-vacuous-test 3/3 (was 2/3). Cost US$15.76.
