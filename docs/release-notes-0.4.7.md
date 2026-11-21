# onscope 0.4.7 release notes

**One live master on the name, approvals answered in the pane only, finished workers that end and free their disk,
and a machine that runs at most two heavy checks at once.** A new master ends the older ones still named
`onscope-master`, the pane's wakes no longer carry the master's environment into background sessions, and a worker's
`[อนุมัติ]` is answered by one press in the pane. `--end` removes a clean, merged worker worktree, and `--sweep`
clears the ones already there. `npm test` and the dev-* role checks queue for one of two machine-wide slots, and
`npm test` fails on a leftover process and stops its whole suite when stopped. rm-trash runs its rewritten `rm` in a worktree-isolated
session, lets prose that names `pwd` through, and counts more spellings of the working folder.

onscope's own behaviour changes in these places:
- the delete guard (`scripts/delete-match.mjs`: #474, #482, #487; `mods/lib/rm-vars.mjs`: #487);
- the master's start, restart, wake, worker command, worktrees, approvals and skill
  (`skills/master/scripts/master-start.mjs`, `skills/master/scripts/restart.mjs`, `scripts/lib/proc.mjs`,
  `scripts/lib/sessions.mjs`, `scripts/lib/master.mjs`, `scripts/peer-guard.mjs`: #464; `scripts/lib/wake.mjs`: #464,
  #471; `skills/master/scripts/worker.mjs`: #464, #471, #475, #485, #493; `skills/master/scripts/lib/worktrees.mjs`:
  #485; `skills/master/scripts/lib/approve.mjs`, `skills/master/scripts/lib/approvals.mjs`: #475;
  `skills/master/scripts/pane-watch.mjs`: #464; `skills/master/SKILL.md`: #462, #471, #475, #485, #494), the rules
  (`rules/master.md`: #471, #475), the worker brief (`skills/master/brief.md`: #494) and the formats doc
  (`docs/formats.md`: #464, #471, #475, #485, #494);
- the master pane (`mods/master-pane.tsx`: #464, #471, #475; `mods/lib/wake.ts`: #471);
- the map command and skill (`skills/map/scripts/map.mjs`, `skills/map/SKILL.md`: #484);
- the review skill and lens (`skills/review/SKILL.md`, `skills/review/references/`, `agents/review-lens.md`: #461);
- the heavy-check slots (`scripts/lib/heavy-slot.mjs`: #486), the budget check (`scripts/budget-check.mjs`: #470) and
  the test runner (`tests/lib/isolation.mjs`: #470, #486; `tests/lib/isolated.mjs`: #474, #486, #490;
  `tests/helpers.mjs`: #490);
- the role plugins dev-app, dev-backend, dev-web and dev-ops (`plugins/dev-{app,backend,web}/scripts/`: #483, #486;
  `plugins/dev-ops/scripts/`: #486; `plugins/dev-{backend,web}/skills/*/references/`: #463);
- golden-parse-header's graders (`evals/golden-parse-header/graders/samples-*.md`: #462).

The delete guard changed, so the guard replay below covers it. **The worker brief changed** (`skills/master/brief.md`,
#494), so running workers need `--rebrief`. No hook was added or removed. No qa-web spec or config version changed,
so no `init --refresh`.

Plugin versions: onscope 0.4.7, dev-app 0.1.1, dev-backend 0.1.3, dev-web 0.1.3, dev-ops 0.1.3. qa-web (0.4.2),
qa-backend (0.1.0), qa-app (0.1.0), po-pm (0.1.0) and ux-ui (0.1.0) keep their versions.

PRs in this release: #461, #462, #463, #464, #470, #471, #474, #475, #482, #483, #484, #485, #486, #487, #490, #493,
#494.

## What you will notice

### The master: one live master, a clean environment (#464, #471)
- **One live master keeps the name.** A starting master ends the older masters of the same onscope still named
  `onscope-master`: an idle one, or one waiting for the owner's input (not a permission prompt), at once (its
  conversation kept for `claude --resume`); a busy one, one on a permission prompt mid-turn, or one with no status,
  only once its turn ends, through a detached waiter that stops if the session is
  renamed, quits, its pid is given out again, or a newer master takes over (#464, closes #456).
- **pane-watch reads only its own master's stamps,** so a second live master's heartbeat no longer hides a lost
  pane (#464, closes #457).
- **A session file whose pid was given out again never reads as live,** in wake, restart, the start's name check and
  the worker lock, through one shared `sameStart` (#464).
- **The pane's `claude` calls run without the master's environment,** so a background session they start no longer
  carries `ONSCOPE_MASTER` and runs the pane poll; the poll runs only in the master's own folder, and a transcript is
  grepped again only when it changes (#471, closes #465).
- **Test fake masters no longer leak** past their tests (#464, closes #466).

### The master: approvals in the pane only (#475)
- **A worker's `[อนุมัติ]` question and its permission request are answered by one press in the pane.** The master
  says one line (`รอในแท็บ pane`) and does not ask again in chat (#475, closes #425).
- **`master-chat --approve` stays for a yes the owner types unasked** and for the master's own `--ask` questions. It
  reports "decided in the pane" when the pane already decided, and records the decision before the wake; a failed
  wake shows ส่งซ้ำ in the pane for an hour (#475).
- A harness task notification never counts as the owner's yes; twins keep their buttons until each is decided;
  `--pending` groups repeats (#475).

### The master: workers end and free their disk (#471, #485, #493)
- **A finished worker ends:** once its PR is merged and `--reported` has run, the master runs `--end` itself and
  checks that no process names the worktree (#471, closes #467).
- **`--end` removes a clean, merged worker worktree** (no uncommitted or untracked change, no git-ignored file that
  no install, build or main-clone copy gives back (a local `.env` keeps it), no worktree inside it, HEAD on a branch,
  and every path its commits touched equal in the default branch; a squash merge counts). Plain `git worktree remove`, never `--force`; the
  branch stays. `--keep-worktree` skips it (#485, closes #476).
- **`worker.mjs --sweep [--dry-run]`** removes the clean, merged, idle worktrees of the registered repos and names the
  rest with why. **`worker.mjs --deps`** clones the main clone's `node_modules` into a worktree by APFS
  copy-on-write when the lockfiles match (#485).
- **`--end` reports a `claude --bg` ended in the SIGKILL round,** instead of saying nothing stopped (#493, closes #478).

### Heavy checks: at most two at once (#486, #494)
- **`npm test` and the dev-* role checks wait for one of the machine's heavy-check slots** (default 2) and print a
  `heavy-check slots: …` line while they wait. A dead check's slot frees itself. `node scripts/lib/heavy-slot.mjs`
  shows the slots and `… limit <n>` sets the limit (0 turns the queue off) (#486, part of #481).
- **The worker brief, the master skill and `docs/formats.md`** say how to wait for a slot and that only the owner
  changes the limit, through the master (#494, closes #481).

### rm-trash (#474, #482, #487)
- **A rewritten `rm` runs in a worktree-isolated session.** Claude Code's worktree guard refused every rm-trash
  rewrite there (a function, a `{ }` group or the letters of `git` in it); the rewrite now avoids all three, with
  every check kept in its order (#487, closes #477). A temp `rm -rf "$rc"` after `rc=$(mktemp -d)` now deletes, where
  it deleted nothing before (#487).
- **Prose that names `pwd -delete` passes** in a quoted long-option value or a quoted here-document fed to `cat` or
  `tee`; `$(pwd)`, `Dir.pwd` and code options still deny (#474, closes #469).
- **More spellings of the working folder and of a delete count** under the tripwire: ruby `getwd`, perl Cwd's `cwd`
  and its kin, `"."` made absolute, `PWD`/`OLDPWD` read from the environment, and FileUtils' bare deletes
  (`remove_dir`, `rm_f`, …) (#482, closes #473).

### Tests and budgets (#470, #474, #490)
- **`npm test` fails on a leftover process,** naming each by pid and command line; a process list that cannot be read
  fails the run too (#470, closes #468).
- **`budget-check.mjs --cpu`** measures the idle CPU of a background session with and without the master pane (row
  C1, warn only, 3% of one core) (#470).
- **Stopping `npm test` stops the whole suite** and still runs its leftover check (#474, closes #472).
- **A failed temp folder removal no longer skips a test's later cleanup,** and a stuck run stops after a limit
  (#490, closes #488).

### Role plugins: dev-app 0.1.1, dev-backend 0.1.3, dev-web 0.1.3, dev-ops 0.1.3 (#463, #483, #486)
- **A check step that timed out is failed, never passed,** in dev-app, dev-backend and dev-web, even when the runner
  exits 0 on SIGTERM (#483, closes #479).
- **Each role check takes a heavy-check slot** before its steps run (`dev-ops check` only with `--trusted`) (#486).
- **The dev-backend and dev-web guidance** (their `references/stacks.md`, followed when the role writes code) now
  says an auth refusal logs a reason code, never the token, and a server route never swallows a failed backend call
  and gives a pending page an end state (#463, closes #458, #459).

### Map, review and docs (#461, #462, #484)
- **`map.mjs park --domain <d>` writes that domain's `parked.md`,** in a repo or a worktree too (#484, closes #480).
- **The review skill self-tuned from 67 reviews:** answer and approval relay code goes to depth 2, one new guard
  input class, and a clause per missed pattern in the lens (#461).
- **The master skill names `--open --tmux`,** and a cutover report lists each server-side secret and the probe that
  exercised it (#462, closes #460). golden-parse-header holds each `samples/` file to the fixture's text (#462).

## Why
- **Two masters, a lagging machine:** two live masters shared the name (#456, #457), and every background session ran
  the master pane's poll because a wake carried the master's environment (#465); test fake masters leaked (#466).
- **Approvals:** the owner was asked the same approval in the pane and the chat, and the answers could cross (#425).
- **Disk and load:** finished worker worktrees piled up (#476), heavy suites ran side by side (#481), and a hung or
  stopped test run left processes behind (#468, #472, #488).
- **The guards:** rm-trash's rewrites were refused in every worktree session (#477), a map note naming `pwd` was
  refused (#469), and some spellings of the working folder were missed (#473).
- **Role checks:** a timed-out step was reported passed (#479).

## After updating
1. Update the onscope marketplace, then the onscope plugin on each Mac; update dev-app, dev-backend, dev-web and
   dev-ops where installed. The other role plugins have no update.
2. Run `/reload-plugins` or restart open sessions, so the delete guard uses the new rewrite.
3. In the master, run `worker.mjs --rebrief` for each running worker: the brief changed (#494).
4. Restart the master once, so the pane's wakes run without the master's environment (#471), and run
   `worker.mjs --sweep --dry-run`, then `--sweep`, to clear worktrees left from before #485.
5. No `qa.mjs init --refresh` is needed: no qa-web spec or config version changed.

## Release checks
- `npm test` (node and mod suites) on b94e3a5: 1446 node and 519 mod tests pass, 0 fail; CI `test` passed on
  b94e3a5 (run 44937481375).
- Guard replay, because the delete guard changed: run on a git archive of 154c0c7 over 34000 Bash commands from
  the last 7 days (15537 read-only): "OK: no read-only command blocked", exit 0.
- Golden `--runs 3`: 44/48, US$15.48, no evidence of change against the 0.4.6 cycle's base
  (`evals/RESULTS-golden-0.4.7.md`).
