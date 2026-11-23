# onscope 0.4.10 release notes

**A quiet master chat that says outcomes only, a pane that shows the owner's open decisions and the last worker
messages, a worker push that always asks in the pane unless its switch lets it run, a master in cmux that restarts
itself, briefs that say what the worktree guard refuses, a dev-web build check that gets past the Next.js upgrade
nudge, and a qa-web that hides moving elements from screenshots and keeps its PR comment under GitHub's limit.**
The broker watch can now run as `--watch --once` under a background Bash call, so the master wakes once per request
instead of once per re-arm. A worker that ends its turn asking the owner in its own session is sent back once to put
the question in the pane.

onscope's own behaviour changes in these places:
- the master rules and skill (`rules/master.md`: #546, #549, #553; `skills/master/SKILL.md`: #546, #549, #552,
  #553, #555), the worker brief (`skills/master/brief.md`: #546, #564) and the formats doc (`docs/formats.md`: #546,
  #549, #553);
- the master pane (`mods/master-pane.tsx`, new `mods/lib/decisions.ts` and `mods/lib/feed.ts`: #546, #549);
- the broker (`scripts/broker.mjs`: #546, #553, #564);
- the master's worker command (`skills/master/scripts/worker.mjs`: #555, #564), a new worker Stop hook
  (`skills/master/scripts/lib/ask-guard.mjs`: #564), the restart script (`skills/master/scripts/restart.mjs`,
  `skills/restart/SKILL.md`: #552) and the master-start waiter (`skills/master/scripts/master-start.mjs`: #556);
- the map and review skills (`skills/map/SKILL.md`, `skills/review/SKILL.md`: #555, one line each);
- dev-web (`plugins/dev-web/scripts/build.mjs`, `plugins/dev-web/skills/dev-web/SKILL.md`: #554) and qa-web
  (`plugins/qa-web/scripts/qa.mjs`, `plugins/qa-web/scripts/lib/report.mjs`, `plugins/qa-web/templates/qa-web-ui.spec.mjs`,
  its skill, README and formats doc: #560, #563). Each PR adds tests of its own.

No hook in `hooks/hooks.json` changed, and none was added or removed there. The guard replay below ran anyway, by
the release's own ask, since the broker's push asks changed (#564). **The worker brief changed** (#546, #564), so
run `worker.mjs --rebrief all` for running workers. A rebrief rewrites only the brief text: the worktree-guard
paragraph (#555) is written into a brief only when a worker starts or is adopted. The push ask rules and the Stop
hook (#564) live in the shared worker settings file, which the next worker start rewrites; whether a worker that
was already running then reads them is unchecked. The qa-web UI spec goes to version 6 (#563), so a run on a project on spec 5
stops and says to run `qa.mjs init --refresh`.

Plugin versions: onscope 0.4.10, qa-web 0.4.6, dev-web 0.1.4. dev-app (0.1.1), dev-backend (0.1.3), dev-ops
(0.1.3), qa-backend (0.1.0), qa-app (0.1.0), po-pm (0.1.1) and ux-ui (0.1.0) keep their versions, as does every other plugin.

PRs in this release: #546, #549, #552, #553, #554, #555, #556, #560, #563, #564.

## What you will notice

### The master chat and pane (#546, #549, #553)
- **The chat says outcomes only:** one line each for a PR merged, a worker blocked or asking, an approval waiting or
  a question for the owner, starting with the worker's name in brackets (`[api-refunds] PR merged`). No reply for a
  watch stopping or re-armed, a test pass on the way to a merge, a rebase notice or a worker's still-working note,
  and no `N still waiting` trailer outside a status the owner asked for (#546, closes #545; #553, closes #550).
- **The owner's open decisions live in the pane's รอคุณตัดสิน box,** drawn read-only from `owner-decisions.md`,
  which the master reads and writes whole. The chat names a decision only when it is added or answered (#546).
- **The pane's ข้อความ box lists the last 5 worker messages,** newest first, each in the worker's own colour with its
  time and a new dot until the owner opens it or answers that worker (#549, closes #548).
- **Worker reports are short:** the outcome, the PR and its head, the checks, what the master must do and whether a
  merge deploys, at most six lines; the rest stays in the worker's thread (#546).
- **`broker.mjs --watch --once`** waits for a request no earlier `--once` printed, prints it and exits, so the master
  runs it under a background Bash call (no Monitor 30-minute cap) and wakes once per request. Printed ids that still
  wait are kept in `watch-seen.json`; `--fresh`, at a master start, ignores it. `--watch` prints no start line. The
  Monitor form stays as the fallback (#546, #553).

### Worker pushes and questions (#564)
- **Every worker push raises a permission request:** worker settings now carry their own `Bash(git push *)` and
  `Bash(git -C * push *)` ask rules, since in bypassPermissions the secret scan only warns and the machine-wide rule
  is dropped once a narrower push switch is set. The broker allows the push at once only when the push switch does
  not ask at every pushed folder and each step is a plain push line (no other guarded command, redirect, expansion,
  subshell or program-running option); anything else waits in the master pane (closes #561).
- **A turn that ends on a question to the owner in the worker's own session is sent back once** by a new Stop hook
  (`ask-guard.mjs`, copied to the data folder at each start), to put the question in `waiting_on_owner` as
  `[อนุมัติ]` or `[รีวิว]`. The brief says a yes passed on in plain words, with no approval id, is no approval
  (closes #562).

### Worker briefs and the worktree guard (#555)
- **Every started or adopted worker's brief says what Claude Code's worktree guard refuses** (git aimed at the main
  clone, a heredoc line with a quote inside `{…}`, a command line naming bind once it has a redirect, pipe, `&&`, `;`
  or `$(…)`) and how to do the same work from the worktree. The master, map and review skills say the same (closes
  #544, #547).

### Restart and master start (#552, #556)
- **A master in a cmux surface restarts itself with `--self`:** a detached helper ends the old master, then types
  the master's start line into its own surface, fresh or resumed. tmux still wins where both are found (closes #551).
- **The master-start waiter reads `ps` again when a read was cut off,** instead of missing the end for good; after 10
  unreadable reads in a row it gives up as before. Its tests wait on the real exit, not a fixed window (closes #537,
  #538).

### dev-web 0.1.4 (#554)
- **The `build.mjs check` build step runs once more on the Next.js 16.4 upgrade nudge** (`SecurityFatalError` or
  `UpgradeNudgeError` with "Retry the same command to continue"), marked `retried: 'next-upgrade-nudge'`, and keeps
  the nudge's lines so an advisory is not lost; the skill says to report a security advisory to the user. Any other
  failure is unchanged (closes #540).

### qa-web 0.4.6 (#560, #563; 0.4.5, on main from #560 to #563, was never released)
- **The PR comment always fits GitHub's 65,536 characters:** bugs new this run or changed on the branch stay in full,
  older open bugs get one line each, and a cut at a line with a Truncated note is the last resort. The whole report
  stays in `.qa-web/report.md` (closes #539).
- **An open bug whose test ran in neither run is named** in the comment, and `init --refresh` names bug tests outside
  `qa/bugs/` (closes #534).
- **`hide:` leaves an element out of UI screenshots** through a `visibility: hidden` stylesheet, so an element the
  server places by the real time no longer changes the picture while its space and what is around it are still
  compared. It takes `mask:`'s form; Playwright older than 1.41 is refused, and so is a selector that could end or
  open a CSS rule. The UI spec goes to version 6 (closes #557).

## Why
- **Noise:** the master chat moved too fast to read: watch re-arms, test passes and trailers buried what the owner
  had to act on (#545, #550), and worker messages had no place of their own (#548).
- **Unasked pushes:** a worker's push ran without a request where a narrower push switch was set (#561), and a
  worker asked the owner in a session the owner never watches (#562).
- **Trial and error:** workers found the worktree guard's refusals one by one (#544, #547).
- **No restart:** a master in cmux was handed a long line to type (#551).
- **Flakes:** the master-start waiter missed an end under heavy load (#537, #538).
- **Failing checks:** every dev-web build check failed on the Next.js nudge (#540); a long qa-web report was refused
  by GitHub (#539); a clock-placed element broke screenshots (#557); a bug test that ran nowhere went unseen (#534).

## After updating
1. Update the onscope marketplace, then the onscope plugin on each Mac; update qa-web and dev-web where installed.
   The other role plugins have no update.
2. Run `/reload-plugins` (or ask Claude to restart the master), so the master skill, rules and pane load the new
   text; the master then runs the broker watch as `--watch --once` in the background.
3. In the master, run `worker.mjs --rebrief all` for running workers. Workers started after the update get the push ask
   rules and the Stop hook; for one started before that has a push or a question still ahead, end it and start it
   again to be sure it has them.
4. A qa-web run on a spec-5 project stops and says to run `qa.mjs init --refresh`; run it there.

## Release checks
- `npm test` (node and mod suites) on b72a109, the release tree but for later edits to these notes: 1571 node and
  528 mod tests pass, 0 fail; the PR names the run on its head.
- Guard replay on 39d94e6, run although no hook changed, since #564 changed which worker pushes ask: 44227 Bash
  commands from the last 7 days (19796 read-only), "OK: no read-only command blocked", exit 0.
- Golden: run by the master on the release commit before the tag (a worktree session cannot run the eval).
