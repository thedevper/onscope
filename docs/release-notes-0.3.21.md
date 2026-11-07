# onscope 0.3.21 release notes

**The root-cause skill now fires on its own.** Its description opens with the kind of task (a bug to fix, a
flaky test, a red test to get green) instead of the skill's method (#126). On the golden suite it was called in
14 of 49 runs instead of 3, and the case that needs it passed 5 of 5 (48/49 in all, the best so far).
**Also a security fix in safety switches (#125), a fix to the review log's counts (#124) and a docs sync (#123).**
**The worker brief did not change**, so running workers need no rebrief. The rules wording did not change.

PRs in this release: #123, #124, #125, #126.

## What you will notice
- **Root-cause triggers on the task (#126).** Asked to fix a bug, chase a flaky test (one that fails on some runs
  or only alongside others), an error, a crash, wrong output, a race or a bug report, or to get a red test green,
  Claude now loads `onscope:root-cause` more often, so it probes for the cause before it changes code. Only the
  description changed (280 characters); the skill's steps are the same.
- **A stale push allow rule is removed (#125).** When a safety switch has no confirmed global value, push now
  falls back to auto only while `/setup`'s record says it added the push allow rule (the owner preset) and that
  rule is still in your settings. Before, the fallback read auto from any push allow rule in settings, so a rule
  that an earlier hand-written switch left behind stayed after the next set. If the rule was in your settings
  before `/setup` ran, or you added it by hand, `/safety` now shows push as ask and the next push set removes the
  rule (the safe direction); switch push to "don't ask" to keep it auto.
- **A switch for a moved or deleted repo can be unset (#125).** A repo switch is keyed by the repo's git folder.
  Once that folder was moved or deleted, the switch, and the allow text it wrote, could not be removed. Unset now
  takes the key exactly as `/safety` shows it; any other repo value still needs a real repository.
- **The review log counts each check and kind once (#124).** The summary no longer merges two long kinds that
  share their first 80 characters, reads `lens: guards` and `Simplify: reuse` under their own check instead of
  other, and counts kinds that differ only in case as one. The log keeps the text as written. These counts feed
  the coming tune of rule 7.
- **`docs/formats.md` matches the code (#123):** who may `--take` a thread, the one reader of Claude Code's
  session files and of worker holders, and the fixed last lines of a safety preview.

## Why
- **#126:** in golden runs of the case that needs the skill, the runs that called it passed 7 of 7 and those
  without it passed 0 of 8, but it was called in only 3 of 49 runs on 0.3.19. The description is what Claude
  reads to decide whether to load a skill, and it described the method, not when to use it.
- **#125:** follow-ups to the 0.3.20 fix that only confirmed switches become allow rules: the fallback kept the
  very rule it was meant to remove, and a switch left from a moved repo stayed for good.
- **#124:** the rule 7 tune decides which checks to keep from these counts, so a kind split in two or two kinds
  merged into one gives it wrong numbers.

## Evals
- **Golden on #126's head (634f555), US$10.30: 48/49.** Every case passed every run except `golden-guard-inputs`
  4/5 (the fail is `blocks-every-form`, inside its earlier range of 8/14). `golden-wake-fork` passed 5/5, every
  run with the skill; before #126 it passed 7 of 18 runs pooled over 0.3.16-0.3.20, so 5 of 5 at that rate is
  about 1% by chance. No case went down. Details in `evals/RESULTS-golden-0.3.21.md`.
- #126 is the only change in this release that a golden case loads, so no second full run was made for the
  release. #124 and #125 are checked by new tests that fail on the old code.

## Known gaps, parked
- **Follow-ups to #125, carded:** `/setup` should record its preset, so a push allow rule that was there before it
  ran counts as the preset's and is kept; the rm-trash guard should protect `/setup`'s record as it protects the
  safety files, since a forged record could make `/setup` remove entries you had before; secret-scan reads that
  record twice per action.
- **A merge question that waits on a golden result must wait for it.** #126 merged while its golden run was still
  going; the result turned out good. Carded: the master holds such a merge question back until its result is in.
- **Budget B7 still warns:** script lines 5,322 of 5,000 (5,306 in 0.3.20; #124 and #125 added 16), mods TSX
  3,708 of 2,600 (unchanged). Warn only; no limit was raised. B2 stays at 5,993 of 6,000 characters with no rule
  wording changed. B1 and B3-B6 pass.
