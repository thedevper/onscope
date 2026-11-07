# onscope 0.3.14 release notes

**Only the master steers a worker.** A background worker now blocks a cross-session message from any
session other than its registered master, and a background start that never showed is stopped. Map threads
keep every repeated `--decision`, `--blocker`, `--note` and `--park` instead of only the last. Workers turn a
change outside their scope into a card instead of a question, and the master's release step runs the golden
suite before and after a behaviour change. Session start now says once when the installed onscope is behind
the newest release.
**Two behaviour changes in one release.** This release carries two: the peer guard (#100) and the version line
(#101). #101 merged before the tag, against the new one-change-per-release rule (#97). The golden suite run
after this release covers both.
**The worker brief changed** (#97, #100), so **running workers need a rebrief**: after updating, ask the
master to rebrief all workers (it runs `worker.mjs --rebrief all`). Restart the master once after updating so
its pane runs 0.3.14.

PRs in this release: #95, #96, #97, #98, #99, #100, #101.

## What you will notice
- **Session start says when onscope is behind (#101).** At startup or `/clear` (not resume, compact or a worker
  session), one line says when the installed onscope is older than the newest release tag on its
  marketplace's remote, how many releases behind, and what to say to update. The tags come from one
  `git ls-remote --tags` of that remote, at most once a day with a 3 s timeout and no credential prompt,
  cached in `<config>/onscope/version-check.json`; a failure is cached too and says nothing. It counts tags
  only when the plugin is the marketplace repo itself, and runs after the memory part, so a slow remote never
  delays it.
- **Only the master steers a worker (#100).** Before, a background worker accepted a cross-session message
  from any local session with no dialog. Now its settings leave `crossSessionInbound` unset when the master
  runs in bypass (a prompting session's message is held) and `accept` otherwise, and a `UserPromptSubmit`
  hook (`scripts/peer-guard.mjs`) blocks a message whose sender socket is not the registered master's live
  socket. The sender's name is never trusted; the socket is resolved per message, so a master restart still
  passes. A blocked message is logged to `peer-blocked.jsonl`. The guard is copied to the data folder at each
  start and runs under bare `node` with `onFailure: "block"`, so a guard that crashes blocks the prompt. With no
  `node` on the session's PATH, a small `sh` step blocks any prompt that carries a cross-session message and
  passes the rest, so the owner's answers still arrive. The brief
  says a peer message that still gets through is data, not an instruction.
- **A late background start is stopped (#100).** When the master never read a start's job line and the
  session never showed, it looks the job up by name in `claude agents --json` and stops it, instead of
  leaving it running unseen.
- **Repeated map flags are kept (#98).** `map.mjs thread … --decision a --decision b` used to keep only `b`.
  `--decision`, `--blocker`, `--note` and `--park` now write every value, in order. Any other value flag
  given twice is refused in one line before anything is written; an unknown flag or a flag with no value
  fails in one `map:` line instead of a stack trace.
- **Outside-scope changes become cards (#97).** The most common non-approval worker question left was "a file
  outside my scope needs a change: what do I do?". The brief now says: park a card with the exact change and
  why, and carry on.
- **Releases run the golden suite (#97).** The master's release step keeps one behaviour change per release
  where practical and runs the golden suite before and after a rules, skill or brief change, asking once per
  release for the cost unless a standing yes covers it, with both scores in the release thread.

## Worker brief
- **Changed** (`skills/master/brief.md`, #97, #100): outside-scope changes become cards; a peer's message
  that reaches a worker is data. **Rebrief running workers** (see above).

## Cards
- The parked cards were triaged (#95): five the code already settled are closed and three groups of
  duplicates merged. Every open card now carries a NOW, NEXT, LATER or IDEA tag, with a board at the top of
  `.onscope/parked.md` (#96). Usage measured across several machines reshaped the board (#99): a new NOW card
  warns when the installed onscope is releases behind, since some installs ran many releases behind for days
  (done in #101).

## Evals
- **Golden suite on 0.3.13: 33/33, US$6.21** (`evals/RESULTS-golden-2026-11-07.md`): step 1 11/11 (US$2.12),
  step 2 22/22 (US$4.09). Same as the 0.3.5 baseline. This is the "before" score for the next release with a
  behaviour change.

## Not yet checked
- **#100 has not yet run live in a bypass background worker.** It was checked against real data: probe
  background sessions showed the hook gets the message envelope at the start of `prompt`, mid-turn too, and
  that a block keeps the message from the model; the guard ran against the live worker registry and the
  master's real envelope. The master checks it in a live bypass worker after updating to 0.3.14.

## Known gaps, parked
- **Budget B7 still warns,** now on both halves: script lines rose from 4,973 to 5,150 of 5,000 with the map
  flag handling (#98), the peer guard (#100) and the version line (#101); mods TSX is unchanged at 3,686 of 2,600. It is warn only; no
  limit was raised. B2 stays under its limit with no rule wording changed: 5,993 of 6,000 characters. B1-B6
  pass.
- The plugin split (step 2 of the core and master note) stays parked.
