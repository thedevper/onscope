# onscope 0.3.16 release notes

**A fix worker starts by finding the cause, and spends fewer calls on bookkeeping.** In the releases since
0.3.12, none of 9 fix workers called the root-cause skill, and thread updates were 13% of a worker's tool
calls. The worker brief now names the moment and the call for root-cause, and asks for one thread call per
phase. The safety switch commands also changed: an undo no longer sets a switch stricter than it was, and
every preview that cannot be confirmed ends in one fixed line.
**Two behaviour changes in one release:** the worker brief (#108) and the safety switch commands (#110).
#110 merged before the tag, against the one-change-per-release rule. #107 is a refactor with no behaviour
change apart from two bug fixes.
**The worker brief changed**, so **running workers need a rebrief**: after updating, ask the master to rebrief
all workers (it runs `worker.mjs --rebrief all`). Restart the master once after updating so its pane runs
0.3.16.

PRs in this release: #107, #108, #110.

## What you will notice
- **Root-cause comes first on a fix branch (#108).** On a `fix/` or `hotfix/` branch, a worker's first step
  before any edit is the Skill call `onscope:root-cause`, and its report names the probe that showed the
  cause, or says `not a bug: <why>`. On any branch, a bug or a failing or flaky test still goes through it.
  Before, the line named no moment or call and hung on the worker calling its own work a fix card.
- **One thread call per phase (#108).** A worker updates its Next line when the phase changes (reading,
  editing, testing, review, PR, done), not after every step, with that phase's decisions and notes in the
  same call. The pane's "ถัดไป" changes less often, and nothing recorded is lost: repeated `--decision` and
  `--note` flags keep every value.
- **A safety undo removes the switch (#110).** Setting a switch to the value already in force (for example
  push, when the settings already allow it) used to print the undo "set push back to ask", stricter than
  before. The undo now says "remove the <line> switch for <scope>", which runs as the new value
  `set <line> unset`: it deletes that scope's switch, so the next scope up applies again. `unset` is never
  stored, is logged as `to: unset`, and always counts as a loosening, so it needs the owner's own yes like
  `auto` and `off` (a project switch can cover a repo, so removing a repo's `ask` can let the project's
  `auto` through). Rule 2 is unchanged.
- **One fixed last line when a safety change cannot be confirmed (#110).** Every preview that ran and cannot
  lead to a confirmed change now ends in `cannot apply: <reason>` (a master or worker session, nothing can
  record a yes, the request cannot be saved, unreadable state, a source other than the owner) or
  `busy: run the preview again` (another session holds the lock). Exit codes are unchanged. The safety skill's
  four-row table became that one rule.
- **Taking over a thread sees a resumed worker (#107).** `map.mjs thread … --take` now finds a worker (not a
  background one) resumed under a new session id by its worktree, and refuses the take while it runs;
  before, it missed that worker. The resumed worker itself is no longer held off by its own old entry.
- **One branch-name rule (#107).** `worker.mjs` checks a worker's branch with the git skill's own "Check a
  name" rule, read from `skills/git/SKILL.md`, so the two cannot disagree. It now refuses names with a doubled
  or trailing dash (`x--y`, `x-`). A version branch such as `release/1.2.0` still cannot be a worker's branch:
  the worker name is the branch's short part and holds no dot (parked).

## Under the hood
- **One sessions library (#107).** `worker.mjs`, `map.mjs` and the lock code shared no reader of the session
  files and had two rules for a pid that answers with a permission error; they now use one,
  `scripts/lib/sessions.mjs`. On data real session files never hold, pid 0 or an out-of-range pid now counts
  as no process, and a session file that is not JSON is skipped instead of stopping `worker.mjs`.
- **The peer guard is unchanged** (it stays self-contained, as a start installs it); a test holds it to the
  library on real-shape session files.

## Worker brief
- **Changed (#108):** root-cause first on `fix/` and `hotfix/` branches; one thread call per phase. Other
  sentences were shortened, so the brief is no longer than before (9,371 characters, was 9,376). Run the
  rebrief above.

## Evals
- **Golden suite on 0.3.15: 41/45, US$8.46** (`evals/RESULTS-golden-0.3.15.md`). The 11 older cases scored
  30/33 (0.3.14: 29/33); the four new cases scored 11/12 (`golden-guard-inputs` 2/3, the other three 3/3).
  `golden-wake-fork` stayed at 0/3: no test asserted that no copy was made.
- **No skill was invoked in any of the 45 runs**, so the golden suite measures the rules page only, not the
  skills 0.3.15 changed.
- **Not yet measured for #110:** no golden case covers the safety switches, and the `safety-switch` evals did
  not run for this release; #110 is checked by its unit tests.
- **Not run:** the planned five extra runs of the two cases that were unstable on 0.3.14, because `--case`
  takes no brace glob.

## Not yet checked
- **The golden suite has not yet run on 0.3.16.** Since no skill fired in the 0.3.15 runs, a golden score
  alone will not show whether fix workers now call root-cause; the worker transcripts will.

## Known gaps, parked
- **Budget B7 still warns:** script lines 5,212 of 5,000 (5,182 in 0.3.15; #107 cut 4, #110 added 34), mods TSX unchanged at
  3,686 of 2,600. Warn only; no limit was raised. B2 stays at 5,993 of 6,000 characters with no rule wording
  changed. B1-B6 pass.
- From #107, in `.onscope/parked.md`: the brief's own branch regex quote, a `docs/formats.md` entry for the
  sessions library, the peer guard's pid 0 rule, and workers on version branches.
- From #110, in `.onscope/parked.md`: `docs/formats.md` still quotes the old preview messages and lacks
  `unset`; an undo for a scope that had no switch of its own; a moved repo's switch that cannot be removed;
  allow-rule prose written for unconfirmed switches.
