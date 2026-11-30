# onscope 0.4.20 release notes

**Master pane and worker upkeep.** 14 PRs since v0.4.19: the master pane keeps its mods on a resumed master and its
counters stay readable, `--end` no longer takes Claude Code's background supervisor for a worker's leftover, stall
signs for hung or refused workers, a once-only push grant for named branches, a per-tree done-check ledger, UTF-8
hook input made whole, dev-app's format check charged only on changed lines, and test, eval and QA docs work.

**Read this first if you run workers:** the worker brief (`skills/master/brief.md`) gained three lines (#748, #749)
and master rule 9 changed (#733). Restart the master, then rebrief each running worker.

Plugin versions: onscope 0.4.20, dev-app 0.1.2 (#748 changed its check and SKILL.md). orca-bridge stays 0.2.3 and
gemini-review 0.2.0: none of their files changed since 0.4.19. Every other plugin keeps its version.

PRs in this release: #733 (81f367b), #740 (8c156ad), #741 (f0b96b4), #744 (a75b182), #746 (581ba4c), #748 (8169848),
#749 (730a4b1), #750 (8c8fa3a), #751 (02cd013), #755 (88b277c), #757 (674c4db), #767 (5064c02), #771 (a502e07),
#780 (64e04d5). Issues closed: #641, #697, #705, #721, #732, #734, #735, #737, #739, #742, #764, #779.

## Changes
- **A resumed master keeps its mods (#771, the #753 symptom).** While Claude Code loads a big transcript it holds
  every engine call for tens of seconds; the pane and band awaited their reads, overran twice, and the plugin was
  unloaded as a runaway. The pane now draws its last prepared snapshot and reads beside the draw, and the band draws
  its cached value. pane-watch's 15-minute notice counts only this master's stamped lines, fires once per session,
  and restarts fresh under tmux and cmux; in an Orca tab or a desktop master it asks for a new master session.
- **Cockpit counters (#771, #780; closes #764 and #779).** ON SCOPE leaves out the review's git-ignored scratch files
  under the clone's `tmp/` (never `.env` or other ignored config). The รอคุณ counter counts what the owner must act
  on, and QUOTA's bare 5h dash says why. In the wide cockpit row the counters box keeps its width and long "outside
  owns" lines cut to the space left, so the Thai labels no longer wrap one letter a line.
- **`--end` leftovers (#733, closes #732; #741, closes #734).** `worker.mjs --end` reads `ps` itself and names only
  processes whose command names the worktree path; `claude daemon run … --spawned-by`, Claude Code's shared
  background supervisor, is never named (a kill of it once stopped a running worker). A path after a ps-escaped
  newline, tab or caret-form control char (`^M`, `^L` and the like) is named; a failed `ps` is said, never read as
  none. Rule 9 says the same.
- **Stall signs (#751, closes #697 and #742).** The pane marks a held worker's background shell hung after 15 min
  with no CPU and no output change, and offers stop shell and send (SIGTERM, then SIGKILL after 5 s, never a group
  holding a claude process). A worker whose last tool call was refused with no pane request, and a usage-limit row,
  each name `worker.mjs --wake <name>`. #743 stays open for the account-switch case.
- **Review items of ended sessions (#740, part of #736).** The pane hides a `[รีวิว]` item of a thread no worker
  holds once its session is gone; gates and approvals still show. map.mjs's ownership refusal names `--take` when
  the owner session is gone.
- **Push grant (#755, closes #737).** On the owner's typed yes in the master chat (`push-grant.mjs --ask`, then
  `--grant`), one worker may plain-push `git push origin HEAD:<branch>` to an exact list of branches until it ends;
  never a force, `+`, delete, tag, main or the default branch.
- **Done-check ledger (#749, closes #641).** `scripts/done-check.mjs` runs a worker's check and, on a committed clean
  worktree, records the tree's result, so the master skips a second `npm test` on a tree that already passed. A head
  that differs from a passed base only in release fields also passes.
- **safety set and a peer message (#757, closes #705 and #721).** A cross-session message that lands after the
  preview but before Claude shows the confirm line no longer ends the request; the owner's own non-yes there still
  does. The takeMark race test waits on set's polling instead of a fixed delay.
- **UTF-8 hook input (#746, closes #739).** Hook stdin is decoded once, so a Thai character split across chunks of
  input over 64 KiB stays whole; `map.mjs propose` uses the same reader. `readStdin({ strict: true })` throws on
  input that is not a JSON object.
- **dev-app 0.1.2 (#748, refs #686).** In a git repo with a default branch, the format step fails only where
  `dart format` would change a line changed since the merge base, naming file:line; otherwise it keeps the
  whole-folder check and says why. The worker brief now says to read a repo's `AGENTS.md` first and to put a timeout
  on long suites outside the heavy slots (#697).
- **Tests, evals and QA docs.** Broker-reach tests end each wait on the broker's or the watch's own end, not a fixed
  clock (#744, closes #735). A pre-registered eval of root-cause against no skill (#750, refs #670): on 24/30, off
  29/30, verdict retire by its own rule; the skill itself is unchanged in this release. `qa/requirements.md` (#767):
  onscope's own 12 user-flow stories for the QA roles.

`hooks/hooks.json` does not change. `rules/rules.md` changes only its version header. `rules/master.md` changes
rule 9 (#733).

## After updating
1. Update the onscope marketplace, then the onscope plugin on each Mac, and dev-app where it is installed.
2. Ask Claude to restart the master, so its rules and scripts are new.
3. Ask the master to rebrief each running worker, so it reads the new brief lines.

## Known issues
- **#686:** the AGENTS.md and dev-app format parts shipped; the issue stays open for what is left.
- **#736:** item 2 (closing threads of long-finished workers) is left for a later worker.
- **#743:** background workers stay stalled after a login to another account at a usage limit.
- **#752, #725:** session-start and restart tests flaky under full-suite load.
- **#756:** push grant follow-ups.
- **#759:** tested-trees ledger follow-ups.
- **#760:** stall signal follow-ups.
- **#761:** repo-wide lint tests read gitignored files under `tmp/`.
- **#763:** `worker.mjs --approve` refuses the owner's typed yes mid-turn or right after a peer message.
- **#765, #778:** non-blocking review cards, among them from #746 and #771.
- Older open issues from 0.4.19 (#713, #714, #716, #717, #719, #724, #727, #728, #730) are unchanged.

## Release checks
- Tests on the release tree: main 64e04d5 passed the full `npm test` (1786 node, 0 fail) and CI; on top of it, the tests that read versions and manifests (52 node tests: manifest, budget-check, role, dev-app role, ux-ui plugin, review-depth) and every mod root (614 pass, 0 fail) pass. `claude plugin validate` passes; `--strict` fails only on a gemini-review README install-line warning this release does not touch.
- Guard replay and golden: run by the master.
