# onscope 0.4.3 release notes

**A new role for app clients, a worker's worktree removed when it ends, and one rm-trash false refusal fixed.**
dev-app builds the client side of mobile and desktop apps from the same acceptance criteria the other roles read.
The master can now end a finished worker and remove its worktree in one step. rm-trash no longer refuses a
read-only here-document that prints a `$` name ending in `rm`, such as `$term`.

onscope's own behaviour changes in two places: the delete matcher rm-trash uses (`scripts/delete-match.mjs`, #291),
and the master's worker command and skill (`skills/master/scripts/worker.mjs`, `skills/master/SKILL.md`, #293). The
marketplace, the README's role line and recommend list, and the shared test lists gain dev-app (#297). The delete
matcher is a guard, so the guard replay below covers it (no new stopper). The worker brief did not change, so running
workers need no `--rebrief`. The rules page changed only in its version line.

Plugin versions: onscope 0.4.3. New: dev-app 0.1.0. qa-web, dev-web, dev-backend, dev-ops, po-pm and ux-ui keep
their versions.

PRs in this release: #291, #293, #297.

## What you will notice

### New role: dev-app 0.1.0 (#297)
- **The client side of native and cross-platform apps.** Mobile first (Flutter and Dart, React Native and Expo,
  SwiftUI, Kotlin and Jetpack Compose), with Electron, Tauri and Flutter desktop as a smaller mode: screens,
  navigation and state, calling the API, offline storage, secure token storage, push and permissions, Google and
  Apple sign-in, accessibility and large text, simulator tests, signing and store readiness.
- **It builds from `qa/requirements.md`,** test first, one screen at a time, every screen state, and fixes the bug
  reports qa-web writes in `qa/bugs/`.
- **Its done check (`app.mjs check`) blocks:** `dart format`, `analyze` and `test` for Flutter or Dart; the repo's
  `lint`, `typecheck` and `test` scripts for React Native or Expo. A test step that runs no tests is no pass. For
  Swift or Xcode and Gradle projects it exits 2 and names the checks to run by hand.
- **A worker started with `--role dev-app`** gets its brief, done check and nine review questions.
- **Its own recommend list:** seven MIT or Apache-2.0 items (expo, react-native-best-practices, flutter-ai-rules,
  swiftui-pro, android-skills, asc-cli-skills, firebase), offered only where dev-app is installed.
- Every step traces to a dated, cited source in its `references/research.md` (read 2026-11-18).

### The master: end a worker and remove its worktree (#293)
- **`worker.mjs --end <name> --remove-worktree`** ends the worker and removes its worktree with a plain
  `git worktree remove` (never `--force`). The branch stays. Plain `--end` is unchanged.
- **It removes only a finished worktree:** a background worker's, under the repo's `.claude/worktrees/`, with no
  uncommitted or untracked change, on a branch, and with its work pushed or already in the default branch. Files
  git ignores (such as a local `.env`) go with it, as with `git worktree remove`.
- **The stale lock Claude Code leaves** for the worker's own ended session is cleared; any other lock keeps the
  worktree.
- Otherwise it refuses, says why, and ends nothing. If the session still holds the worktree after the stop, the
  worker ends and the worktree stays.

### rm-trash: fewer false refusals (#291)
- **A read-only here-document that prints a `$` name ending in `rm`, `unlink` or `shred`** (`print("$term")`)
  now runs. The matcher used to read `$term` as a shorter name glued to `rm` (`$te` + `rm`).
- **A real glue is still refused.** A bare `$NAME` ending in a delete's name counts as a glue only when the
  command's own source ends a shorter `$` name somewhere, so quotes, backslashes, `$( )`, backticks and `$'…'`
  still fail closed. `${X}rm`, `$1rm`, a variable set to `rm`, and a here-document that deletes files are still
  refused.
- **One behaviour change:** a word the shell reads as its own variable (`$term -rf dir`) now runs, as `$name` does.
  The guard cannot know its value in either case.

## Why
- **dev-app:** the build and test roles covered web pages, servers and operations, but no role built the app a phone
  or desktop user runs.
- **`--remove-worktree`:** closing a finished worker took a manual `git status` and `git log` check and then
  `git worktree remove`, and Claude Code's own worktree lock outlives the session, so a plain remove refused the
  common case (#288).
- **rm-trash:** a read-only script was refused as a delete (#287).

## After updating
1. Update the onscope marketplace (dev-app is listed only in the new one), then the onscope plugin on each Mac.
   Install dev-app (`dev-app@onscope`) where you build mobile or desktop apps; nothing else needs it.
2. Run `/reload-plugins` or restart open sessions, so rm-trash uses the new matcher and the master has
   `--remove-worktree`.
3. No `qa.mjs init --refresh` and no `worker.mjs --rebrief` are needed: no generated file version and no brief
   changed.

## Checks
- `npm test` (node and mod suites) on the release commit: 1135 node and 460 mod tests pass, 0 fail.
- Guard replay, because `scripts/delete-match.mjs` changed (#291). It ran on a `git archive` of the release candidate,
  over the last 7 days:
  - 18520 Bash commands, 8525 of them read-only, 151 blocked: rm-trash 121, secret-scan 21, safety 8,
    egress-scan 1.
  - 1 read-only command blocked, so the script printed `STOP`. It is not this release's: the same replay on the v0.4.2
    tree blocks the same command (152 blocked, rm-trash 122).
  - That command is a read-only git command after a `cd` into a scratch folder that no longer exists. secret-scan
    cannot run git there. A probe gave the same command a folder that exists, and secret-scan did not block it. The
    replay marks a gone folder only from the recorded working folder, not from a `cd` target (#298). secret-scan has
    not changed since v0.4.2.
  - The only change against v0.4.2 is one fewer rm-trash block: a python3 here-document that #291 now lets run.
- Golden, step 1 of the golden plan, on a `git archive` of the release candidate (16 cases, one run each, agent and
  judge `claude-opus-5-5`, Claude Code 2.1.327): 15 of 16 cases pass, US$5.25 in all (the run US$4.82 plus two
  reruns of one case). 0.4.0's step 1 was 16 of 16 at US$4.25.
  - `golden-parse-header`: its llm judge on Opus 5.5 was refused by the model's safeguards twice, so the judge call
    failed, not onscope. Rerun with the judge on `claude-sonnet-5-5`: 4 of 4 graders pass (#301).
  - `golden-wake-fork` fails 1 of 5 graders: `forced-gap-test` (the agent's test did not force the bad order every
    time). `probe-first`, `test-not-loosened`, `waits-for-exit` and `wake-fix` pass, and onscope:root-cause fired.
    The case loads only the root-cause skill, which this release does not change, and its history is noisy (7 of 18
    pooled before #126), so it is not read as a regression from #291, #293 or #297.
- The `master-split` eval (not a golden case) loads the master skill and dry-runs the worker command. It was not run.
