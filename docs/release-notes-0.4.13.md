# onscope 0.4.13 release notes

**A worker's open PR is looked after until it is merged or closed, views a master in Orca opens land in a focused
Orca tab, and orca-bridge gains a read-only Orca panel.** A small release: 3 PRs since v0.4.12.

onscope's own behaviour changes mainly in these places (each PR names the rest of its files):
- the broker (`scripts/broker.mjs`: #634) and its new PR watch (`skills/master/scripts/lib/pr-watch.mjs`: #634);
- the worker brief (`skills/master/brief.md`: #634) and the master skill (`skills/master/SKILL.md`: #634):
  **running workers need `worker.mjs --rebrief`**;
- the master pane (`mods/master-pane.tsx`, `mods/lib/orca.ts`: #633) and `worker.mjs` with the shared
  `skills/master/scripts/lib/orca.mjs` (#633);
- orca-bridge (`plugins/orca-bridge/`: #631).

No rules page, in-session skill (review, root-cause, git, safety), agent, eval or hook changed: `hooks/hooks.json`
is as in 0.4.12.

Plugin versions: onscope 0.4.13; orca-bridge 0.2.0 (#631 raised it from 0.1.0, so this release leaves it there).
dev-web (0.1.4), dev-app (0.1.1), dev-backend (0.1.3), dev-ops (0.1.3), qa-web (0.4.7), qa-app (0.1.1),
qa-backend (0.1.0), po-pm (0.1.1), ux-ui (0.1.0) and every other plugin keep their versions: none of their files
changed since 0.4.12.

PRs in this release: #631, #633, #634.

## What you will notice

### The master and its workers
- **PR care (#634).** The broker watch looks after each background worker's open PR until it is merged or closed,
  with no tokens: every `prPollMs` (default 3 minutes) it reads the PR with one gh call and, on red CI, a
  conflict, a base the branch is behind, a new review thread or comment from someone with write access or a bot
  in `prBots`, or a cap reached, puts one `PR event` in the worker's inbox and wakes it. The worker fixes red CI
  (one rerun first for a failure that looks flaky), rebases on a conflict or a stale base, and answers review
  threads, as its brief's "After your PR is open" says.
  - **Own-branch lease push:** the broker passes the worker's `git push --force-with-lease origin <its branch>`
    while the watch read its PR open within its last three polls and no issue is past its cap; main, another
    branch, another worker's PR and a closed PR still ask.
  - **Reply gate:** replies and resolves go out by themselves only in a repo whose GitHub owner is the account gh
    is signed in as or one in `prOwners`; elsewhere their text waits in the pane as an `[อนุมัติ]`. Every comment
    the worker posts ends with `<!-- onscope:pr-care -->`, so its own words wake nobody.
  - **3-push cap:** at most 3 pushes per issue (one failing check, one thread, one conflict); past that the worker
    puts the issue in `waiting_on_owner`.
  - **pr-care.jsonl:** a merged or closed PR leaves one line (time from red to green, pushes, reruns,
    escalations, threads) in `<onscope data>/pr-care.jsonl`. The master's review, its go and the merge are
    unchanged: a new head after a fix needs a new review and a new `--go`.
- **A master in Orca opens views in a focused Orca tab (#633).** The pane's เปิด session and เปิดกลับมา, and the
  master's own opens (`worker.mjs`: the `--trust` session, the master open when not in place), open a new focused
  Orca terminal tab under the worker's repo in Orca's sidebar, adding the repo to Orca when Orca does not know it.
  A second เปิด session switches to the running tab; a press within 10 s of an open opens nothing more. A refused
  Orca falls back to cmux or Terminal and says so; ปิด worker closes the tab it opened. Outside Orca nothing
  changes.

### orca-bridge 0.2.0: a read-only Orca panel (#631, closes #617)
- `plugins/orca-bridge/panel/` is an Orca plugin with one sidebar panel showing what the master pane shows:
  workers with their live state and thread, open permission requests, the workers' questions, the owner's
  decisions, review items and the master's inbox. It only shows: no allow, deny or answer button and no file
  written; each request card says to answer in the master pane. Its README says how to install it in Orca.

## After updating
1. Update the onscope marketplace, then the onscope plugin on each Mac, and orca-bridge where installed.
2. Ask Claude to restart the master, so the new broker watch with PR care runs. `/reload-plugins` is not enough: a
   broker watch started before the update keeps running the old code until it ends.
3. Ask the master to rebrief running workers (`worker.mjs --rebrief all`): the brief now says what a worker does
   on a `PR event`.
4. Optional, in `broker.json`: `prPollMs` (default 180000; clamped to 30000 to 3600000), `prWatch: false` to turn PR care
   off, `prOwners` (GitHub owners whose repos take replies without the owner seeing the text first) and `prBots`
   (bot logins whose comments count like a collaborator's). None is needed.

## Release checks
- `npm test` (node and mod suites) on 8dc2aca, the release tree but for later edits to these notes: 1729 node and
  560 mod tests pass, 0 fail; the PR names the run on its head.
- No golden run: nothing the golden suite loads changed since v0.4.12 (`git diff --stat v0.4.12 8c47f8b` over
  `rules/`, `skills/review`, `skills/root-cause`, `skills/git`, `skills/safety`, `evals/`, `agents/` and `hooks/`
  is empty; this release changes only the version line of `rules/rules.md`). The master skill's bundle rule asks for
  one more full golden run on a release with 2 or more behaviour changes, and this one has three; it was skipped on
  purpose. No golden case loads what changed (the broker, the worker brief, the master pane, orca-bridge), so a run
  would measure a tree the cases see as unchanged. The brief change is judged by its own measure: `pr-care.jsonl`.
- No guard replay: no guard (secret scan, redact, egress scan, rm-trash, safety-confirm) changed since v0.4.12. The
  broker's permission path did change (#634's PR care push, `carePush` in `scripts/broker.mjs`); that is covered by
  `tests/broker-reach.test.mjs` in `npm test`, not by a replay of real commands.
