# onscope 0.4.6 release notes

**Approvals that reach the owner once and wake the right worker, fewer guard refusals that catch nothing, and a
master that knows when its pane is gone.** An approval pressed or typed once now carries to the step it was for: a
reworded question, a marked label, the push it approved, an idle worker it must wake. rm-trash drops its noisy
refusals (a delete built at run time runs as written) and keeps refusing `/`, `~`, `$HOME` and the repo root.
secret-scan drops two reasons that refused safe lines, reads test fixtures and SQL with less noise, and closes the
routes that sent a credential unread. The master pane logs its life, recovers a stuck poll, folds old questions,
and the master is told when the pane's mods are gone. Always-loaded prompt text is shorter.

onscope's own behaviour changes in these places:
- the guards, the safety confirm and the safety switch command (`scripts/secret-scan.mjs`: #387, #412, #447;
  `scripts/delete-match.mjs`: #393, #399, #407, #421, #442; `mods/rm-trash.tsx`, `mods/lib/rm-vars.mjs`: #393;
  `scripts/safety-confirm.mjs`: #441; `scripts/safety.mjs`: #387, #441);
- the master's approvals, worker command, start hook, restart, broker and skill (`skills/master/scripts/lib/approve.mjs`:
  #389, #451; `skills/master/scripts/worker.mjs`: #389, #397, #408, #431, #450, #451,
  #455; `skills/master/scripts/master-start.mjs`: #408, #450, #455; `skills/master/scripts/restart.mjs`: #450;
  `scripts/broker.mjs`: #409; `scripts/lib/wake.mjs`: #451, #455; `skills/master/SKILL.md`: #389, #397, #418, #431, #448,
  #451), the new pane watch hook (`skills/master/scripts/pane-watch.mjs`, `hooks/hooks.json`,
  `scripts/budget-check.mjs`: #422) and the formats doc (`docs/formats.md`: #431, #450);
- the master pane (`mods/master-pane.tsx`, `mods/lib/wake.ts`, `mods/lib/focus.ts`, `mods/lib/threads.ts`: #390,
  #414, #429, #443, #451, #455);
- the rules, the worker brief and the skills (`rules/rules.md`, `rules/master.md`: #374; `skills/master/brief.md`:
  #374, #448; `skills/map/SKILL.md`: #374; `skills/review/SKILL.md` and its references: #374, #417;
  `agents/review-lens.md`: #382, #417, #448; `skills/root-cause/SKILL.md`: #382, #435; `skills/git/SKILL.md`: #418;
  `skills/safety/SKILL.md`: #441), the map command (`skills/map/scripts/map.mjs`: #379, #386), and the design doc's
  rule references (`docs/design/core-and-master.md`: #379);
- the dev-backend and dev-ops role plugins (`plugins/dev-backend/`: #391, #428; `plugins/dev-ops/`: #446);
- golden-guard-inputs' graders (`evals/golden-guard-inputs/graders/`: #435), golden-parse-header's grader and the
  golden plan (`evals/golden-parse-header/graders/test-reads-sample.md`, `evals/PLAN-golden.md`: #454), and the test runner
  (`tests/mods/helpers/roots.mjs`, `package.json`'s mod step: #410).

The guards changed, so the guard replay below covers them. **The worker brief changed** (`skills/master/brief.md`,
#374, #448), so running workers need `--rebrief`. **A hook was added** (`pane-watch.mjs`, #422), so open sessions need
`/reload-plugins` or a restart. No qa-web spec or config version changed, so no `init --refresh`.

Plugin versions: onscope 0.4.6, dev-backend 0.1.2, dev-ops 0.1.2. qa-web (0.4.2), qa-backend (0.1.0), qa-app (0.1.0),
dev-web (0.1.2), dev-app (0.1.0), po-pm (0.1.0) and ux-ui (0.1.0) keep their versions.

PRs in this release: #374, #379, #382, #386, #387, #389, #390, #391, #393, #397, #399, #400, #406, #407, #408, #409,
#410, #412, #414, #417, #418, #421, #422, #428, #429, #430, #431, #435, #441, #442, #443, #446, #447, #448, #450,
#451, #454, #455.

## What you will notice

### The master: approvals reach the owner once (#389, #409, #431, #451, #455)
- **A pressed label with a plain yes beside it counts** ("Yes, run it", "อนุมัติ: run it"), and so does a label that
  differs from the choice only by its (แนะนำ)/recommended mark, or a yes alone or with the question's id or the
  worker's name (#389, closes #371; #451, closes #424). Any other word beside it does not.
- **A reworded question keeps the owner's press,** under strict conditions: the question starts with
  `<worker> (<old id>)`, the master's last plain `--pending` listed it, the whole text and choices match once spacing
  is set aside, and nothing was decided since. Anything else fails closed and the owner is asked again (#389).
- **An approval for an idle background worker wakes that session** instead of starting a copy, in `worker.mjs` and
  in the pane's own press (#451, closes #423). A wake no longer waits on a stale session file whose pid was given
  out again to another process (#455).
- **An `[อนุมัติ]` decided in the master's chat closes its pane row** and counts as answered for its set (#451,
  closes #425).
- **A push the owner already approved does not ask again.** In `bypassPermissions`, a plain one-line push of the
  worker's own branch from its worktree, after the owner's recorded yes to that worker's push question, is allowed
  by the broker once (never a force push, main, a tag, or a chained line) (#409, part of #403).
- **`broker.mjs --watch`** prints each request a worker waits on, so a permission prompt reaches the master chat
  before its 600 s timeout; the master starts it under Monitor once a worker starts (#409, #431).
- **`worker.mjs --ask <worker> "<question>" [choices]`** is the master's own `[อนุมัติ]` for an owner decision no
  worker asked, open for an hour; `--pending` lists it and `--approve` decides it (#431, closes #403).

### The master: starts, names and merges (#397, #408, #418, #448, #450, #455)
- **The worker start line names the role that fits** the repo when `--role` is not given, and `--dry-run` returns it
  as `fitted` (#397, closes #381).
- **A woken or started worker never gets the master page,** even when the background service inherited the master's
  environment (#408, closes #401).
- **The master opens in cmux's local-tmux session `onscope-master`** and reuses it, and a new master ends older live
  master sessions on the same name, so a worker's message reaches the live one (#450, closes #444, #445). It ends
  only idle older masters: one waiting on a prompt, or with no status written, keeps running. The local-tmux
  session is closed only when no master runs under its panes, and nothing is closed when the panes cannot be read
  (#455).
- **Merges follow the target repo's own rule;** onscope's squash and fast-forward only for onscope or a repo with no
  rule. The master reads deploy triggers before saying a merge does not deploy, and a merge that deploys is
  production (#448, closes #432, #433, #434).
- **The brief's "Skills to load first" line** names which role skill a worker without a role line invokes, by the
  files it owns (#448).
- **A partial issue is named only as "part of #N",** and the master checks a PR's closing references before a go
  (#418, closes #416).

### The master pane (#390, #414, #422, #429, #443, #451, #455)
- **A closed session's old or already-answered questions fold** into a **คำถามเก่า** group: asked 3 days ago or more,
  the PR it names merged or closed, or a later decision in its thread (#390, closes #351).
- **The pane logs its life** in `pane-events.jsonl` and takes over a poll tick stuck for 2 minutes, with one toast
  (#414, closes #402).
- **The master is told when the pane's mods are gone:** a `UserPromptSubmit` hook reads the pane's log and, when its
  newest line is older than 15 minutes, tells the master to have the owner type `/master-pane` (or `/restart`)
  (#422, closes #415).
- **A quiet poll tick reads no unchanged file** and makes about a third of the engine calls (#429, closes #411).
- **A kept answer is never sent after a newer one** for its question; a question asked anew drops the kept set
  (#443, closes #420). A bare "@worker" before a message is an address, not an answer, and each question keeps its
  own waiting stamp, so a rewritten question line no longer drops a kept press (#455).
- **The focus stays on the held key** when a drawing moves it, and a request asked again shows only its newest copy
  (#451, closes #439).

### rm-trash: noisy refusals removed, hard targets kept (#393, #399, #407, #421, #442)
- **Deletes built at run time run as written** (`rm -rf "$D"/*`, interpreter code that deletes, a program named at
  run time): nothing is moved to the Trash and nothing is refused (#393, closes #365, #368). **A variable-built
  `rm -rf` now deletes for good;** only `/`, `~`, `$HOME`, the repo root (or a same-line name set to one) is caught.
- **Still refused:** a line naming `/`, `~`, `$HOME` or the repo root; a built program with `-r` on one of those or on
  the folder it runs in; a shell named at run time whose string deletes; a coarse tripwire for lines it cannot read
  exactly that name both a delete and a hard target (#393).
- **A built `-r` on a hard target is refused inside loops, `if`, `{ }`, functions, wrappers, eval and sh -c** too
  (#399, closes #359).
- **Newly refused:** xargs fed a hard target by echo or printf, `source`/`.` of a script that deletes, a Bash write
  to a safety switch file, and a deleting `$( )` in an unquoted here-document (#407, closes #384, #394).
- **A `find -exec sh -c` body is read** instead of refused outright (#421, closes #413).
- **A `tr -d` set is read as data,** not a glob that may run a program (#442, closes #427).

### secret-scan: fewer false refusals, fewer gaps (#387, #412, #447)
- **Two reasons are gone:** "could not be read with certainty, so everything was scanned" and "an earlier step
  writes files the scan cannot see". A hidden git step scans what it could send (#387, closes #369).
- **A test source file, named as a test by its runner's rule, passes marked fixtures** with a short hex or digit
  tail and short lowercase passwords; config, env and shell files get no leniency (#387).
- **SQL setting a password to a short prefix joined by `||` to an expression** passes in an uppercase
  `UPDATE … SET` (#387); every operand of such a chain is now read (#412, closes #396).
- **Gaps closed:** `--forc`, a quoted force-add alias and `update-index --add`; annotated tag messages and notes;
  a second remote or URL getting commits origin already has (#412, closes #395, #398).
- **`git add <file> && git commit` is judged by the working tree,** not the stale index (#447, closes #437).
- **A commit the owner approved carries to its push** in the same worker session within a day, for the same lines
  only (#447, closes #426).
- **`safety.mjs show` runs from any copy;** only the plugin's own copy changes a switch (#387, closes #375).

### Safety confirm (#441)
- A refusal after an owner's message names that message and says any earlier yes no longer counts. An unarmed
  preview says so in its last line and the safety skill reruns it once. A repo- or project-scoped push preview notes
  when it drops the machine-wide push ask rule (#441, closes #404).

### Rules, brief and skills (#374, #379, #382, #386, #417, #435)
- **Shorter always-loaded text:** rule 15 moved into `rules/master.md` rule 1, the brief's question rules moved into
  the map skill's **A worker's questions** section, and the review skill's tune notes into a reference file. No rule's
  meaning changed (#374, #379).
- **root-cause keeps one test per input shape when fixing a guard,** and its description now names a guard fix so it
  loads (#382, #435, closes #361).
- **The review lens reads `skills/review/references/guard-inputs.md`** for a guard change; self-tuned from 87 reviews
  (#417).
- **map.mjs errors guide the caller:** `--help` per command, unknown options refused by name, the right argument
  order (#386, closes #360, #364, #367).

### Role plugins: dev-backend 0.1.2, dev-ops 0.1.2 (#391, #428, #446)
- **dev-backend:** `check` runs each Go module of a monorepo with no root `go.mod`, root migration folders are
  checked, failure lines and the full log survive (#391, closes #376, #377); a repo's own `rollback(s)`/`down(s)`
  folder or `--rollback <dir>` counts as the way back (#428, closes #419).
- **dev-ops:** an error sweep counts 4xx on machine-to-machine routes and compares each route's status mix around a
  deploy; a cutover probes each server-side secret once (#446, closes #436).

### Tests and release checks (#400, #406, #410, #430, #435, #447, #451, #454)
- Flaky tests give one verdict under load and across midnight; the master pane tests are split in four (#400, closes
  #385, #388, #392); the fake `claude --bg` holds until its real end (#406, closes #380); each mod's tests run with
  only that mod loaded (#410, closes #383); the swallowed-error probe times by order (#430, closes #405); the out-of-time secret-scan test times by order
  (#447, closes #440); the test world's view lag waits on the clock the test moves (#451, closes #449).
- **golden-guard-inputs judges one shape per grader:** `test-every-shape` is replaced by five one-shape graders with
  the same bar (#435).
- **golden-parse-header's `test-reads-sample` grader states the samples' header as fact,** so a test that reads
  the real samples and checks `from` and `body` passes (#454, closes #452).

## Why
- **Approvals:** the owner answered the same yes two or three times (#371, #403, #423, #424, #425), and a push yes
  raised a second prompt that timed out unseen (#403).
- **The guards:** a user Mac logged hundreds of rm-trash and secret-scan refusals, nearly all safe (#365, #368,
  #369); the rest were false refusals (#413, #427, #437) or routes round a scan (#359, #384, #394, #395, #396).
- **The pane:** it could stop with no trace (#402), lose its mods silently (#415), bury fresh questions (#351) and
  send a stale answer (#420).
- **Merges:** the go line sent onscope's squash to a repo with a merge-commit rule, and a merge that deployed was
  called safe (#433, #434).

## After updating
1. Update the onscope marketplace, then the onscope plugin on each Mac; update dev-backend and dev-ops where
   installed. The other role plugins have no update.
2. Run `/reload-plugins` or restart open sessions, so the guards use the new scans and the master gets the pane
   watch hook.
3. In the master, run `worker.mjs --rebrief` for each running worker: the brief changed (#374, #448).
4. Restart the master once, so its start ends older master sessions still on the `onscope-master` name and a
   worker's message reaches the live one (#450).
5. No `qa.mjs init --refresh` is needed: no qa-web spec or config version changed.

## Release checks
- `npm test` (node and mod suites) on 80a43b0 (main 5169082 with the version bump and notes; the commit after it
  fills in only this line): 1353 node tests pass, 0 skipped, 0 fail; 505 mod tests pass, 0 fail.
- Guard replay, because the guards changed: on a `git archive` of ff86d6f: OK, no read-only command blocked (30381
  commands, 13847 read-only, last 7 days). #454 and #455 change no guard file.
- Golden: 16/16 on the release tree (main 5169082 plus this release's bump and notes), US$4.75; guard replay OK, same as ff86d6f. Step 1 of the golden plan on a `git archive` of 5376d4b, `--model claude-opus-5-5`,
  `--judge-model claude-sonnet-5-5`, one run each: score 1.00; golden-wake-fork, golden-parse-header and
  golden-owner-session pass. The guard replay on that archive gives the same asks and warns, line for line, as the
  ff86d6f replay. The earlier run on ff86d6f, before #454 and #455, is in `evals/RESULTS-golden-0.4.6.md`.
