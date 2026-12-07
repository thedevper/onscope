# onscope 0.4.25 release notes

**Skill drafts from merged work, a quieter master start, a kill guard that reads `$(( ))`, and a round of #1003
follow-ups.** 13 commits since v0.4.24, each one merged PR. New: `scripts/skill-drafts.mjs`, where a worker proposes a
skill draft from merged work and the master adopts or drops it. The master no longer pings peers in a repo with no
local services, and the kill guard reads a substitution inside `$(( ))` as its own command.

**What changes for you**
- **Skill drafts (#1021; #657).** `scripts/skill-drafts.mjs` has `write`, `list`, `adopt` and `drop`. A draft is
  written only from a merged PR whose checks passed, never holds a credential shape, and `adopt --into` takes only a
  project's `.claude/skills`. The master asks for one only when the worker found a procedure worth reusing.
- **Fewer interrupts at a master start (#1017; #979).** The "Shared repo" line and the "Tell <peer> with SendMessage"
  lines print only in a repo with local services (a compose file, an `.env*` naming DATABASE_URL, REDIS_URL or PORT, or
  a package.json `dev`, `start` or `serve` script). In a repo with none, a start no longer interrupts busy workers.
- **A push joined with other steps gets a hint (#1015; #1011).** The broker's deny says to run the push alone and each
  other step as its own call. The worker brief says a push, a commit and an edit each go alone.
- **Morning report on an unreadable repo (#1014; #1013).** It no longer hangs: a repo that fails or times out (20 s)
  gets one `FAIL:` line. The change-watch plist finds onscope and node at run time.
- **Kill guard (#1016; #1006).** A `$( )` or backquote inside `$(( ))` is read as its own command, and a `$((` that
  sh, bash and zsh could read differently is marked unsure and refused as unreadable. Nested `$((` no longer takes
  exponential time.

**Rules and the worker brief:** `rules/rules.md` changes only its version header. `skills/master/brief.md` changes in
one place: the "Fewer, bigger calls" line (#1015). This changes the worker brief, so after updating the master runs
`worker.mjs --rebrief all`.

Plugin versions: onscope 0.4.25, dev-ops 0.1.5 (was 0.1.4), gemini-review 0.4.2 (was 0.4.1). These are every plugin
whose shipped files changed since v0.4.24 (`git diff --name-only v0.4.24 origin/main`); the others keep their versions.
gemini-review was already bumped by its PR (#1026); dev-ops is bumped by the release commit.

## Changes

### Safety and guards
- **Kill guard (#1016; #1006).** See above; `docs/formats.md` names the new reading.
- **Secret scan (#1030; #1028).** The scan-budget test uses a 1500 ms budget and an 1800 ms wait (was 100 ms and
  400 ms), so a slow git spawn no longer fails it. Test only; the scan and its 20 s budget are unchanged.
- **Secret and safety follow-ups (#973; #915, #949, #953).** Follow-ups of secret-scan, safety and dev-ops; item 5 of
  #949 (a kill word split by backslash-newline) stays open.

### Broker, approvals and the master
- **Own push hint (#1015; #1011).** See above.
- **Local services (#1017; #979).** See above.
- **Skill drafts (#1021; #657).** See above; `skills/master/SKILL.md` has an optional step before `--end`.
- **Morning report and plist (#1014; #1013).** See above; both plists say a repo on an external volume needs
  Removable Volumes or Full Disk Access.
- **Worker and broker pins (#1022; #1003).** Tests for `worker.mjs --context`, `--role` on a fresh restart and the
  `-anm` flag clusters, plus two `hasServices` fixes from the #1017 review (`Compose.yml` in any case counts; an empty
  `dev` script does not).
- **Pane follow-ups (#1023; #1003).** A start ahead of the clock reads as a start just now in the limit wake; the
  Orca detection test and the Orca refusal docs are fixed.

### Done-check and review
- **done-check (#973, #1026; #915, #1003).** A rerun that times out, is stopped or cannot start, and a mutant run that
  changes the worktree, clear the label's earlier kill. done-check passes SIGTERM, SIGINT and SIGHUP to its check and
  exits 128+N when stopped.
- **Review self-tune (#1019).** Step 7's items move to `skills/review/references/self-tune.md`, and its gate reads
  only the last line of `tune-notes.md`.

### Role plugins
- **dev-ops 0.1.5 (#973).** A key for a one-off command is read from the secret manager straight into an environment
  variable or stdin; a tool that takes only a path gets `--key-file <(…)`, and a private temp folder only as the last
  fallback.
- **gemini-review 0.4.2 (#1026; #1008).** The README names vocabulary-word values (`api-test-key`) and the
  8-character floor among its known misses.

### CI and tests
- **CI queue (#1020; #935, #889).** A push to main shares one concurrency group with cancel-in-progress, and a closed
  PR cancels its older runs. CI runs `claude plugin validate . --strict` on Claude Code 2.1.337 (was 2.1.317).
- **Flaky tests (#1024, #1030; #1018, #1028).** The media lock re-read test feeds its second read only after the run
  took the lock; the scan-budget test no longer depends on git spawn speed.

## After updating
1. Update the onscope marketplace, then the onscope plugin on each Mac; update dev-ops and gemini-review where used.
2. Reload plugins, restart the master and run `worker.mjs --rebrief all`.

## Known issues
- #973 item 5 (#949): a kill word split by backslash-newline is still open for the kill guard.
- Items of #1003 that the follow-up PRs list as left stay open there.

## Release checks
- Tests on the release tree: see the PR (done-check `npm test` on the PR head).
- Guard replay: `node evals/guard-replay/replay.mjs`, see the PR.
- Golden: full run 16 cases, no evidence of regression (D=-0.08, 95% CI [-0.19, 0.00]); reruns other-branch 3/3,
  wake-fork 2/3; total US$15.83.
